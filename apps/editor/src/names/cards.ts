// The small card at a name (namesField.ts shows it): what its definition says, that there is none, how far the reading is,
// or a field for its new name. Plain elements, like the card of "Say what is wrong in this file".
import { formatShortcut } from "@mini/kit";
import type { EditorCore } from "../editorCoreLazy";
import type { EditorState } from "@codemirror/state";
import type { Answer } from "./find";
import type { Progress } from "./index";
import { KIND_WORD, type Place } from "./model";
import type { Plan } from "./rename";

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
function button(label: string, run: () => void, key?: string): HTMLButtonElement {
  const b = el("button", "btn sm", label);
  b.type = "button";
  if (key) b.appendChild(el("span", "kbd", key));
  b.addEventListener("mousedown", (e) => e.preventDefault()); // the caret and the card stay until the press is done
  b.addEventListener("click", run);
  return b;
}
const card = (label: string): HTMLDivElement => { const c = el("div", "ed-name-card"); c.setAttribute("role", "group"); c.setAttribute("aria-label", label); return c; };
const base = (p: string): string => p.slice(p.lastIndexOf("/") + 1);

/** Why there is nowhere to go, in a sentence or two. */
export function noneWords(a: Extract<Answer, { kind: "none" }>, note: string | null): string {
  const name = a.name.length > 60 ? `${a.name.slice(0, 60)}…` : a.name;
  if (a.why === "language") return `“${name}” is part of the language or the browser, so it is not defined in this folder.`;
  if (a.why === "file") return `There is no file at ${name} in this folder.`;
  if (a.why) return a.why.package === name ? `${name} is a package, and packages are not looked through.` : `“${name}” comes from ${a.why.package}, which is not in this folder.`;
  return `No definition of “${name}” in this folder. It may come from a package.${note ? ` ${note}` : ""}`;
}
export function wordsCard(words: string, acts: { label: string; run(): void }[] = []): HTMLElement {
  const c = card("About this name");
  c.append(el("p", "", words));
  if (acts.length) { const row = c.appendChild(el("div", "ed-name-acts")); for (const a of acts) row.append(button(a.label, a.run)); }
  return c;
}

/** Said while the folder is read: how far it is, and a way to what there is so far. */
export function busyCard(name: string, now: () => Progress, follow: (fn: (p: Progress) => void) => () => void): HTMLElement {
  const c = card("Looking"), p = c.appendChild(el("p", "ed-name-busy")), say = (at: Progress) => { p.textContent = progressWords(at, name); if (!c.isConnected && shown) off(); shown ||= c.isConnected; };
  let shown = false;
  const off = follow(say);
  say(now());
  return c;
}
export const progressWords = (p: Progress, name?: string): string => {
  const of = p.total ? ` ${p.done.toLocaleString()} of ${p.total.toLocaleString()} files read.` : "";
  return `${name ? `Looking for “${name}” in the folder.` : "Reading the folder."}${of}`;
};

/** The definition's first lines, with where it is. */
export function peekCard(core: EditorCore, state: EditorState, place: Place, code: string, same: boolean, go: (() => void) | null): HTMLElement {
  const c = card("Where it is defined"), head = c.appendChild(el("div", "ed-name-head"));
  head.append(el("b", "", base(place.path)), el("span", "num", `line ${place.line.toLocaleString()}`));
  if (place.kind) head.append(el("span", "", place.owner ? `${KIND_WORD[place.kind]} of ${place.owner}` : KIND_WORD[place.kind]));
  head.title = place.path;
  const pre = c.appendChild(el("pre"));
  if (same) core.colored(state, code, pre); else pre.textContent = code;
  if (go) c.appendChild(el("div", "ed-name-acts")).append(button("Go there", go, formatShortcut("F12")));
  return c;
}

const places = (n: number): string => `${n.toLocaleString()} ${n === 1 ? "place" : "places"}`;
/** The field for a new name. `every`: opens the way to change it in other files too, with what is typed. */
export function renameCard(plan: Plan, does: { rename(next: string): void; every: { label: string; run(next: string): void } | null; close(): void }): HTMLElement {
  const c = card(`New name for ${plan.name}`), field = c.appendChild(el("input", "ed-name-field")), said = el("p", "ed-name-said"), acts = el("div", "ed-name-acts");
  const go = button(`Rename in ${places(plan.places.length)}`, () => run(), formatShortcut("Enter"));
  go.classList.add("primary");
  field.type = "text"; field.value = plan.name; field.spellcheck = false; field.autocomplete = "off";
  field.setAttribute("aria-label", `New name for ${plan.name}`);
  field.style.width = `${Math.min(40, Math.max(18, plan.name.length + 4))}ch`;
  said.setAttribute("role", "status");
  const look = () => {
    const next = field.value.trim(), wrong = plan.wrong(next), same = next === plan.name;
    go.disabled = same || !!wrong?.stop;
    said.textContent = (!same && wrong?.words) || (plan.certain
      ? plan.shared ? "Only this file changes. Other files that use this name keep the old one." : "Only this file changes, as one step you can undo."
      : `Every “${plan.name}” in this file’s code changes. Some may mean something else.`);
    said.classList.toggle("warn", !same && !!wrong?.words);
  };
  const run = () => { const next = field.value.trim(); if (!go.disabled && next !== plan.name) does.rename(next); };
  field.addEventListener("input", look);
  field.addEventListener("keydown", (e) => {
    e.stopPropagation(); // the field's own: none of it is typed into the text
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) run(); }
    else if (e.key === "Escape") { e.preventDefault(); does.close(); }
  });
  acts.append(go);
  const { every } = does;
  if (every) acts.append(button(every.label, () => every.run(field.value.trim())));
  c.append(said, acts);
  c.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); does.close(); } });
  look();
  queueMicrotask(() => requestAnimationFrame(() => { field.focus(); field.select(); }));
  return c;
}
