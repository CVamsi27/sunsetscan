import { DEFAULT_RULES } from "./registry/default-rules.ts";

// Direct OpenAI speech migration, reviewed 2026-12-31.
// https://developers.openai.com/api/docs/guides/text-to-speech
const target = "gpt-realtime-2.1-mini";
const retiring = new Set(DEFAULT_RULES.find((rule) => rule.id === "openai-models-2027-01-06")?.values);

const guidance = {
  "retiring-route": "Move the retiring speech model to the Realtime API and check output audio.",
  "wrong-endpoint":
    "Use the Realtime WebSocket. Changing only the model on /v1/audio/speech is insufficient.",
  "partial-output": "Do not publish partial audio. Keep the previous file until a response completes.",
  "output-mismatch":
    "Compare published PCM bytes with the complete stream, excluding container headers.",
  "incomplete-response": "Discard partial output on cancellation, failure or a provider error.",
  "empty-audio": "Require at least one audio delta before accepting a completed response.",
  "invalid-audio": "Check base64 encoding and the final PCM16 sample boundary.",
  "unexpected-format": "Check the output codec and rate. This profile requires 24 kHz PCM.",
  "unsupported-route":
    "Check the provider, endpoint and model. This profile only covers direct OpenAI calls.",
  "missing-evidence":
    "Supply one response per trace with its audio deltas, final status and output format.",
  "mixed-response": "Keep one ordered response per trace, including matching response IDs.",
  "completed-pcm":
    "The supplied trace completed with nonempty 24 kHz PCM16 data. Check playback separately.",
};

export interface SpeechResult {
  status: "verified" | "blocked" | "unverified";
  reason: keyof typeof guidance;
  guidance: string;
  audioBytes?: number;
}

export interface SpeechReport {
  status: SpeechResult["status"];
  results: SpeechResult[];
}

function result(status: SpeechResult["status"], reason: SpeechResult["reason"]): SpeechResult {
  return { status, reason, guidance: guidance[reason] };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// These server events can surround an audio stream without carrying PCM.
const envelope = new Set([
  "response.output_item.added",
  "response.output_item.done",
  "response.content_part.added",
  "response.content_part.done",
  "response.output_audio_transcript.delta",
  "response.output_audio_transcript.done",
]);

function checkStream(events: unknown): SpeechResult {
  const missing = result("unverified", "missing-evidence");
  const mixed = result("unverified", "mixed-response");
  if (!Array.isArray(events) || !events.length) return missing;
  const eventIds = new Set<string>();
  let id: string | undefined;
  let part: string | undefined;
  let audioBytes = 0;
  let audioDone = false;
  let completed = false;
  let formatKnown = false;
  for (const event of events) {
    if (!record(event) || typeof event.type !== "string") return missing;
    if (event.type === "error" || event.type === "response.cancel") {
      return result("blocked", "incomplete-response");
    }
    if (completed) return mixed;
    if (event.event_id !== undefined) {
      if (typeof event.event_id !== "string" || !event.event_id || eventIds.has(event.event_id))
        return mixed;
      eventIds.add(event.event_id);
    }
    if (event.type === "session.created" || event.type === "session.updated") {
      if (!record(event.session)) return missing;
      if (event.session.model !== undefined && event.session.model !== target) return mixed;
      continue;
    }
    if (event.type === "response.created" || event.type === "response.done") {
      const response = event.response;
      if (!record(response)) return missing;
      if (event.type === "response.done" && response.status !== "completed") {
        return response.status ? result("blocked", "incomplete-response") : missing;
      }
      if (typeof response.id !== "string" || !response.id.trim()) return missing;
      if (id && (id !== response.id || event.type === "response.created")) return mixed;
      id = response.id;
      if (response.model !== undefined && response.model !== target) return mixed;
      const output = record(response.audio) && response.audio.output;
      if (record(output) && output.format != null) {
        if (
          !record(output.format) ||
          output.format.type !== "audio/pcm" ||
          output.format.rate !== 24000 ||
          (output.format.channels !== undefined && output.format.channels !== 1)
        ) {
          return result("blocked", "unexpected-format");
        }
        formatKnown = true;
      }
      completed = event.type === "response.done";
      continue;
    }
    if (envelope.has(event.type)) {
      if (typeof event.response_id !== "string" || !event.response_id.trim()) return missing;
      if (id && id !== event.response_id) return mixed;
      id = event.response_id;
      continue;
    }
    if (event.type !== "response.output_audio.delta" && event.type !== "response.output_audio.done") {
      // Do not silently accept an unknown event vocabulary as a completed trace.
      return missing;
    }
    if (typeof event.response_id !== "string" || !event.response_id.trim()) return missing;
    if (audioDone || (id && event.response_id !== id)) return mixed;
    id = event.response_id;
    if (event.item_id !== undefined && (typeof event.item_id !== "string" || !event.item_id.trim()))
      return missing;
    for (const index of [event.content_index, event.output_index]) {
      if (
        index !== undefined &&
        (typeof index !== "number" || !Number.isSafeInteger(index) || index < 0)
      )
        return missing;
    }
    const key = JSON.stringify([event.item_id, event.output_index, event.content_index]);
    if (part && part !== key) return mixed;
    part = key;
    if (event.type === "response.output_audio.done") {
      audioDone = true;
      continue;
    }
    // Buffer.from alone silently skips malformed base64. A PCM sample may
    // straddle two deltas, so check alignment only after response.done.
    if (typeof event.delta !== "string" || !event.delta) return result("blocked", "invalid-audio");
    const chunk = Buffer.from(event.delta, "base64");
    if (chunk.toString("base64") !== event.delta) return result("blocked", "invalid-audio");
    audioBytes += chunk.length;
  }
  if (!completed) return missing;
  if (!audioBytes) return result("blocked", "empty-audio");
  if (audioBytes % 2) return result("blocked", "invalid-audio");
  if (!formatKnown) return missing;
  return { ...result("verified", "completed-pcm"), audioBytes };
}

function checkTrace(trace: unknown): SpeechResult {
  const unsupported = result("unverified", "unsupported-route");
  if (!record(trace) || typeof trace.url !== "string") return unsupported;
  if (!/^(https|wss):\/\/api\.openai\.com(?::443)?\//i.test(trace.url) || /[\s\\]/.test(trace.url))
    return unsupported;
  let url: URL;
  try {
    url = new URL(trace.url);
  } catch {
    return unsupported;
  }
  if (url.username || url.password || url.hash) return unsupported;
  if (url.origin === "https://api.openai.com" && /^\/v1\/audio\/speech\/?$/.test(url.pathname)) {
    if (trace.method !== "POST" || typeof trace.model !== "string") return unsupported;
    if (retiring.has(trace.model)) return result("blocked", "retiring-route");
    if (trace.model === target) return result("blocked", "wrong-endpoint");
    return unsupported;
  }
  const models = url.searchParams.getAll("model");
  if (
    url.origin !== "wss://api.openai.com" ||
    url.pathname !== "/v1/realtime" ||
    models.length !== 1 ||
    models[0] !== target ||
    (trace.model !== undefined && trace.model !== target)
  )
    return unsupported;
  if (trace.method !== undefined || url.searchParams.has("intent") || url.searchParams.has("call_id")) {
    return unsupported;
  }
  const stream = checkStream(trace.events);
  const bytes = trace.publishedPcmBytes;
  if (bytes === undefined) return stream;
  if (typeof bytes !== "number" || !Number.isSafeInteger(bytes) || bytes < 0) {
    return stream.status === "blocked" ? stream : result("unverified", "missing-evidence");
  }
  if (stream.reason === "incomplete-response" && bytes > 0) return result("blocked", "partial-output");
  if (stream.status === "verified" && stream.audioBytes !== bytes)
    return result("blocked", "output-mismatch");
  return stream;
}

/** Verify a batch of offline request observations. The report contains no input strings. */
export function verifySpeechMigration(traces: unknown): SpeechReport {
  const results = Array.isArray(traces) ? Array.from(traces, checkTrace) : [];
  if (results.some((r) => r.status === "blocked")) return { status: "blocked", results };
  if (!results.length || results.some((r) => r.status !== "verified"))
    return { status: "unverified", results };
  return { status: "verified", results };
}
