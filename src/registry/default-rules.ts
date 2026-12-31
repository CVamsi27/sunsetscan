import type { DeprecationRule } from "../types.ts";

// Snapshot of provider notices. Keep groups separate when shutdown dates differ.
// Do not convert tentative minimum support periods into retirement dates.
export const REVIEWED_ON = "2026-12-20";
// Preserve the original review date for entries outside the latest provider review.
function previouslyReviewed(rule: DeprecationRule): DeprecationRule {
  return { ...rule, reviewedOn: "2026-12-17" };
}

const references = {
  openai: "https://developers.openai.com/api/docs/deprecations",
  anthropic: "https://platform.claude.com/docs/en/about-claude/model-deprecations",
  google: "https://ai.google.dev/gemini-api/docs/deprecations",
  shopify: "https://shopify.dev/docs/api/usage/versioning",
  github: "https://docs.github.com/en/rest/about-the-rest-api/api-versions",
};

function models(
  provider: "openai" | "anthropic" | "google",
  sunsetDate: string,
  values: string[],
  id = provider + "-models-" + sunsetDate,
): DeprecationRule {
  return {
    id,
    provider,
    kind: "model_id",
    values,
    sunsetDate,
    referenceUrl: references[provider],
    reviewedOn: REVIEWED_ON,
    message: "This model ID has a published retirement date on the provider's direct API.",
    replacement:
      "Check the provider migration table for a supported replacement and rerun your evaluation suite.",
  };
}

function geminiRouting(model: string, target: string): DeprecationRule {
  return {
    ...models("google", "2026-12-01", [model], "google-routing-" + model),
    message: "The original Gemini API routing ends on this date. Requests automatically route to " + target + ".",
    replacement: "Review behavior and pricing before setting the model explicitly to " + target + ".",
  };
}

function shopify(version: string, sunsetDate: string): DeprecationRule {
  return {
    id: "shopify-admin-" + version,
    provider: "shopify",
    kind: "string_pattern",
    pattern: "/admin/api/" + version + "(?=[/?#]|$)",
    sunsetDate,
    referenceUrl: references.shopify,
    reviewedOn: REVIEWED_ON,
    message:
      "This Shopify Admin API version reaches end of support at 15:00 UTC on the listed date.",
    replacement:
      "Pin a supported stable version and test the response schema before Shopify falls forward.",
  };
}

export const DEFAULT_RULES: readonly DeprecationRule[] = [
  previouslyReviewed(models("openai", "2024-01-04", ["text-davinci-003"])),
  previouslyReviewed(models("openai", "2024-09-13", ["gpt-3.5-turbo-0301"])),
  previouslyReviewed(models("openai", "2024-12-06", ["gpt-4-vision-preview"])),
  previouslyReviewed(models("openai", "2025-06-06", ["gpt-4-32k", "gpt-4-32k-0613", "gpt-4-32k-0314"])),
  previouslyReviewed(models("openai", "2026-03-26", ["gpt-4-0314", "gpt-4-0125-preview"], "openai-retired-models")),
  models("openai", "2026-05-12", ["dall-e-2", "dall-e-3"]),
  models("openai", "2026-10-23", [
    "gpt-4", "gpt-4-0613", "gpt-4-0613-completions", "gpt-4-completions",
    "gpt-4-1106-preview", "gpt-4o-2024-05-13",
    "gpt-4-turbo", "gpt-4-turbo-2024-04-09", "gpt-4-turbo-completions",
    "gpt-4.1-nano", "gpt-4.1-nano-2025-04-14", "gpt-image-1",
    "o1", "o1-2024-12-17", "o1-pro", "o1-pro-2025-03-19",
    "o3-mini", "o3-mini-2025-01-31", "o4-mini", "o4-mini-2025-04-16",
  ]),
  models("openai", "2026-12-01", ["gpt-image-1-mini", "gpt-image-1.5", "gpt-image-1.5-2025-12-16"]),
  {
    ...models("openai", "2027-01-06", [
      "tts-1",
      "tts-1-hd",
      "gpt-4o-mini-tts",
      "gpt-4o-mini-tts-2025-03-20",
      "gpt-4o-mini-tts-2025-12-15",
    ]),
    referenceUrl: "https://developers.openai.com/api/docs/guides/text-to-speech",
    reviewedOn: "2026-12-29",
    replacement:
      "For direct OpenAI calls, migrate /v1/audio/speech to the Realtime API. " +
      "A model ID change alone will fail. Recheck the voice, audio encoding and stream handling.",
  },
  models("openai", "2027-01-14", [
    "gpt-4o",
    "gpt-4o-2024-08-06",
    "gpt-4o-2024-11-20",
    "gpt-4o-mini",
    "gpt-4o-mini-2024-07-18",
    "gpt-4.1",
    "gpt-4.1-2025-04-14",
    "gpt-4.1-mini",
    "gpt-4.1-mini-2025-04-14",
  ]),
  models("openai", "2027-01-20", [
    "gpt-realtime",
    "gpt-realtime-2025-08-28",
    "gpt-audio",
    "gpt-audio-2025-08-28",
    "gpt-realtime-mini",
    "gpt-audio-mini",
    "gpt-4o-audio",
    "gpt-4o-realtime",
    "gpt-realtime-mini-2025-12-15",
    "gpt-audio-mini-2025-12-15",
    "gpt-4o-mini-realtime",
    "gpt-4o-mini-audio",
    "gpt-4o-mini-transcribe-2025-03-20",
  ]),
  models("openai", "2027-02-10", ["gpt-image-2", "gpt-image-2-2026-04-21"]),
  models("openai", "2027-02-26", [
    "whisper-1",
    "gpt-4o-transcribe",
    "gpt-4o-mini-transcribe",
    "gpt-4o-mini-transcribe-2025-12-15",
    "gpt-4o-transcribe-diarize",
  ]),
  models("openai", "2027-04-01", [
    "gpt-5.3-codex", "gpt-5.4-nano", "gpt-5.4-nano-2026-03-17", "gpt-5.1", "gpt-5.1-2025-11-13",
  ]),
  models("openai", "2027-06-01", ["gpt-realtime-2", "gpt-live-1"]),
  models(
    "anthropic",
    "2025-07-21",
    ["claude-2.0", "claude-2.1", "claude-3-sonnet-20240229"],
    "anthropic-retired-models",
  ),
  models("anthropic", "2025-10-28", ["claude-3-5-sonnet-20240620", "claude-3-5-sonnet-20241022"]),
  models("anthropic", "2026-01-05", ["claude-3-opus-20240229"]),
  models("anthropic", "2026-02-19", ["claude-3-7-sonnet-20250219", "claude-3-5-haiku-20241022"]),
  models("anthropic", "2026-04-20", ["claude-3-haiku-20240307"]),
  models("anthropic", "2026-06-15", ["claude-opus-4-20250514", "claude-sonnet-4-20250514"]),
  models("anthropic", "2026-08-05", ["claude-opus-4-1-20250805"]),
  models("anthropic", "2026-11-30", ["claude-sonnet-4-5-20250929"]),
  models("anthropic", "2027-01-22", ["claude-opus-4-5-20251101"]),
  previouslyReviewed(models("google", "2025-05-24", ["gemini-1.5-pro-001", "gemini-1.5-flash-001"])),
  previouslyReviewed(models("google", "2025-09-24", ["gemini-1.5-pro-002", "gemini-1.5-flash-002"])),
  models("google", "2026-01-14", ["text-embedding-004"]),
  models("google", "2026-06-01", [
    "gemini-2.0-flash",
    "gemini-2.0-flash-001",
    "gemini-2.0-flash-lite",
    "gemini-2.0-flash-lite-001",
  ]),
  geminiRouting("gemini-2.5-flash", "gemini-3.5-flash-lite"),
  geminiRouting("gemini-2.5-pro", "gemini-3.8-flash"),
  previouslyReviewed(shopify("2025-04", "2026-04-16")),
  previouslyReviewed(shopify("2025-07", "2026-07-16")),
  previouslyReviewed(shopify("2025-10", "2026-10-16")),
  shopify("2026-01", "2027-01-16"),
  shopify("2026-04", "2027-04-16"),
  shopify("2026-07", "2027-07-16"),
  shopify("2026-10", "2027-10-16"),
  {
    id: "github-rest-2022-11-28",
    provider: "github",
    kind: "api_version",
    propertyName: "X-GitHub-Api-Version",
    versionEquals: "2022-11-28",
    ignorePropertyCase: true,
    sunsetDate: "2028-03-10",
    referenceUrl: references.github,
    reviewedOn: REVIEWED_ON,
    message: "GitHub has announced closure of this REST API version.",
    replacement: "Test the 2026-03-10 REST contract and update the version header.",
  },
];
