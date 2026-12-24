// Change code by saying so (Labs, `labsSayEdit`): one question for each file at most, from the words to the lines that are kept. The
// view only shows what is here. The text of a file is changed in one place, `keep`, by a press; everything before it is a proposal
// drawn over the text (sayField.ts), which the model never touches itself.
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { type Chunk, type TextModel, askFailed, wholeText } from "@mini/kit/src/askModel";
import { indentUnitOf, type Indent } from "../indent/detect";
import { problemsNow } from "../problems/problemsField";
import { runNow } from "../run/runField";
import { runMarksNow } from "../runerrors/runErrorsField";
import { basename, isMarkdownPath, type Lang, wrapsLines } from "../paths";
import { fitIndent, readAnswer, repeats, withoutEcho } from "./answer";
import { countOf, countWords, editsFor, type Hunk, hunksOf } from "./change";
import { type About, type Before, type Known, namesUsed, requestFor, type Sent, tooMuch } from "./context";
import { holdsSecrets } from "./cover";
import { baseSay, closeSay, drawSay, keepEdits, openSay, sayHere, sayHost, sayInSight } from "./sayField";
import { type Target, targetAt } from "./target";
import { canTest, importPath, newTestPath, testOf } from "./testFile";

export interface Proposal { words: string[]; /** What it was asked with, as the person knows it. */ title: string; model: string; lines: string[]; hunks: Hunk[]; out: ReadonlySet<number>; /** What the person should know of it. */ notes: string[] }
export type Step =
  | { at: "words" }
  | { at: "consent" }
  | { at: "asking"; lines: number; slow: boolean }
  | { at: "ready" }
  /** `refused`: there was an answer, and it is not one to offer. */
  | { at: "failed"; why: string; refused?: boolean };

export interface Session {
  n: number;
  path: string;
  name: string;
  lang: Lang;
  /** Where the panel is drawn. */
  host: HTMLElement;
  /** `add`: after the last line of the file, for a test. */
  kind: "change" | "write" | "add";
  part?: string;
  step: Step;
  /** What is typed in the field, and what was asked last (kept to be asked again). */
  words: string;
  asked: string;
  proposals: Proposal[];
  at: number;
  /** The lines were changed by the person since they were asked about. */
  stale: boolean;
  /** What a check or a run says is wrong there. */
  said?: string;
  subject?: { from: string; code: string };
  /** What names used in the lines are defined as, once looked up, and the lines it is true for. */
  known?: { of: string; list: Known[] };
  /** This file is never sent from. */
  shut?: string;
  /** The keyboard should go to the field. Counts up with each wish. */
  focus: number;
}

export interface FileNow { path: string; name: string; lang: Lang; draft: boolean }
export interface DeskParts {
  view(): EditorView | null;
  /** The file in front, when its text is what shows. */
  file(): FileNow | null;
  indent(path: string): Indent;
  /** What some names are defined as, from what is known of the folder already; null where that is not on. */
  known: ((names: readonly string[], text: string, at: number, path: string) => Promise<Known[]>) | null;
  complete(req: { provider: string; model: string; tools: []; textOnly: true; maxTokens: number; system: string; messages: { role: "user"; content: string }[] }, opts: { signal: AbortSignal }): AsyncIterable<Chunk>;
  files(): Promise<readonly string[]>;
  open(path: string): Promise<string>;
  /** A new unsaved file; answers its path in the Editor once it is in front. */
  draft(name: string, lang: Lang): Promise<string>;
  toast(words: string): void;
  /** It is saved by itself a moment after an edit. */
  saves(): boolean;
}

/** How often what has come of an answer is drawn. */
const DRAW_MS = 70, SLOW_MS = 9_000, KNOWN_MS = 900, ANSWER_MAX = 60_000;
/** Said for each of the ready choices, to the model as to the person. */
export const CHOICES = {
  comment: { label: "Add a comment that explains it", ask: "Add a comment that explains what this does, in the comment style of this file, and leave the code itself exactly as it is" },
  simpler: { label: "Make it simpler", ask: "Make this simpler and easier to read without changing what it does" },
  errors: { label: "Handle errors", ask: "Handle what can go wrong here, in the way the rest of the file handles errors" },
  test: { label: "Write a test for it", ask: "Write tests for this code: what it should do, and the cases at its edges" },
  fix: { label: "Fix the problem here", ask: "Fix the problem in these lines with the smallest change that corrects it" },
} as const;
export type Choice = keyof typeof CHOICES;

export type Desk = ReturnType<typeof makeDesk>;
export function makeDesk(parts: () => DeskParts) {
  const sessions = new Map<string, Session>(), asks = new Map<number, AbortController>(), sent = new Map<number, Sent>();
  let count = 0, closed = false, said = "";
  const fns = new Set<() => void>();
  const tell = () => { if (!closed) for (const fn of [...fns]) fn(); };
  const front = (): Session | null => { const f = parts().file(); return f ? sessions.get(f.path) ?? null : null; };
  /** The view, while the file of a question is the one in it. */
  const viewOf = (s: Session): EditorView | null => { const v = parts().view(); return v && parts().file()?.path === s.path && sayHost(v.state) === s.host ? v : null; };
  const patch = (s: Session, next: Partial<Session>) => { Object.assign(s, next); tell(); };
  const stop = (s: Session) => { asks.get(s.n)?.abort(); asks.delete(s.n); };
  const now = (s: Session): Proposal | null => s.proposals[s.at] ?? null;
  const still = (s: Session) => sessions.get(s.path) === s;

  const drawNow = (s: Session, hunks?: readonly Hunk[]) => {
    const v = viewOf(s);
    if (!v) return;
    const p = now(s);
    drawSay(v, hunks ? { hunks, out: new Set(), still: true } : p && s.step.at !== "asking" ? { hunks: p.hunks, out: p.out, still: false } : null);
  };
  const drop = (s: Session, focus = false) => {
    stop(s); sent.delete(s.n);
    const v = viewOf(s);
    if (still(s)) sessions.delete(s.path);
    if (v) { closeSay(v); if (focus) v.focus(); }
    tell();
  };

  const linesOf = (state: EditorState): string[] => state.doc.toJSON();
  /** What the names used in the lines meant are defined as elsewhere, looked up once for the lines as they are. */
  const knownFor = async (s: Session, state: EditorState): Promise<void> => {
    const { known } = parts(), here = sayHere(state);
    if (!known || !here || s.kind !== "change") return;
    const of = state.sliceDoc(here.from, here.to), old = of.split("\n");
    if (s.known?.of === of) return;
    const list = await Promise.race([known(namesUsed(old, old), state.doc.toString(), here.from, s.path).catch(() => []), new Promise<Known[]>((ok) => { setTimeout(() => ok([]), KNOWN_MS); })]);
    if (still(s)) s.known = { of, list };
  };
  const about = (s: Session, state: EditorState): About | null => {
    const here = sayHere(state);
    if (!here) return null;
    const known = s.known?.of === state.sliceDoc(here.from, here.to) ? s.known.list : undefined;
    const first = s.kind === "add" ? here.last + 1 : here.first, last = s.kind === "add" ? here.last : here.last;
    return { kind: s.kind === "change" ? "change" : "write", name: s.name, lang: s.lang, indent: parts().indent(s.path), text: linesOf(state), first, last, ...(known?.length ? { known } : {}), ...(s.said ? { said: s.said } : {}), ...(s.subject ? { subject: s.subject } : {}) };
  };
  const calls = (s: Session) => ({
    onKeep: () => { if (s.step.at !== "ready") return false; keep(s); return true; },
    onLeave: () => { leave(s); return true; },
    onToggle: (i: number) => toggle(s, i),
    onTouched: () => { const v = viewOf(s), here = v && sayHere(v.state); if (here && here.stale !== s.stale) patch(s, { stale: here.stale }); },
  });
  const start = (v: EditorView, f: FileNow, t: Target | { kind: "add"; first: number; last: number }, more: Partial<Session> = {}): Session => {
    const host = document.createElement("div");
    host.className = "cm-say";
    const s: Session = { n: ++count, path: f.path, name: basename(f.name), lang: f.lang, host, kind: t.kind, ...("part" in t && t.part ? { part: t.part } : {}), step: { at: "words" }, words: "", asked: "", proposals: [], at: 0, stale: false, focus: 1, ...(holdsSecrets(f.draft ? f.name : f.path) ? { shut: "This file may hold passwords or keys, so nothing from it is sent to a model." } : {}), ...more };
    const before = sessions.get(f.path);
    if (before) { stop(before); sent.delete(before.n); }
    sessions.set(f.path, s);
    openSay(v, { host, calls: calls(s), first: t.first, last: t.last, write: t.kind === "write", under: t.kind === "add" });
    return s;
  };
  const targetOf = (state: EditorState, f: FileNow): Target => {
    const { main } = state.selection, { doc } = state, a = doc.lineAt(main.from).number, b = doc.lineAt(main.to), last = b.from === main.to && b.number > a ? b.number - 1 : b.number;
    return targetAt((n) => doc.line(n).text, doc.lines, { first: a, last, empty: main.empty }, f.lang, state.tabSize);
  };
  /** What checks and runs marked in the lines meant. */
  const wrongAt = (state: EditorState, from: number, to: number): string => {
    const list = [
      ...runNow(state).list.map((p) => ({ from: p.from, to: p.to, words: p.error.message })),
      ...runMarksNow(state).map((p) => ({ from: p.from, to: p.to, words: p.words })),
      ...problemsNow(state).list.map((p) => ({ from: p.from, to: p.to, words: p.words })),
    ].filter((p) => p.from <= to && p.to >= from);
    return [...new Set(list.map((p) => `Line ${state.doc.lineAt(p.from).number}: ${p.words.trim()}`))].slice(0, 5).join("\n");
  };

  /** Open the field at the caret. One that is open in this file gets the keyboard; with nothing asked yet it moves here. */
  function open(): void {
    const v = parts().view(), f = parts().file();
    if (!v || !f) return;
    const was = sessions.get(f.path), here = was && sayHere(v.state), t = targetOf(v.state, f);
    if (was && here && (was.proposals.length || was.step.at === "asking" || was.stale || (here.first === t.first && here.last === t.last))) { sayInSight(v); patch(was, { focus: was.focus + 1 }); return; }
    const words = was?.words ?? "";
    start(v, f, t, words ? { words } : {});
    tell();
  }
  /** What a check said about the lines meant, for the choice that asks to fix it. */
  function wrong(s: Session): string { const v = viewOf(s), here = v && sayHere(v.state); return v && here && s.kind === "change" ? wrongAt(v.state, here.from, here.to) : ""; }
  function preview(s: Session, words: string): Sent | null { const v = viewOf(s), a = v && about(s, v.state); return a ? requestFor(words, a, beforeOf(s)) : sent.get(s.n) ?? null; }
  const beforeOf = (s: Session): Before | undefined => { const p = now(s); return p && !s.stale ? { words: p.words, lines: p.lines } : undefined; };
  function type(s: Session, words: string): void { patch(s, { words, ...(s.step.at === "failed" ? { step: now(s) ? { at: "ready" } : { at: "words" } } : {}) }); }
  function consent(s: Session): void { patch(s, { step: { at: "consent" } }); }
  function leaveConsent(s: Session): void { patch(s, { step: now(s) ? { at: "ready" } : { at: "words" }, focus: s.focus + 1 }); }

  /** Everything an answer goes through before it is shown, whole or still coming. */
  const shape = (raw: string, o: { done: boolean; sent: Sent; old: readonly string[]; own: string; indent: Indent; prose: boolean }): { lines: string[]; notes: string[] } | { why: string } | null => {
    const a = readAnswer(raw, { done: o.done, prose: o.prose });
    if (a.kind === "no") return { why: a.why };
    if (a.kind === "nothing") return null;
    const back = o.sent.cover.back(a.lines.join("\n")), fitted = a.lines.length ? fitIndent(back.text.split("\n"), o.own, o.indent) : [];
    const lines = withoutEcho(fitted, o.old, o.sent.above, o.sent.below, o.done), notes: string[] = [];
    if (!o.done) return { lines, notes };
    if (back.lost) notes.push("It names a value that was never taken out of here. Look for [hidden in it before you keep it.");
    const again = repeats(lines, o.old, [...o.sent.above, ...o.sent.below]);
    if (again > 2) notes.push(`${again} lines in it are above or below already. Leave them out if they are not meant to be there twice.`);
    return { lines, notes };
  };

  async function ask(s: Session, model: TextModel, text: string, o: { said?: string; title?: string } = {}): Promise<void> {
    const v = viewOf(s), words = text.trim();
    if (!v || !words || s.shut) return;
    stop(s);
    if (o.said !== undefined) s.said = o.said || undefined;
    if (s.stale) { baseSay(v); s.proposals = []; s.at = 0; s.stale = false; }
    const here = sayHere(v.state), before = beforeOf(s);
    if (!here) return;
    const old = Array.from({ length: here.last - here.first + 1 }, (_, i) => v.state.doc.line(here.first + i).text);
    const f = parts().file();
    // Something was typed at the empty line meanwhile: now it is a line to change, and what is there is not written over unseen.
    if (s.kind === "write" && f && old.some((l) => l.trim())) { await ask(start(v, f, { kind: "change", first: here.first, last: here.last }, { words: s.words }), model, words, o); return; }
    const much = s.kind === "change" ? tooMuch(old) : null;
    if (much) { patch(s, { step: { at: "failed", why: much, refused: true }, asked: words }); return; }
    const mine = new AbortController(), current = () => asks.get(s.n) === mine && still(s);
    asks.set(s.n, mine);
    patch(s, { step: { at: "asking", lines: 0, slow: false }, asked: words, focus: s.focus + 1 });
    drawNow(s, []);
    const slow = setTimeout(() => { if (current() && s.step.at === "asking") patch(s, { step: { ...s.step, slow: true } }); }, SLOW_MS);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const { state } = v;
      await knownFor(s, state);
      if (!current()) return;
      const a = about(s, state);
      if (!a) return;
      const went = requestFor(words, a, before), write = s.kind !== "change";
      sent.set(s.n, went);
      const lead = (l: string | undefined): string => /^[ \t]*/.exec(l ?? "")?.[0] ?? "";
      const own = s.kind === "add" ? "" : write ? ownAt(a) : lead(old.find((l) => l.trim()));
      const with_ = { sent: went, old: write ? [] : old, own, indent: a.indent, prose: isMarkdownPath(s.name) || wrapsLines(s.name) || s.lang === null };
      const turned = (lines: readonly string[], coming: boolean): Hunk[] => s.kind === "add" ? (lines.length ? [{ runs: [{ at: old.length, end: old.length, add: ["", ...lines] }] }] : []) : hunksOf(old, lines, { write, still: coming });
      let soFar = "";
      const show = () => {
        timer = undefined;
        if (!current() || s.stale) return;
        const got = shape(soFar, { ...with_, done: false });
        if (!got || !("lines" in got) || !got.lines.length) return;
        drawNow(s, turned(got.lines, true));
        patch(s, { step: { at: "asking", lines: got.lines.length, slow: s.step.at === "asking" && s.step.slow } });
      };
      const raw = await wholeText(parts().complete({ provider: model.provider, model: model.id, tools: [], textOnly: true, maxTokens: went.maxTokens, system: went.request.system, messages: [{ role: "user", content: went.request.content }] }, { signal: mine.signal }), { max: ANSWER_MAX, onText: (t) => { soFar = t; timer ??= setTimeout(show, DRAW_MS); } });
      clearTimeout(timer);
      if (!current()) return;
      const got = shape(raw, { ...with_, done: true });
      if (!got || "why" in got) { patch(s, { step: { at: "failed", why: got?.why ?? `${model.name} gave no code.`, refused: true }, focus: s.focus + 1 }); drawNow(s); return; }
      const hunks = turned(got.lines, false);
      if (!hunks.length) { patch(s, { step: { at: "failed", why: `${model.name} left the lines as they are, so there is nothing to change.`, refused: true }, focus: s.focus + 1 }); drawNow(s); return; }
      const p: Proposal = { words: [...(before?.words ?? []), words], title: o.title ?? words, model: model.name, lines: got.lines, hunks, out: new Set(), notes: got.notes };
      s.proposals = [...s.proposals, p].slice(-20); s.at = s.proposals.length - 1;
      patch(s, { step: { at: "ready" }, words: "", focus: s.focus + 1 });
      drawNow(s);
      if (!viewOf(s)) parts().toast(`The change to ${s.name} is ready to look at`);
    } catch (e) {
      if (!current()) return; // cancelled, or the file is gone
      patch(s, { step: { at: "failed", why: askFailed(e, model.name, "Editor") }, focus: s.focus + 1 });
      drawNow(s);
    } finally { clearTimeout(slow); clearTimeout(timer); if (asks.get(s.n) === mine) asks.delete(s.n); }
  }

  /** Escape: back one step, and away with it when there is none. */
  function leave(s: Session): void {
    if (s.step.at === "asking") { stop(s); patch(s, { step: now(s) ? { at: "ready" } : { at: "words" }, focus: s.focus + 1 }); drawNow(s); return; }
    if (s.step.at === "consent") { leaveConsent(s); return; }
    drop(s, true);
  }
  function toggle(s: Session, i: number): void {
    const p = now(s);
    if (!p || s.step.at !== "ready") return;
    const out = new Set(p.out);
    if (!out.delete(i)) out.add(i);
    p.out = out;
    tell(); drawNow(s);
  }
  function step(s: Session, dir: 1 | -1): void {
    const at = s.at + dir;
    if (s.step.at === "asking" || at < 0 || at >= s.proposals.length) return;
    patch(s, { at, step: { at: "ready" } }); drawNow(s);
  }
  function keep(s: Session): void {
    const v = viewOf(s), p = now(s), here = v && sayHere(v.state);
    if (!v || !p || !here || here.stale || s.step.at !== "ready" || p.out.size === p.hunks.length) return;
    const { doc } = v.state, old = Array.from({ length: here.last - here.first + 1 }, (_, i) => doc.line(here.first + i).text);
    const edits = editsFor(old, p.hunks, here.from, { out: p.out, write: s.kind === "write", more: here.last < doc.lines, before: here.first > 1 });
    sessions.delete(s.path); sent.delete(s.n);
    keepEdits(v, edits);
    v.focus();
    said = `Kept: ${countWords(countOf(p.hunks, p.out))}.${parts().saves() ? "" : " Not saved yet."}`;
    tell();
  }

  /** "Write a test for it": in the file that has the tests of this one, or in a new one that is not saved. */
  async function test(s: Session, model: TextModel): Promise<void> {
    const v = viewOf(s), here = v && sayHere(v.state), f = parts().file();
    if (!v || !here || !f) return;
    const code = v.state.sliceDoc(here.from, here.to), mine = s.n;
    patch(s, { step: { at: "asking", lines: 0, slow: false }, asked: CHOICES.test.ask });
    const files = await parts().files().catch(() => [] as string[]);
    if (closed || !still(s) || s.n !== mine || s.step.at !== "asking" || !viewOf(s)) return;
    const there = testOf(f.path, f.lang, files), path = there ?? newTestPath(f.path, f.lang, files);
    drop(s);
    let at: string;
    try { at = there ? await parts().open(there) : await parts().draft(path, f.lang); } catch { return; } // the Editor has said why
    // The Editor gives the text the keyboard as it shows a file; after that it is the panel's.
    await new Promise<void>((ok) => { requestAnimationFrame(() => requestAnimationFrame(() => ok())); });
    const to = parts().view(), file = parts().file();
    if (closed || !to || file?.path !== at) return;
    const { doc } = to.state;
    let last = doc.lines;
    while (last > 1 && !doc.line(last).text.trim()) last--;
    const empty = !doc.line(last).text.trim();
    const next = start(to, file, empty ? { kind: "write", first: 1, last: 1 } : { kind: "add", first: last, last }, { subject: { from: importPath(path, f.path, f.lang), code } });
    tell();
    await ask(next, model, CHOICES.test.ask, { title: CHOICES.test.label });
  }

  return {
    front, open, ask, wrong, preview, type, consent, leaveConsent, leave, toggle, step, keep, test, discard: (s: Session) => drop(s, true), now,
    all: (): Session[] => [...sessions.values()],
    canTest: (s: Session): boolean => s.kind === "change" && canTest(s.path.startsWith("draft:") ? s.name : s.path, s.lang),
    said: () => said,
    subscribe(fn: () => void): () => void { fns.add(fn); return () => { fns.delete(fn); }; },
    linesOf: (s: Session): { first: number; last: number } | null => { const v = viewOf(s); return v && sayHere(v.state); },
    /** For the list of what is sent: what goes along of other files. */
    async look(s: Session): Promise<void> { const v = viewOf(s); if (v && !s.shut) { await knownFor(s, v.state); tell(); } },
    /** Another file came in front, or one was closed: what is drawn and what is known are brought together. */
    settle(open: ReadonlySet<string>): void {
      let gone = false;
      for (const s of [...sessions.values()]) if (!open.has(s.path)) { stop(s); sent.delete(s.n); sessions.delete(s.path); gone = true; }
      const v = parts().view(), f = parts().file();
      if (v && f) {
        const s = sessions.get(f.path), host = sayHost(v.state);
        // The question of a file whose text was put in anew, or one whose tab was closed and opened again.
        if (host && host !== s?.host) closeSay(v);
        else if (s && !host) { stop(s); sessions.delete(f.path); gone = true; }
        else if (s) drawNow(s, s.step.at === "asking" ? [] : undefined);
      }
      if (gone) tell();
    },
    clear(): void { for (const s of [...sessions.values()]) drop(s); said = ""; },
    close(): void { closed = true; fns.clear(); for (const s of sessions.values()) stop(s); sessions.clear(); },
  };
}

/** How far in something written at an empty line should be, when the answer comes from the left edge. */
function ownAt(a: About): string {
  const lead = (l: string | undefined): string => /^[ \t]*/.exec(l ?? "")?.[0] ?? "", here = lead(a.text[a.first - 1]);
  if (here) return here;
  const above = a.text.slice(0, a.first - 1).filter((l) => l.trim()).at(-1), below = a.text.slice(a.last).find((l) => l.trim());
  const up = above === undefined ? "" : /[{([:]\s*$|=>\s*$/.test(above) && !/^\s*$/.test(above) ? lead(above) + indentUnitOf(a.indent) : lead(above), down = below === undefined ? "" : lead(below);
  // Before a line that closes what is above, as far in as what is above.
  if (below !== undefined && /^\s*[)\]}]/.test(below)) return up;
  return up.length < down.length ? up : down;
}
