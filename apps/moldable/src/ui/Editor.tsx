// A plain textarea with a line-number gutter. Tab indents; Escape then Tab leaves it (so keyboard users are never trapped).
import { useRef } from "preact/hooks";
import { Icon } from "@mini/kit";
import { macCtrl, useFieldText } from "./hooks";

export type RunMode = "run" | "inspect" | "print";

interface Props { value: string; /** `from`: what it read before. */ onChange(v: string, from: string): void; errorLine?: number; onRun(mode: RunMode): void; /** To read and run, not to change. */ readOnly?: boolean;
  /** Text pasted over `from` to `to`. True when it was taken and must not land in the script. */ onPaste?(text: string, from: number, to: number): boolean }

export function Editor({ value, onChange, errorLine, onRun, readOnly, onPaste }: Props) {
  const area = useRef<HTMLTextAreaElement>(null);
  const field = useFieldText(area, value, onChange);
  const gutter = useRef<HTMLDivElement>(null);
  const escaped = useRef(false);

  const onKeyDown = (e: KeyboardEvent) => {
    const t = e.currentTarget as HTMLTextAreaElement;
    const mod = e.metaKey || e.ctrlKey;
    const wasEscaped = escaped.current;
    escaped.current = e.key === "Escape";
    if (mod && e.key === "Enter") onRun(e.shiftKey ? "inspect" : "run");
    else if (mod && !macCtrl(e) && e.key.toLowerCase() === "p") onRun("print");
    else if (e.key === "Tab" && !readOnly && !e.shiftKey && !wasEscaped && !mod && !e.altKey) {
      t.setRangeText("  ", t.selectionStart, t.selectionEnd, "end");
      field.read();
    } else return;
    e.preventDefault();
  };

  return (
    <div class="mo-editor">
      <div ref={gutter} class="mo-editor-gutter" aria-hidden="true">
        {value.split("\n").map((_, i) => (
          <div class={i + 1 === errorLine ? "err" : undefined}>{i + 1 === errorLine ? <Icon name="warn" size={12} /> : null}{i + 1}</div>
        ))}
      </div>
      <textarea ref={area} class="mo-editor-input" aria-label="Script" aria-description={readOnly ? undefined : "Tab inserts spaces. Press Escape, then Tab, to leave the editor."} readOnly={readOnly}
        {...field.props} wrap="off" spellcheck={false} autocapitalize="off" autocomplete="off"
        onKeyDown={onKeyDown}
        onPaste={(e) => { const t = e.currentTarget; if (!readOnly && onPaste?.(e.clipboardData?.getData("text/plain") ?? "", t.selectionStart, t.selectionEnd)) e.preventDefault(); }}
        onScroll={(e) => { if (gutter.current) gutter.current.scrollTop = (e.currentTarget as HTMLTextAreaElement).scrollTop; }} />
    </div>
  );
}
