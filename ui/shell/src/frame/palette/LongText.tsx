// The words an app says about itself or an action, in the palette's detail side. They are written for people and for agents
// alike, so some run to a dozen lines and pushed the form and its Run button out of sight: past `LONG` characters the first
// lines show, with the rest one press away.
import { useState } from "preact/hooks";
import { plainWords } from "./plainWords";

/** About five lines of the detail side; anything shorter is shown whole. */
const LONG = 200;

export function LongText({ text, class: cls = "" }: { text: string; class?: string }) {
  const [open, setOpen] = useState(false);
  const t = plainWords(text);
  const long = t.length > LONG;
  return (
    <div class={`muted pal-long ${cls}`}>
      <div class={long && !open ? "pal-long-text cut" : "pal-long-text"}>{t}</div>
      {long && <button type="button" class="pal-long-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Show less" : "Show more"}</button>}
    </div>
  );
}
