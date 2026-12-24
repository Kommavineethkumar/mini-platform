// The small card at a name (namesField.ts shows it): what its definition says, that there is none, how far the reading is,
// or a field for its new name. Plain elements, like the card of "Say what is wrong in this file".
import { formatShortcut } from "@mini/kit";
import type { EditorCore } from "../editorCoreLazy";
import type { EditorState } from "@codemirror/state";
import type { Answer } from "./find";
import type { Progress } from "./index";
import type { Hover } from "../code/types";
import { KIND_WORD, type Place } from "./model";
import { outsideWords } from "./outside";
import type { Uses } from "./engine";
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

/** Where an answer is from, in the same words wherever it is shown. */
export const byWords = (by: Uses["by"]): string => (!by ? "Found by name" : "program" in by ? `Exact, from ${by.program}` : `Found by name. ${by.why}`);
/** A definition in a library, which can't be opened from here: where it is, and what the program says of it. */
export function outsideCard(core: EditorCore, state: EditorState, name: string, at: { abs: string; line: number; hover: Hover | null }, by: string): HTMLElement {
  const c = card("Where it is defined"), { whose, file } = outsideWords(at.abs);
  c.append(el("p", "", `“${name}” is defined in ${whose || "a file"}, outside this folder, so it can’t be opened here.`));
  // Of the code before the first words, the last says what it is; one before that, where it belongs.
  const parts = at.hover?.parts ?? [], talk = parts.findIndex((p) => p.kind !== "code"), words = parts[talk], code = (talk < 0 ? parts : parts.slice(0, talk)).at(-1);
  if (code) core.colored(state, code.text, c.appendChild(el("pre", "wrap")));
  // The first paragraph only: F1 has the rest, with its links.
  const first = words?.text.replace(/\r/g, "").split(/\n\s*\n/).find((s) => /\w/.test(s.replace(/\[[^\]]*\]\([^)]*\)/g, "")))?.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*_#]/g, "").replace(/\s+/g, " ").trim();
  if (first) c.append(el("p", "ed-name-more", first.length > 240 ? `${first.slice(0, 240)}…` : first));
  const from = c.appendChild(el("p", "ed-name-by", `${file}, line ${at.line.toLocaleString()}. ${by}.`));
  from.title = at.abs;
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
export function peekCard(core: EditorCore, state: EditorState, place: Place, code: string, same: boolean, go: (() => void) | null, by?: string): HTMLElement {
  const c = card("Where it is defined"), head = c.appendChild(el("div", "ed-name-head"));
  head.append(el("b", "", base(place.path)), el("span", "num", `line ${place.line.toLocaleString()}`));
  if (place.kind) head.append(el("span", "", place.owner ? `${KIND_WORD[place.kind]} of ${place.owner}` : KIND_WORD[place.kind]));
  head.title = place.path;
  const pre = c.appendChild(el("pre"));
  if (same) core.colored(state, code, pre); else pre.textContent = code;
  if (by) c.append(el("p", "ed-name-by", `${by}.`));
  if (go) c.appendChild(el("div", "ed-name-acts")).append(button("Go there", go, formatShortcut("F12")));
  return c;
}

const places = (n: number): string => `${n.toLocaleString()} ${n === 1 ? "place" : "places"}`;
/** What the field for a new name is about. */
export interface RenameAsk {
  name: string;
  /** What is typed in it at first. */
  value?: string;
  /** What is wrong with a name, in words, or null. `stop`: it cannot be one at all. */
  wrong(next: string): { words: string; stop: boolean } | null;
  /** Said under the field while nothing is wrong. It can be told more later (`tell`). */
  words: string;
  /** What the button says. */
  label: string;
  /** Where the places are from, under it all. */
  by?: string;
}
export interface RenameDoes {
  /** Resolves with what went wrong, in words, or null when it is under way. */
  rename(next: string): Promise<string | null> | null;
  every: { label: string; run(next: string): void } | null;
  close(): void;
}
/** The field for a new name. `tell` changes the words and the button while it is up. */
export function renameCard(ask: RenameAsk, does: RenameDoes): { dom: HTMLElement; tell(more: Partial<Pick<RenameAsk, "words" | "label">>): void } {
  let at = ask, busy = false, failed: string | null = null;
  const c = card(`New name for ${ask.name}`), field = c.appendChild(el("input", "ed-name-field")), said = el("p", "ed-name-said"), acts = el("div", "ed-name-acts");
  const go = button("", () => run(), formatShortcut("Enter")), label = document.createTextNode("");
  go.prepend(label);
  go.classList.add("primary");
  field.type = "text"; field.value = ask.value ?? ask.name; field.spellcheck = false; field.autocomplete = "off";
  field.setAttribute("aria-label", `New name for ${ask.name}`);
  field.style.width = `${Math.min(40, Math.max(18, Math.max(ask.name.length, field.value.length) + 4))}ch`;
  said.setAttribute("role", "status");
  const look = () => {
    const next = field.value.trim(), wrong = at.wrong(next), same = next === at.name, warn = failed ?? ((!same && wrong?.words) || null);
    go.disabled = busy || same || !!wrong?.stop;
    if (wider) wider.disabled = go.disabled;
    label.data = at.label;
    said.textContent = busy ? "Looking for every place…" : warn ?? (at.words);
    said.classList.toggle("warn", !busy && !!warn);
  };
  const run = () => {
    const next = field.value.trim();
    if (go.disabled || next === at.name) return;
    const work = does.rename(next);
    if (!work) return;
    busy = true; failed = null; look();
    void work.then((wrong) => { busy = false; failed = wrong; if (c.isConnected) { look(); field.focus(); } });
  };
  field.addEventListener("input", () => { failed = null; look(); });
  field.addEventListener("keydown", (e) => {
    e.stopPropagation(); // the field's own: none of it is typed into the text
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) run(); }
    else if (e.key === "Escape") { e.preventDefault(); does.close(); }
  });
  const { every } = does, wider = every ? button(every.label, () => { if (!go.disabled) every.run(field.value.trim()); }) : null;
  acts.append(go, ...(wider ? [wider] : []));
  c.append(said, acts);
  if (ask.by) c.append(el("p", "ed-name-by", `${ask.by}.`));
  c.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); does.close(); } });
  look();
  queueMicrotask(() => requestAnimationFrame(() => { field.focus(); field.select(); }));
  return { dom: c, tell: (more) => { at = { ...at, ...more }; look(); } };
}
/** What the field says when the places were found in this file alone. */
export const hereWords = (plan: Pick<Plan, "certain" | "shared" | "name">): string => (plan.certain
  ? plan.shared ? "Only this file changes. Other files that use this name keep the old one." : "Only this file changes, as one step you can undo."
  : `Every “${plan.name}” in this file’s code changes. Some may mean something else.`);
export const hereLabel = (n: number): string => `Rename in ${places(n)}`;
