// "1 problem" in the status bar (Labs, `labsProblems`): a press goes to it. A leaf, so typing never draws the Editor again.
import { useEffect, useState } from "preact/hooks";
import { formatShortcut, Icon } from "@mini/kit";
import { problemsLabel } from "./list";
import type { Problems } from "./useProblems";

export function ProblemCount({ problems, onGo }: { problems: Problems; onGo: () => void }) {
  const { told } = problems;
  const [t, setT] = useState(told.now);
  useEffect(() => { setT(told.now()); return told.subscribe(setT); }, [told]);
  const note = <span class={t.note ? "sb ed-problem-nothing" : "ed-problem-said"} role="status">{t.note}</span>;
  if (!problems.on || !t.count) return note;
  return <>
    <button type="button" class="sb ed-problems-count" title={`Go to ${t.count === 1 ? "it" : "the next one"} and see what is wrong (${formatShortcut("F8")})`} onClick={onGo}><Icon name="warn" size={12} />{problemsLabel(t.count)}</button>
    {/* The sentence at the place itself is drawn by the text's own view, which a screen reader is not told of. */}
    <span class="ed-problem-said">{t.words}</span>
    {note}
  </>;
}
