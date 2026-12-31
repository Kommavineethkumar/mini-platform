// A file's text with its line numbers, in the preview and in a shared copy. Each line is an element that carries its own number, so
// the two stay side by side when a long one wraps. The lines are held in parts, and the browser lays out only the parts near what is
// in sight, so a very long file opens too while all of it can still be selected and copied.
import { useMemo } from "preact/hooks";

const PART = 100;

/** Pure: the lines of `text` in parts of at most `PART`, each with how many lines are above it. A line keeps its break, so copied text has it. */
export function codeParts(text: string): { above: number; lines: string[] }[] {
  const lines = text.split("\n"), out: { above: number; lines: string[] }[] = [];
  for (let at = 0; at < lines.length; at += PART) out.push({ above: at, lines: lines.slice(at, at + PART).map((line, i) => (at + i < lines.length - 1 ? `${line}\n` : line)) });
  return out;
}

export function NumberedCode({ text }: { text: string }) {
  return useMemo(() => {
    const parts = codeParts(text), last = parts.at(-1);
    return <pre class="code lined" style={{ "--digits": String((last?.above ?? 0) + (last?.lines.length ?? 1)).length }}>{parts.map(({ above, lines }) => (
      <span key={above} class="code-part" style={{ counterReset: `line ${above}`, containIntrinsicBlockSize: `auto ${(lines.length * 1.65).toFixed(2)}em` }}>
        {/* A part that the browser may leave out of the layout counts for itself: the count above it does not reach in, so its first line says its own number. */}
        {lines.map((line, i) => <span key={i} class="code-line" style={i ? undefined : { counterSet: `line ${above + 1}` }}>{line}</span>)}
      </span>
    ))}</pre>;
  }, [text]);
}
