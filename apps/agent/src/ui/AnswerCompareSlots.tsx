// Where compared answers show in a chat (core/answer-compare.ts): the open comparison at its end, and one quiet line under an answer
// that was one of several. Small on purpose: the answers themselves are drawn by AnswerCompare.tsx, loaded when there are any.
import { useEffect } from "preact/hooks";
import type { AnswerCompare } from "../core/answer-compare";
import type { Conversation } from "../core/types";
import type { Controller, UiState } from "./controller";
import { lazyModule } from "./lazy";

const LazyBoard = lazyModule(() => import("./AnswerCompare").then((m) => m.AnswerBoard));
const LazyLine = lazyModule(() => import("./AnswerCompare").then((m) => m.OtherAnswers));
const LazyAside = lazyModule(() => import("./AnswerCompare").then((m) => m.PutAside));

const listOf = (s: UiState, chat: string | undefined): AnswerCompare[] => (chat ? s.answerCompares?.[chat] ?? [] : []);
const open = (x: AnswerCompare) => !x.kept && !x.closed;

/** Whether the open chat has answers waiting to be chosen from: its empty state gives way to them. */
export const hasOpenAnswers = (s: UiState): boolean => listOf(s, s.conv?.id).some(open);

/** The comparison nobody has settled yet, at the end of the chat. */
export function OpenAnswers({ c, s, conv }: { c: Controller; s: UiState; conv: Conversation }) {
  useEffect(() => { if (typeof c.answers === "function") void c.answers((a) => a.load(conv.id)); }, [c, conv.id]);
  const list = listOf(s, conv.id), last = conv.items.at(-1)?.id;
  return (
    <>
      {list.filter(open).map((x) => <LazyBoard key={x.id} c={c} s={s} chat={conv.id} compare={x} />)}
      {list.filter((x) => x.closed && !x.kept && !x.replaces && x.after === last).slice(-1).map((x) => <LazyAside key={x.id} c={c} s={s} chat={conv.id} compare={x} />)}
    </>
  );
}

/** Under an answer that was one of several: what it did not do, and the way to the others. */
export function AnswersLine({ c, s, conv, runId, last }: { c: Controller; s: UiState; conv: Conversation; runId: string; last: boolean }) {
  const x = listOf(s, conv.id).find((k) => k.kept && k.sides.some((y) => y.runId === runId));
  const side = x?.sides.find((y) => y.runId === runId);
  return x && side ? <LazyLine c={c} s={s} chat={conv.id} compare={x} side={side} last={last} /> : null;
}
