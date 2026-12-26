// A comparison as `unifiedDiff` writes it, one element a line, so what came in and what went carries its own wash beside its sign.
// Every line keeps its break, so the text selected and copied from it is the comparison as written.
import { useMemo } from "preact/hooks";
import "./diffLines.css";

export function DiffLines({ text }: { text: string }) {
  return useMemo(() => {
    const lines = text.split("\n"), head = lines[0]?.startsWith("--- ") && lines[1]?.startsWith("+++ ") ? 2 : 0;
    // A sentence in place of a comparison ("The current file matches…") is only words.
    if (!head) return <>{text}</>;
    return <>{lines.map((line, i) => <span key={i} class={`diff-line${i < head ? " head" : line[0] === "+" ? " add" : line[0] === "-" ? " del" : ""}`}>{i < lines.length - 1 ? `${line}\n` : line}</span>)}</>;
  }, [text]);
}
