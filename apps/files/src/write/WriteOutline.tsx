// The headings beside a Markdown text that is being written: they keep up with it, and a press brings the text and the cursor to one.
import { useMemo } from "preact/hooks";
import { headingsOf } from "../previews/markdown";

export function WriteOutline({ text, go }: { text: string; go: (line: number) => void }) {
  const heads = useMemo(() => headingsOf(text), [text]);
  if (heads.length < 2) return null;
  const top = Math.min(...heads.map((h) => h.level));
  return <nav aria-label="Markdown outline" class="outline pv-outline">{heads.map((h, i) =>
    <button type="button" key={i} title={h.text} style={{ paddingInlineStart: `calc(var(--sp-2) + ${Math.min(h.level - top, 4)} * var(--sp-25))` }} onClick={() => go(h.line)}>{h.text}</button>)}</nav>;
}
