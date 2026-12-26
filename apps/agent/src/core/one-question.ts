// What the person let the Agent read for one question goes to the model for that question only (docs/design/people.md, "Asked
// by the Agent"; a table file, apps/tables/README.md). While the run that asked goes on, its result is an ordinary tool result with a mark (`oneQuestion`). A
// summary never takes it in, and when the run is over the chat's history keeps a stand-in in its place, so no later message,
// branch, copy or summary of the chat has it. The step in the chat keeps what was found, for the person. Pure.
//
// It is a short list and not every answer that says `private: true`: the Browser says that of a private tab too, and what a
// chat read there is still needed while the person goes on asking about it.
import type { ContentBlock, ModelMessage, Step } from "./types";
import { TABLE_READS } from "./tableAsks";
import { READ_OUTPUT_TOOL } from "./virtual-names";

const FOR_ONE_QUESTION: ReadonlySet<string> = new Set(["people.lookup.v1"]);

export const STAND_IN = "[Contact details were looked up here for an earlier question and are not repeated. Look them up again if they are needed.]";
export const TABLE_STAND_IN = "[A table file was looked up here for an earlier question, and what it holds is not repeated. Ask Tables again if it is needed.]";

type Use = Extract<ContentBlock, { type: "tool_use" }>;
type Found = Pick<Step, "action" | "output" | "outputRef" | "toolUseId">;

const ofTable = (s: Found): boolean => !!s.action && TABLE_READS.has(s.action) && !!s.output;
/** Did this step find something that is for one question? An answer that found nobody is not marked private and may stay. */
export const forOneQuestion = (s: Found): boolean =>
  ofTable(s) || (!!s.action && FOR_ONE_QUESTION.has(s.action) && (s.output as { private?: unknown } | null | undefined)?.private === true);

/** Marks the results of one turn that are for this question, and what `read_output` read back of one that was too long. */
export function markOneQuestion(results: readonly ContentBlock[], uses: readonly Pick<Use, "id" | "name" | "input">[], steps: readonly Found[]): ContentBlock[] {
  const found = steps.filter(forOneQuestion);
  if (!found.length) return [...results];
  return results.map((b) => {
    if (b.type !== "tool_result") return b;
    const use = uses.find((u) => u.id === b.toolUseId);
    const ref = use?.name === READ_OUTPUT_TOOL ? (use.input as { ref?: unknown } | null)?.ref : undefined;
    const its = found.find((s) => s.toolUseId === b.toolUseId || (typeof ref === "string" && !!s.outputRef && s.outputRef === ref.trim()));
    return its ? { ...b, oneQuestion: ofTable(its) ? "table" : true } : b;
  });
}

const marked = (b: ContentBlock) => b.type === "tool_result" && !!b.oneQuestion;
const holds = (m: ModelMessage) => typeof m.content !== "string" && m.content.some(marked);

/** The history as the run that asked sends it: everything, without the marks, which are not the provider's. */
export function withoutMarks(history: readonly ModelMessage[]): readonly ModelMessage[] {
  if (!history.some(holds)) return history;
  return history.map((m) => (typeof m.content === "string" || !holds(m) ? m : { ...m, content: m.content.map((b) => {
    if (b.type !== "tool_result") return b;
    const { oneQuestion: _mark, ...bare } = b;
    return bare;
  }) }));
}

/**
 * The history without what was for one question: each marked result is the stand-in (the call keeps its result, as providers
 * ask), and the model's reasoning from there on, which may repeat it, is left out. Its written answers stay. `all`: the
 * reasoning also when no mark is left, because a summary took the marked result away.
 */
export function withoutOneQuestion(history: ModelMessage[], all = false): ModelMessage[] {
  const first = history.findIndex(holds);
  if (first < 0 && !all) return history;
  return history.map((m, at) => {
    if (at < first || typeof m.content === "string") return m;
    const content = m.content
      .filter((b) => b.type !== "thinking" && b.type !== "redacted_thinking")
      .map((b): ContentBlock => (b.type === "tool_result" && b.oneQuestion ? { type: "tool_result", toolUseId: b.toolUseId, content: b.oneQuestion === "table" ? TABLE_STAND_IN : STAND_IN } : b));
    return { ...m, content };
  });
}
