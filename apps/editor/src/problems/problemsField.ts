// Say what is wrong in this file (Labs, `labsProblems`) and Code help (Labs, `labsCode`), the CodeMirror half: a line under each
// problem, and the sentence about the one the person went to, right under its place, with its repairs. The text keeps the focus,
// so it can be put right by typing. Nothing is in a buffer's setup while both labs are off (`problemsSlot` is empty). Part of the
// lazy editor chunk.
import { isolateHistory } from "@codemirror/commands";
import { type ChangeDesc, Compartment, type EditorState, type Extension, Prec, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, hoverTooltip, keymap, repositionTooltips, showTooltip, type Tooltip } from "@codemirror/view";
import { allFixes, arrange, type Change, counted, type Grade, type Note, type Offer, type Problem } from "./list";

export interface ProblemsCallbacks {
  /** What the person is shown now, for a screen reader; null when it is put away. */
  onShow(words: string | null): void;
  /** A repair was made: look at the text again now. */
  onFixed(): void;
  /** Next or previous, from the keyboard. */
  onStep(dir: 1 | -1): void;
  /** The repair's key was pressed where nothing is wrong. */
  onNothing(): void;
  /** The repair's key as people read it, and the one that goes to the sentence's buttons. */
  key: string; buttonsKey: string;
  /** Code help: the program's own repairs for one of its problems, and handing it to the Agent. */
  offers?(view: EditorView, p: Problem): Promise<Offer[]>;
  onAsk?(view: EditorView, p: Problem, kind: "explain" | "fix"): void;
  /** Go to a place in another file that belongs to a problem. */
  onGo?(note: Note): void;
}
interface Shown { list: readonly Problem[]; /** The edits since `list` was given: its places are worked out only when they are asked for, so a long list costs a key nothing. */ moved: ChangeDesc | null; marks: DecorationSet; /** The one whose sentence is open. */ open: Problem | null }

export const problemsSlot = new Compartment();
const found = StateEffect.define<readonly Problem[]>();
/** The sentence that is open, or null: also how ../run knows to put its own card away, so there is one card at a place. */
export const problemOpened = StateEffect.define<Problem | null>();
const opened = problemOpened;

const mark = (kind: string) => Decoration.mark({ class: `cm-problem${kind}` });
const LINE: Record<Grade, Decoration> = { error: mark(""), warning: mark(" cm-problem-warning"), hint: mark(" cm-problem-hint") };
const UNUSED = Decoration.mark({ class: "cm-unused" }), UNUSED_ERROR = Decoration.mark({ class: "cm-unused cm-problem" });
const markOf = (p: Problem): Decoration => (p.unused ? (p.grade === "hint" || p.grade === "warning" ? UNUSED : UNUSED_ERROR) : LINE[p.grade ?? "error"]);
const marksOf = (list: readonly Problem[], length: number): DecorationSet => Decoration.set(list.flatMap((p) => (p.from < p.to && p.to <= length ? [markOf(p).range(p.from, p.to)] : [])), true);
/** Where the caret goes for a problem: where the missing sign belongs, or where the wrong part starts. */
const placeOf = (p: Problem): number => { const [c, more] = p.fix?.changes ?? []; return c && !more && c.from === c.to ? c.from : p.from; };
const inside = (p: Problem, at: number): boolean => at >= p.from && at <= p.to;

const placed = new WeakMap<Shown, readonly Problem[]>();
/** The problems where they are now. A repair worked out for the old text is not among them. */
function listNow(s: Shown): readonly Problem[] {
  const { moved } = s;
  if (!moved) return s.list;
  let list = placed.get(s);
  if (!list) {
    list = s.list.flatMap(({ fix: _, ...p }) => { const from = moved.mapPos(p.from, 1), to = moved.mapPos(p.to, -1); return from <= to ? [{ ...p, from, to, ...(p.notes ? { notes: p.notes.map((n) => (n.from === undefined ? n : { ...n, from: moved.mapPos(n.from, 1) })) } : {}) }] : []; });
    placed.set(s, list);
  }
  return list;
}

/** The repair as one Undo step of its own. */
function mend(view: EditorView, changes: readonly Change[], cb: ProblemsCallbacks): void {
  view.dispatch({ changes: [...changes], annotations: isolateHistory.of("full"), userEvent: "input.fix", scrollIntoView: true, effects: opened.of(null) });
  cb.onFixed();
  view.focus();
}

const asked = new WeakMap<Problem, { doc: unknown; answer: Promise<Offer[]> }>();
/** The program's repairs for a problem, asked for once while the text stays as it is. */
function offersFor(view: EditorView, p: Problem, cb: ProblemsCallbacks): Promise<Offer[]> {
  const had = asked.get(p), { doc } = view.state;
  if (had?.doc === doc) return had.answer;
  const answer = cb.offers && p.program ? cb.offers(view, p).catch(() => []) : Promise.resolve([]);
  asked.set(p, { doc, answer });
  return answer;
}

const add = <K extends keyof HTMLElementTagNameMap>(to: HTMLElement, tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
  const el = to.appendChild(document.createElement(tag));
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
};
const GRADE: Record<Grade, string> = { error: "", warning: "Warning", hint: "Hint" };
/** So many places that belong to a problem are in sight; the rest open with a press. */
const NOTES_AT_REST = 3;

/** Our sentence has names in backticks. */
const sentence = (to: HTMLElement, words: string) => { words.split("`").forEach((part, i) => { if (part) if (i % 2) add(to, "code", "", part); else to.append(part); }); };
const pressable = (b: HTMLButtonElement, run: () => void) => {
  b.type = "button";
  b.addEventListener("mousedown", (e) => e.preventDefault()); // the caret and the sentence stay until the press is done
  b.addEventListener("click", run);
};

function card(p: Problem, list: readonly Problem[], cb: ProblemsCallbacks, view: EditorView, keys: boolean): HTMLElement {
  const el = document.createElement("div");
  el.className = "ed-problem";
  if (p.program) {
    const said = [p, ...(p.also ?? [])], exact = said.flatMap((x) => (x.exact ? [x.exact] : []));
    said.forEach((x, i) => {
      const words = add(el, "p", x.exact ? "" : "ed-problem-exact raw");
      if (!i && GRADE[p.grade ?? "error"]) add(words, "span", "ed-problem-grade", GRADE[p.grade ?? "error"]);
      // With no sentence of ours, the message stands alone, as the program wrote it.
      if (x.exact) sentence(words, x.words); else words.append(x.words);
    });
    if (exact.length) add(el, "div", "ed-problem-exact", exact.join("\n")).title = p.name ?? "";
    if (p.notes?.length) el.appendChild(places(p.notes, cb, view));
  } else add(el, "p", "", p.words);

  const row = (cls: string) => { const acts = document.createElement("div"); acts.className = `ed-problem-acts${cls}`; return acts; };
  const fixes = row("");
  const press = (to: HTMLElement, label: string, run: () => void, o: { key?: string; kind?: "primary" | "ghost" } = {}) => {
    const b = add(to, "button", `btn sm${o.kind ? ` ${o.kind}` : ""}`, label);
    if (o.key) add(b, "span", "kbd", o.key);
    pressable(b, run);
    return b;
  };
  if (p.fix) { const { changes, label } = p.fix; press(fixes, label, () => mend(view, changes, cb), keys ? { key: cb.key } : {}); }
  const sure = list.filter((x) => x.fix);
  if (p.fix && sure.length > 1) press(fixes, `Repair all ${sure.length}`, () => mend(view, allFixes(sure), cb));
  if (fixes.childElementCount) el.appendChild(fixes);
  if (p.program && cb.onAsk) {
    const ask = (kind: "explain" | "fix") => () => { view.dispatch({ effects: opened.of(null) }); cb.onAsk?.(view, p, kind); };
    const agent = el.appendChild(row(" ask"));
    press(agent, "Explain", ask("explain"), { kind: "ghost" });
    press(agent, "Fix with Agent", ask("fix"), { kind: "ghost" });
    const { doc } = view.state;
    void offersFor(view, p, cb).then((offers) => {
      if (!offers.length || view.state.doc !== doc) return;
      const { first, second, rest } = arrange(offers);
      const offer = (o: Offer, main = false) => press(fixes, o.label, () => mend(view, o.changes, cb), main ? { kind: "primary", ...(keys ? { key: cb.key } : {}) } : {});
      if (first) offer(first, true);
      if (second) offer(second);
      if (rest.length) {
        const more = press(fixes, "More fixes", () => { const next = rest.map((o) => offer(o))[0]; more.remove(); next?.focus(); repositionTooltips(view); }, { kind: "ghost" });
        more.setAttribute("aria-expanded", "false");
      }
      el.insertBefore(fixes, agent);
      repositionTooltips(view);
    });
  }
  el.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault(); e.stopPropagation();
    view.dispatch({ effects: opened.of(null) });
    view.focus();
  });
  return el;
}
/** The places that belong to a problem, each a press to go there. */
function places(notes: readonly Note[], cb: ProblemsCallbacks, view: EditorView): HTMLElement {
  const box = document.createElement("div");
  box.className = "ed-problem-notes";
  const one = (n: Note) => {
    const { from } = n, away = from === undefined, where = away ? `${n.file ?? ""}:${n.line}` : `Line ${view.state.doc.lineAt(Math.min(from, view.state.doc.length)).number}`;
    const going = !away || (n.path && cb.onGo), row = add(box, going ? "button" : "p", "ed-problem-note");
    add(row, "span", "num", where);
    sentence(add(row, "span", ""), n.words);
    if (row instanceof HTMLButtonElement) pressable(row, () => {
      if (from === undefined) { cb.onGo?.(n); return; }
      const at = Math.min(from, view.state.doc.length);
      view.dispatch({ selection: { anchor: at }, effects: [opened.of(null), EditorView.scrollIntoView(at, { y: "center" })] });
      view.focus();
    });
    return row;
  };
  const rest = notes.length > NOTES_AT_REST + 1 ? notes.slice(NOTES_AT_REST) : [];
  for (const n of rest.length ? notes.slice(0, NOTES_AT_REST) : notes) one(n);
  if (rest.length) {
    const more = add(box, "button", "ed-problem-note more", `${rest.length} more places`);
    pressable(more, () => { more.remove(); rest.map(one)[0]?.focus(); repositionTooltips(view); });
  }
  return box;
}
/** A long message shows its first lines, cut between two of them, and the rest with a press. */
function fold(card: HTMLElement, view: EditorView): void {
  for (const el of card.querySelectorAll<HTMLElement>(".ed-problem-exact")) {
    if (el.scrollHeight <= el.clientHeight + 1) continue;
    const all = document.createElement("button");
    all.className = "ed-problem-all";
    all.textContent = "Show all";
    pressable(all, () => { const focused = document.activeElement === all; el.classList.add("whole"); el.tabIndex = 0; all.remove(); if (focused) el.focus(); repositionTooltips(view); });
    el.after(all);
  }
}
/** The open sentence's card, kept while it is the same problem: a program says its list again and again, and the card must not blink or lose the focus. */
const cards = new WeakMap<Problem, Tooltip>();
const openTip = (p: Problem, list: readonly Problem[]): Tooltip => {
  let t = cards.get(p);
  if (!t) { t = tip(p, list, true); cards.set(p, t); }
  return t;
};
/** What each view's Editor does with a press; given with every list, since the field below is one for all of them. */
const calls = new WeakMap<EditorView, ProblemsCallbacks>();
const tip = (p: Problem, list: readonly Problem[], keys: boolean): Tooltip => ({
  pos: keys ? placeOf(p) : p.from, ...(keys ? {} : { end: p.to }), above: false, strictSide: false, arrow: false, create: (view) => { const cb = calls.get(view), dom = cb ? card(p, list, cb, view, keys) : document.createElement("div"); return { dom, mount: () => fold(dom, view) }; },
});
const spoken = (p: Problem, cb: ProblemsCallbacks): string => (p.program
  ? `${p.grade === "warning" ? "Warning. " : ""}${p.exact ? p.words.replaceAll("`", "") : p.words} ${cb.buttonsKey} goes to what you can do.` : p.words);

export const problemsField = StateField.define<Shown>({
  create: () => ({ list: [], moved: null, marks: Decoration.none, open: null }),
  update(value, tr) {
    let { list, moved, marks, open } = value;
    if (tr.docChanged) {
      // Until the text is looked at again the lines move along with it.
      if (list.length) { marks = marks.map(tr.changes); moved = moved ? moved.composeDesc(tr.changes.desc) : tr.changes.desc; }
      open = null;
    }
    for (const e of tr.effects) {
      if (e.is(found)) {
        const was = open, same = was ? e.value.find((p) => p.words === was.words && p.from === was.from) : undefined;
        // Said again word for word: the open sentence stays as it is, with the focus that may be on its buttons.
        const kept = was && same?.program && JSON.stringify(same) === JSON.stringify(was) ? was : same;
        list = kept === same ? e.value : e.value.map((p) => (p === same && kept ? kept : p)); moved = null; marks = marksOf(list, tr.state.doc.length);
        open = kept ?? null;
      }
      if (e.is(opened)) open = e.value;
    }
    if (open && !inside(open, tr.state.selection.main.head)) open = null;
    return list === value.list && marks === value.marks && moved === value.moved && open === value.open ? value : { list, moved, marks, open };
  },
  provide: (f) => [
    EditorView.decorations.from(f, (v) => v.marks),
    showTooltip.compute([f], (state) => { const v = state.field(f); return v.open ? openTip(v.open, listNow(v)) : null; }),
  ],
});
const shown = (state: EditorState): Shown | undefined => state.field(problemsField, false);

/** Goes from the text to the buttons of the open sentence (../run opens its own the same way). */
export const toButtons = (view: EditorView): boolean => {
  const b = view.dom.querySelector<HTMLElement>(".cm-tooltip:not(.cm-tooltip-hover) .ed-problem-acts button, .cm-tooltip.ed-problem:not(.cm-tooltip-hover) button");
  b?.focus();
  return !!b;
};
const ORDER: Record<Grade, number> = { error: 0, warning: 1, hint: 2 };
/** The most serious, and of two as serious the smaller one. */
const worst = (list: readonly Problem[]): Problem | undefined => [...list].sort((a, b) => ORDER[a.grade ?? "error"] - ORDER[b.grade ?? "error"] || a.to - a.from - (b.to - b.from))[0];
/** The first sure repair of the open sentence; with none, its buttons; with no sentence open, the one at the caret. */
function repair(view: EditorView, cb: ProblemsCallbacks): boolean {
  const s = shown(view.state), p = s?.open;
  if (!s) return false;
  if (!p) {
    const head = view.state.selection.main.head, here = worst(listNow(s).filter((x) => inside(x, head)));
    if (here) view.dispatch({ effects: opened.of(here) }); else cb.onNothing();
    return true; // left to the window, this key opens the emoji picker on Linux
  }
  if (p.fix) { mend(view, p.fix.changes, cb); return true; }
  if (!p.program) return true;
  void offersFor(view, p, cb).then((offers) => {
    if (shown(view.state)?.open !== p) return;
    const { first } = arrange(offers);
    if (first) mend(view, first.changes, cb); else toButtons(view);
  });
  return true;
}

const extension = (cb: ProblemsCallbacks): Extension => {
  return [
    problemsField,
    hoverTooltip((view, pos) => {
      const s = shown(view.state);
      if (!s) return null;
      const list = listNow(s), at = list.filter((x) => pos >= x.from && pos <= x.to);
      const p = worst(at);
      return p && p !== s.open ? tip(p, list, false) : null;
    }, { hideOnChange: true }),
    Prec.high(keymap.of([
      { key: "Escape", run: (v) => { if (!shown(v.state)?.open) return false; v.dispatch({ effects: opened.of(null) }); return true; } },
      { key: "Mod-.", run: (v) => repair(v, cb) },
      { key: "Alt-Enter", run: (v) => !!shown(v.state)?.open && toButtons(v) },
      { key: "F8", run: () => { cb.onStep(1); return true; }, shift: () => { cb.onStep(-1); return true; } },
    ])),
    EditorView.updateListener.of((u) => { const now = shown(u.state)?.open ?? null; if (now !== (shown(u.startState)?.open ?? null)) cb.onShow(now ? spoken(now, cb) : null); }),
  ];
};

/** Mark `list` in the text, or (null) take all of this out of the buffer. */
export function showProblems(view: EditorView, list: readonly Problem[] | null, cb: ProblemsCallbacks): void {
  calls.set(view, cb);
  const now = shown(view.state);
  if (!list) { if (now) view.dispatch({ effects: problemsSlot.reconfigure([]) }); return; }
  if (!now) view.dispatch({ effects: problemsSlot.reconfigure(extension(cb)) });
  if (now?.list.length || list.length) view.dispatch({ effects: found.of(list) });
}
/** What is marked in the text now, each where it is now. */
export const problemsShown = (view: EditorView): readonly Problem[] => { const s = shown(view.state); return s ? listNow(s) : []; };

/** Go to the next problem from the caret (or the one before), around the end, and say what it is. */
export function goToProblem(view: EditorView, dir: 1 | -1): void {
  const s = shown(view.state);
  if (!s) return;
  const list = counted(listNow(s)), { open } = s;
  if (!list.length) return;
  const head = view.state.selection.main.head, at = open ? list.indexOf(open) : -1;
  const next = at >= 0 ? list[(at + dir + list.length) % list.length]
    : dir > 0 ? list.find((p) => p.to >= head) ?? list[0] : [...list].reverse().find((p) => p.from <= head) ?? list[list.length - 1];
  if (next) openProblem(view, next);
}

/** The ones F8 stops at in a buffer, each where it is now, and the one whose sentence is open (Run and fix steps through both, ../run). */
export const problemsNow = (state: EditorState): { list: readonly Problem[]; open: Problem | null } => { const s = shown(state); return { list: s ? counted(listNow(s)) : [], open: s?.open ?? null }; };

/** Put an open sentence away. */
export function closeProblem(view: EditorView): void {
  if (shown(view.state)?.open) view.dispatch({ effects: opened.of(null) });
}

/** Go to one of them and say what it is. */
export function openProblem(view: EditorView, p: Problem): void {
  view.dispatch({ selection: { anchor: placeOf(p) }, effects: [opened.of(p), EditorView.scrollIntoView(placeOf(p), { y: "center" })] });
  view.focus();
}
