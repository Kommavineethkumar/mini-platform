// A file's text with its line numbers, in the preview and in a shared copy.
import { useMemo } from "preact/hooks";

/** Up to this many lines, each line is an element that carries its own number, so the two stay side by side when a long one wraps. */
const MAX_LINED = 5000;

export function NumberedCode({ text }: { text: string }) {
  return useMemo(() => {
    const lines = text.split("\n");
    // An element for every line of a very long file would take too long to draw: its numbers are one column beside lines that
    // do not wrap, so each still takes one row.
    if (lines.length > MAX_LINED) return <><pre class="line-numbers" aria-hidden="true">{lines.map((_, i) => i + 1).join("\n")}</pre><pre class="code unwrapped">{text}</pre></>;
    return <pre class="code lined" style={{ "--digits": String(lines.length).length }}>{lines.map((line, i) => <span key={i} class="code-line">{i < lines.length - 1 ? `${line}\n` : line}</span>)}</pre>;
  }, [text]);
}
