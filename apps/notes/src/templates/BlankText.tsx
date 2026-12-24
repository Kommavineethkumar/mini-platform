// "Your own templates" (labs): a template's text to write in, its blanks marked. A text box cannot mark its own words, so a
// copy of the text in the same type lies behind it with only the marks showing; the copy also gives the box its height.
import { useMemo, useRef } from "preact/hooks";
import { Button } from "@mini/kit";
import { applyEdit } from "../insert/textEdit";
import { blankName, blanksIn, isToday } from "./model";

export function BlankText({ value, onInput, error }: { value: string; onInput: (text: string) => void; error?: string }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const pieces = useMemo(() => {
    const out: { text: string; blank: boolean }[] = [];
    let at = 0;
    for (const b of blanksIn(value)) { out.push({ text: value.slice(at, b.from), blank: false }, { text: value.slice(b.from, b.to), blank: true }); at = b.to; }
    return [...out, { text: value.slice(at), blank: false }];
  }, [value]);
  /** The words chosen become a blank called that; with none chosen a new one goes in, its name ready to type. */
  const add = (today: boolean) => {
    const ta = box.current;
    if (!ta) return;
    const { selectionStart: from, selectionEnd: to } = ta, name = today ? "Today" : from === to ? "Name" : blankName(value.slice(from, to));
    applyEdit(ta, { from, to, insert: `{${name}}`, selFrom: today ? from + name.length + 2 : from + 1, selTo: from + name.length + (today ? 2 : 1) });
  };
  const keep = (e: MouseEvent) => e.preventDefault();
  return (
    <div>
      <div class="tpl-text-head">
        <label class="lbl" for="tpl-text">Text</label>
        {/* The press must not take the choice of words away. */}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: it only keeps the keyboard where it is; the buttons in it act */}
        <span onMouseDown={keep} role="presentation">
          <Button size="sm" kind="ghost" icon="plus" onClick={() => add(false)}>Add blank</Button>
          <Button size="sm" kind="ghost" icon="cal" onClick={() => add(true)}>Today's date</Button>
        </span>
      </div>
      <div class="tpl-text">
        <div class="tpl-text-copy" aria-hidden="true">{pieces.map((p, i) => (p.blank ? <mark key={i}>{p.text}</mark> : p.text))}{"\n"}</div>
        <textarea ref={box} id="tpl-text" value={value} aria-invalid={error ? true : undefined} aria-describedby="tpl-text-hint" spellcheck onInput={(e) => onInput(e.currentTarget.value)} />
      </div>
      <div class="hint" id="tpl-text-hint">{error ? <span class="tpl-error" role="alert">{error}</span> : <>Words in {"{ }"} are filled in each time. Two blanks with the same name are filled in together.{blanksIn(value).some((b) => isToday(b.name)) && " Today is the day the note is made, written the way it is shown."}</>}</div>
    </div>
  );
}
