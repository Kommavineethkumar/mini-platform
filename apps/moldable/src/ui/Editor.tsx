// A plain textarea with a line-number gutter. Tab indents; Escape then Tab leaves it (so keyboard users are never trapped).
import { useRef } from "preact/hooks";
import { Icon } from "@mini/kit";
import { macCtrl } from "./hooks";

export type RunMode = "run" | "inspect" | "print";

interface Props { value: string; onChange(v: string): void; errorLine?: number; onRun(mode: RunMode): void }

export function Editor({ value, onChange, errorLine, onRun }: Props) {
  const gutter = useRef<HTMLDivElement>(null);
  const escaped = useRef(false);

  const onKeyDown = (e: KeyboardEvent) => {
    const t = e.currentTarget as HTMLTextAreaElement;
    const mod = e.metaKey || e.ctrlKey;
    const wasEscaped = escaped.current;
    escaped.current = e.key === "Escape";
    if (mod && e.key === "Enter") onRun(e.shiftKey ? "inspect" : "run");
    else if (mod && !macCtrl(e) && e.key.toLowerCase() === "p") onRun("print");
    else if (e.key === "Tab" && !e.shiftKey && !wasEscaped && !mod && !e.altKey) {
      t.setRangeText("  ", t.selectionStart, t.selectionEnd, "end");
      onChange(t.value);
    } else return;
    e.preventDefault();
  };

  return (
    <div class="mo-editor">
      <div ref={gutter} class="mo-editor-gutter" aria-hidden="true">
        {value.split("\n").map((_, i) => (
          <div class={i + 1 === errorLine ? "err" : undefined}>{i + 1 === errorLine ? <Icon name="warn" size={11} /> : null}{i + 1}</div>
        ))}
      </div>
      <textarea class="mo-editor-input" aria-label="Script" aria-description="Tab inserts spaces. Press Escape, then Tab, to leave the editor."
        value={value} wrap="off" spellcheck={false} autocapitalize="off" autocomplete="off"
        onInput={(e) => onChange((e.currentTarget as HTMLTextAreaElement).value)} onKeyDown={onKeyDown}
        onScroll={(e) => { if (gutter.current) gutter.current.scrollTop = (e.currentTarget as HTMLTextAreaElement).scrollTop; }} />
    </div>
  );
}
