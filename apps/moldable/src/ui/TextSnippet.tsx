import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { parseBlocks } from "../core/notebook";
import { useKeptCaret } from "./hooks";
import { RichText } from "./RichText";

interface Props {
  source: string;
  onChange(source: string): void;
  onOpenTitle(title: string): void;
  /** Start in the field. Left out: when there is no text yet. */
  start?: boolean;
  readOnly?: boolean;
}

/** Prose that reads as formatted text; click or Enter turns it into a textarea. */
export function TextSnippet({ source, onChange, onOpenTitle, start, readOnly }: Props) {
  const [wants, setEditing] = useState(start ?? !source);
  const editing = wants && !readOnly;
  const area = useRef<HTMLTextAreaElement>(null);
  const view = useRef<HTMLDivElement>(null);
  useKeptCaret(area, source);
  const blocks = useMemo(() => parseBlocks(source), [source]);
  useEffect(() => { if (editing) area.current?.focus(); }, [editing]);

  if (editing) {
    return (
      <textarea ref={area} class="inp sf-edit" aria-label="Text" aria-description="Press Escape to finish editing." rows={Math.max(3, source.split("\n").length + 1)}
        value={source} onInput={(e) => onChange((e.currentTarget as HTMLTextAreaElement).value)} onBlur={() => setEditing(false)}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setEditing(false); requestAnimationFrame(() => view.current?.focus()); } }} />
    );
  }
  if (readOnly) return <div class="sf-prose sf-still-prose">{blocks.length ? <RichText blocks={blocks} onOpenTitle={onOpenTitle} /> : <p class="sf-muted">Empty.</p>}</div>;
  return (
    <div ref={view} class="sf-prose" role="group" aria-label="Text" aria-description="Press Enter to edit." tabIndex={0}
      onClick={(e) => { if (!(e.target as Element).closest("a,button")) setEditing(true); }}
      onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) { e.preventDefault(); setEditing(true); } }}>
      {blocks.length ? <RichText blocks={blocks} onOpenTitle={onOpenTitle} /> : <p class="sf-muted">Empty. Click to write. Link a page with [[Title]].</p>}
    </div>
  );
}
