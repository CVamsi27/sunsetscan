const id = '"gpt-4-0314"';
const reference = 'const example = ' + id;
export const fallback = 'const model = env.MODEL ?? ' + id;
export const call = 'openai(' + id + ')';
const field = 'const params = { model: ' + id + ' }';
export const options = { asOfDate: "2026-12-26" };

export const edits = [
  ["example becomes fallback", reference, fallback, "fallback", "role-changed"],
  ["OR inside a call", "", 'openai(env.MODEL || ("gpt-4-0314" as const))', "fallback", "added"],
  ["parameter default", "", 'function run(model = "gpt-4-0314") {}', "parameter-default", "added"],
  ["static concatenation", "", 'openai("gpt-4-" + "0314")', "provider-call", "added"],
  ["provider method", "", 'google.languageModel("gemini-2.0-flash")', "provider-call", "added"],
  ["field becomes argument", field, call, "provider-call", "role-changed"],
  ["quoted field", "", 'run({ "model": `gpt-4-0314` })', "model-field", "added"],
  ["same line duplicate", call, call + "; " + call, "provider-call", "added"],
  ["preserve unchanged role first", call + "; " + reference, field + "; " + call, "model-field", "role-changed"],
  ["TSX expression", "", 'const v = <View value={openai("gpt-4-0314")} />', "provider-call", "added"],
] as const;

export const controls = [
  ["example rename", reference, 'const other = "gpt-4-0314"'],
  ["line move", fallback, "\n\n" + fallback],
  ["remove call", call, ""],
  ["existing suppression", "", "// sunsetscan-ignore-next-line\n" + call],
  ["catalog", "", 'const ids = ["gpt-4-0314"]'],
  ["unknown provider", "", 'proxy.languageModel("gpt-4-0314")'],
  ["mismatched provider", "", 'google("gpt-4-0314")'],
  ["gateway prefix", "", 'run({ model: "openai/gpt-4-0314" })'],
  ["type annotation", "", 'type Model = "gpt-4-0314"'],
  ["reorder", call + "; " + field, field + "; " + call],
  ["case outside the registry", "", 'openai("custom-latest")'],
  ["different field", "", 'run({ note: "gpt-4-0314" })'],
  ["label fallback", "", 'const label = title || "gpt-4-0314"'],
  ["display default", "", 'function render(label = "gpt-4-0314") {}'],
  ["commented out", "", "// " + call],
  ["remove duplicate", call + "; " + call, call],
] as const;
