/**
 * A run that somebody saved, kept as a test (`pnpm replay:agent FILE --keep NAME`): the file it was saved as, why it is worth
 * keeping, and what the agent does with it. `saved-runs.test.ts` replays each one with the agent of the checkout.
 */
import { readRecording, scrubbed, type RunRecording } from "../../src/core/run-recording";
import type { ReplayReport } from "../harness-eval/replay-run";

export const SAVED_KIND = "mini.agent-run-test";

export interface Expected {
  ended: { status: string; reason?: string };
  /** Every call the model made, by its name for the tool, and how it came out. */
  steps: { tool: string; did: string }[];
  /** Words the model has to be told at some point, and words it may never be told. */
  told?: string[];
  notTold?: string[];
}
export interface SavedRun {
  kind: typeof SAVED_KIND;
  /** What went wrong, or what must stay as it is, in a sentence. */
  why: string;
  expected: Expected;
  run: RunRecording;
}

/** A file as the tool is given it: a run saved from Mini, or one that is kept as a test already. */
export function readSaved(value: unknown): { run: RunRecording; kept?: SavedRun } | { error: string } {
  const kept = (value as { kind?: unknown } | null)?.kind === SAVED_KIND ? (value as SavedRun) : undefined;
  const read = readRecording(kept ? kept.run : value);
  return "error" in read ? read : { run: read.recording, ...(kept ? { kept } : {}) };
}

/** Everything the model was sent, but for what it said itself. */
const toldIn = (r: ReplayReport): string => r.calls.map((c) => [c.request.system, ...c.request.messages.filter((m) => m.role === "user").map((m) => (typeof m.content === "string" ? m.content : m.content.map((b) => (b.type === "text" ? b.text : b.type === "tool_result" ? (typeof b.content === "string" ? b.content : JSON.stringify(b.content)) : "")).join("\n")))].join("\n")).join("\n");

export const expectedOf = (r: ReplayReport, more: Pick<Expected, "told" | "notTold"> = {}): Expected => ({
  ended: { status: r.now.status, ...(r.now.reason ? { reason: r.now.reason } : {}) }, steps: r.steps.map((s) => ({ tool: s.name, did: s.now })),
  ...(more.told?.length ? { told: more.told } : {}), ...(more.notTold?.length ? { notTold: more.notTold } : {}),
});

const ended = (e: { status: string; reason?: string }) => [e.status, e.reason].filter(Boolean).join(", ");
/** What came out other than expected, a line each. Empty: the test passes. */
export function differs(want: Expected, r: ReplayReport): string[] {
  const now = expectedOf(r), said = toldIn(r), out: string[] = [];
  for (let i = 0; i < Math.max(want.steps.length, now.steps.length); i++) {
    const a = want.steps[i], b = now.steps[i];
    if (a?.tool !== b?.tool || a?.did !== b?.did) out.push(`Step ${i + 1}: expected ${a ? `${a.tool} ${a.did}` : "nothing"}, got ${b ? `${b.tool} ${b.did}` : "nothing"}${r.steps[i]?.why ? ` (${r.steps[i]?.why?.split("\n")[0]})` : ""}`);
  }
  if (ended(want.ended) !== ended(now.ended)) out.push(`Expected to end with ${ended(want.ended)}, ended with ${ended(now.ended)}${r.now.error ? ` (${r.now.error})` : ""}`);
  if (r.extra) out.push(`The agent asked the model ${r.extra} more time${r.extra === 1 ? "" : "s"} than the run has answers for`);
  for (const w of want.told ?? []) if (!said.includes(w)) out.push(`The model was not told “${w}”`);
  for (const w of want.notTold ?? []) if (said.includes(w)) out.push(`The model was told “${w}”`);
  return out;
}

export interface Keep { why?: string; told?: string[]; notTold?: string[]; hide?: string[] }
/** The run as a test that expects what the agent does with it today. It goes into the repository, so its private details are looked for once more. */
export function kept(run: RunRecording, r: ReplayReport, o: Keep, had?: SavedRun): SavedRun {
  const { clean } = scrubbed(run, o.hide);
  return { kind: SAVED_KIND, why: o.why ?? had?.why ?? "", expected: expectedOf(r, { told: o.told ?? had?.expected.told, notTold: o.notTold ?? had?.expected.notTold }), run: clean };
}

/** What people wrote in it, to be read before it is committed. */
export const peoplesWords = (run: RunRecording): string[] => [
  run.prompt, ...(run.steers ?? []).map((s) => s.text), ...run.answers.flatMap((a) => (a.status === "answered" ? [a.text] : [])), ...(run.notes ?? []).map((n) => n.text),
].map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean);
