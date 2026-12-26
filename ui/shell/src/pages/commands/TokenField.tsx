// A field whose text can hold answers: "Lunch with [What]". What is in braces in the saved text is drawn as a pill with its plain
// name, which is taken out whole, and typed around. The text stays the only truth: the field is drawn from it and read back into it.
import { useEffect, useImperativeHandle, useLayoutEffect, useRef } from "preact/hooks";
import type { Ref } from "preact";
import { tokens } from "../../frame/picker/ownFill";

export interface TokenHandle { insert: (name: string) => void; focus: () => void }

/** What the field holds, as text: a pill is its name in braces, a line break is one. */
export function readTokens(el: Node): string {
  let out = "";
  for (const n of el.childNodes) {
    if (n.nodeType === 3) out += n.textContent ?? "";
    else if (n instanceof HTMLElement) out += n.dataset.token ? `{${n.dataset.token}}` : n.tagName === "BR" ? "\n" : `${out && !out.endsWith("\n") && n.tagName === "DIV" ? "\n" : ""}${readTokens(n)}`;
  }
  return out.replace(/\u200b/g, "");
}

function pill(name: string, says: (name: string) => string | null): HTMLElement {
  const el = document.createElement("span"), said = says(name);
  el.dataset.token = name;
  el.className = "cmd-token";
  el.contentEditable = "false";
  if (said === null) el.dataset.lost = "";
  el.textContent = said ?? "Not there any more";
  return el;
}
function draw(el: HTMLElement, value: string, says: (name: string) => string | null): void {
  const out: Node[] = [];
  let at = 0;
  const text = (t: string) => { if (t) out.push(document.createTextNode(t)); };
  for (const m of value.matchAll(tokens())) { text(value.slice(at, m.index)); out.push(pill(m[1]!, says)); at = m.index + m[0].length; }
  text(value.slice(at));
  // The caret needs a place after a pill that ends the text.
  if (out.at(-1) instanceof HTMLElement) out.push(document.createTextNode("\u200b"));
  el.replaceChildren(...out);
}
const caretEnd = (el: HTMLElement) => { const s = window.getSelection(), r = document.createRange(); r.selectNodeContents(el); r.collapse(false); s?.removeAllRanges(); s?.addRange(r); };

export function TokenField({ id, value, onChange, says, placeholder, label, lines, invalid, describedBy, handle }: {
  id: string; value: string; onChange: (v: string) => void; /** The plain name of what stands in braces, or null for a name nobody knows. */ says: (name: string) => string | null;
  placeholder?: string; label: string; lines?: boolean; invalid?: boolean; describedBy?: string; handle?: Ref<TokenHandle>;
}) {
  const box = useRef<HTMLDivElement>(null);
  const names = [...value.matchAll(tokens())].map((m) => says(m[1]!) ?? "").join("\n");
  const drawn = useRef<string | null>(null), spare = useRef<TokenHandle>(null);
  /** Where the caret was when the field lost it, for a pill picked from the menu beside it. */
  const caret = useRef<Range | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || (drawn.current === names && readTokens(el) === value)) return;
    const had = document.activeElement === el;
    draw(el, value, says);
    drawn.current = names;
    if (had) caretEnd(el);
  }, [value, names]);
  useEffect(() => {
    const keep = () => { const s = window.getSelection(), el = box.current; if (s?.rangeCount && el?.contains(s.anchorNode)) caret.current = s.getRangeAt(0).cloneRange(); };
    document.addEventListener("selectionchange", keep);
    return () => document.removeEventListener("selectionchange", keep);
  }, []);
  const changed = () => { if (box.current) onChange(readTokens(box.current)); };
  useImperativeHandle(handle ?? spare, () => ({
    focus: () => box.current?.focus(),
    insert: (name) => {
      const el = box.current;
      if (!el) return;
      const r = caret.current && el.contains(caret.current.startContainer) ? caret.current : (() => { const x = document.createRange(); x.selectNodeContents(el); x.collapse(false); return x; })();
      const p = pill(name, says), after = document.createTextNode("\u200b");
      r.deleteContents(); r.insertNode(after); r.insertNode(p);
      const next = document.createRange(); next.setStart(after, 1); next.collapse(true);
      el.focus();
      const s = window.getSelection(); s?.removeAllRanges(); s?.addRange(next);
      caret.current = next.cloneRange();
      changed();
    },
  }), [says, onChange]);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a text field cannot hold the pills
    <div ref={box} id={id} class="inp cmd-field" role="textbox" tabIndex={0} contentEditable spellcheck={false} aria-label={label} aria-multiline={!!lines} aria-invalid={invalid || undefined} aria-describedby={describedBy}
      data-lines={lines ? "" : undefined} data-empty={value ? undefined : ""} data-placeholder={placeholder}
      onInput={changed}
      onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); if (lines) document.execCommand("insertText", false, "\n"); } }}
      onPaste={(e) => { e.preventDefault(); const t = e.clipboardData?.getData("text/plain") ?? ""; document.execCommand("insertText", false, lines ? t : t.replace(/\s*\n\s*/g, " ")); }}
      onDrop={(e) => e.preventDefault()} />
  );
}
