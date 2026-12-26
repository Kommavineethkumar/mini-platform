// Code help (Labs, `labsCode`), the CodeMirror half: what a name is (rest on it, or F1), suggestions while typing, and the
// parameters of the call being written. It sits in `codeSlot` of the buffers a language program watches, and asks everything
// through `CodeText`, so it knows no protocol and no file.
import { autocompletion, type Completion as Option, type CompletionContext, type CompletionResult, type CompletionSource, insertCompletionText, pickedCompletion, snippet } from "@codemirror/autocomplete";
import { type EditorState, type Extension, Prec, StateEffect, StateField, type Text, type TransactionSpec } from "@codemirror/state";
import { EditorView, hoverTooltip, keymap, type Rect, showTooltip, type Tooltip } from "@codemirror/view";
import { namesCarded, namesCardUp, showNamesCard } from "../names/namesField";
import type { Change } from "../problems/list";
import { problemsShown } from "../problems/problemsField";
import { codeInto, docsBox } from "./docs";
import { snippetFrom } from "./snippet";
import { callAt, carry } from "./text";
import { saysNothing, shortType } from "./tidy";
import type { Completion, Hover, Signature } from "./types";

/** Suggestions with their places as offsets in the text they were asked for. */
export interface Suggestion { item: Completion; from: number }
/** `also`: edits elsewhere (an import), as places in `before`. */
export interface More { detail?: string; docs?: Hover["parts"]; also: Change[]; before: Text }
export interface CodeText {
  /** False while the program is not ready: the Editor's own word list is used then. */
  suggests(): boolean;
  /** The signs that set off suggestions, and a call's parameters. */
  signs(): { complete: readonly string[]; signature: readonly string[] };
  hover(view: EditorView, at: number, signal?: AbortSignal): Promise<{ hover: Hover; from: number; to: number } | null>;
  complete(view: EditorView | undefined, state: EditorState, at: number, trigger: string | undefined, signal: AbortSignal): Promise<{ items: Suggestion[]; incomplete: boolean } | null>;
  more(item: Completion): Promise<More>;
  /** The file in front. */
  file(): string | null;
  signature(view: EditorView, at: number, signal: AbortSignal): Promise<Signature | null>;
  onLink(href: string): void;
  /** For a screen reader: the text's own cards are not read out. */
  say(words: string): void;
}

/** What is shown when asked for from the keyboard. */
interface Asked { hover: { hover: Hover; from: number } | null; signature: { is: Signature; at: number } | null }
const setHover = StateEffect.define<Asked["hover"]>(), setSignature = StateEffect.define<Asked["signature"]>();
const WORD = /[\p{L}\p{N}_$]/u;
/** So few letters say little: names that are there in every file are left out then, unless they begin with them. */
const FEW = 3;
/** With no answer after this long, the Editor's own suggestions are shown instead. */
const SLOW_MS = 1200;
const SOURCES = 5;

const spokenHover = (h: Hover): string => h.parts.map((p) => p.text).join(". ").replace(/[`*_#]+/g, "").replace(/\s+/g, " ").slice(0, 400);

const GAP = 4, BESIDE = 220;
/** The panel about the chosen suggestion: beside the list when there is room for it, else under it (over it, when the list is above the line being written), never on top of it. */
export function infoPlace(view: EditorView, list: Rect, option: Rect, info: Rect, space: Rect): { style: string; class: string } {
  const wide = info.right - info.left, high = info.bottom - info.top, right = space.right - list.right - GAP, left = list.left - space.left - GAP;
  const side = right >= Math.min(wide, BESIDE) ? "right" : left >= Math.min(wide, BESIDE) ? "left" : null;
  if (side) {
    const top = Math.max(space.top, Math.min(option.top, space.bottom - high)) - list.top;
    return { style: `top: ${top}px; margin: 0 ${GAP}px; max-width: ${Math.min(400, side === "right" ? right : left)}px`, class: `cm-completionInfo-${side}` };
  }
  const caret = view.coordsAtPos(view.state.selection.main.head), over = !!caret && list.bottom <= caret.top + 1;
  const room = Math.max(60, (over ? list.top - space.top : space.bottom - list.bottom) - GAP);
  return { style: `${over ? "bottom" : "top"}: calc(100% + ${GAP}px); left: 0; right: 0; width: auto; max-width: none; max-height: ${Math.min(240, room)}px`, class: "ed-code-info-under" };
}

/** The repair's key in a file of a language Code help knows, while no program watches it: left to the window it opens the emoji picker on Linux. */
export const restingKeys = (nothing: () => void): Extension => keymap.of([{ key: "Mod-.", run: () => { nothing(); return true; } }]);

export function codeExtension(ask: CodeText): Extension {
  // ---------------------------------------------------------------- what a name is

  const hoverTip = (hover: Hover, from: number, to: number | undefined, keys: boolean): Tooltip => ({
    pos: from, ...(to === undefined ? {} : { end: to }), above: true, arrow: false,
    create: (view) => {
      const { dom, destroy } = docsBox(hover.parts, "ed-code-hover", ask.onLink);
      if (keys) {
        dom.tabIndex = 0; dom.setAttribute("role", "group"); dom.setAttribute("aria-label", "What this is");
        dom.addEventListener("keydown", (e) => {
          if (e.key !== "Escape") return;
          e.preventDefault(); e.stopPropagation();
          view.dispatch({ effects: setHover.of(null) });
          view.focus();
        });
      }
      return { dom, destroy };
    },
  });
  const overName = (state: EditorState, at: number): boolean => WORD.test(state.sliceDoc(at, at + 1)) || WORD.test(state.sliceDoc(Math.max(0, at - 1), at));
  const resting = hoverTooltip(async (view, at) => {
    if (!overName(view.state, at) || namesCardUp(view)) return null; // one card at a name: the one that was asked for stays
    const { doc } = view.state, got = await ask.hover(view, at);
    // The problem's own card is above this one: "any" under it would say nothing.
    if (got && saysNothing(got.hover) && problemsShown(view).some((p) => p.program && at >= p.from && at <= p.to)) return null;
    return got && view.state.doc === doc && !namesCardUp(view) ? hoverTip(got.hover, got.from, got.to, false) : null;
  }, { hideOnChange: true, hoverTime: 350 });

  const asked = StateField.define<Asked>({
    create: () => ({ hover: null, signature: null }),
    update(value, tr) {
      let { hover, signature } = value;
      if (tr.docChanged || tr.selection) hover = null;
      if (tr.docChanged && signature) signature = { ...signature, at: tr.changes.mapPos(signature.at) };
      for (const e of tr.effects) { if (e.is(setHover)) hover = e.value; if (e.is(setSignature)) signature = e.value; if (e.is(namesCarded) && e.value) hover = null; }
      return hover === value.hover && signature === value.signature ? value : { hover, signature };
    },
    provide: (f) => [
      showTooltip.compute([f], (s) => { const { hover } = s.field(f); return hover ? hoverTip(hover.hover, hover.from, undefined, true) : null; }),
      showTooltip.compute([f], (s) => { const { signature } = s.field(f); return signature ? signatureTip(signature.is, signature.at) : null; }),
    ],
  });
  const showHover = (view: EditorView): boolean => {
    const open = view.dom.querySelector<HTMLElement>(".ed-code-hover[tabindex]");
    if (open) { open.focus(); return true; } // a second press goes into it, to scroll and to follow its links
    const { doc, selection: { main: { head } } } = view.state;
    void ask.hover(view, head).then((got) => {
      if (view.state.doc !== doc || view.state.selection.main.head !== head) return;
      if (!got) { ask.say("Nothing is known about this place."); return; }
      showNamesCard(view, null);
      view.dispatch({ effects: setHover.of({ hover: got.hover, from: head }) });
      ask.say(spokenHover(got.hover));
    });
    return true;
  };

  // ---------------------------------------------------------------- suggestions

  /** Which suggestion a row is, and the end of its row, where its type goes once it is known. */
  const itemOf = new WeakMap<Option, Completion>(), rows = new WeakMap<Completion, HTMLElement>();
  const typeInRow = (option: Option): Node | null => {
    const item = itemOf.get(option);
    if (!item || option.detail) return null;
    const el = document.createElement("span"), detail = more.get(item)?.now?.detail;
    el.className = "cm-completionDetail ed-code-late";
    if (detail) el.textContent = shortType(detail, item.label) ?? "";
    rows.set(item, el);
    return el;
  };
  const more = new WeakMap<Completion, { answer: Promise<More>; now?: More }>();
  const moreOf = (item: Completion) => {
    let m = more.get(item);
    if (!m) {
      const mine: { answer: Promise<More>; now?: More } = { answer: ask.more(item) };
      void mine.answer.then((got) => { mine.now = got; const row = rows.get(item); if (row && got.detail) row.textContent = shortType(got.detail, item.label) ?? ""; }, () => { /* the suggestion itself is enough */ });
      more.set(item, mine);
      m = mine;
    }
    return m;
  };
  /** The edits elsewhere, as places in the text as it is now: all of them or none. */
  const alsoIn = (view: EditorView, got: More | undefined): Change[] => {
    if (!got?.also.length) return [];
    const left = carry(got.also, got.before.toString(), view.state.doc.toString());
    return left.length === got.also.length ? left : [];
  };
  const take = (item: Completion, start: number) => (view: EditorView, option: Option, _from: number, to: number) => {
    const m = moreOf(item), known = m.now, file = ask.file();
    if (item.snippet) { // CodeMirror puts it in itself, with its places to fill
      const changes = alsoIn(view, known);
      snippet(snippetFrom(item.insert))(view, option, start, to);
      if (changes.length) view.dispatch({ changes: alsoIn(view, known) });
    } else {
      // Together with its import, as one Undo step, when that is known already.
      const own: TransactionSpec = { ...insertCompletionText(view.state, item.insert, start, to), annotations: pickedCompletion.of(option) };
      view.dispatch(own, { changes: alsoIn(view, known) });
    }
    if (!known) void m.answer.then((got) => {
      const changes = ask.file() === file ? alsoIn(view, got) : [];
      if (changes.length) view.dispatch({ changes });
    }, () => { /* the suggestion itself is in */ });
  };
  const optionOf = ({ item, from }: Suggestion): Option => {
    const option: Option = {
    label: item.filter ?? item.label, displayLabel: item.label, type: `${item.kind}${item.deprecated ? " deprecated" : ""}`, ...(item.detail ? { detail: item.detail } : {}),
    boost: item.far ? -60 : Math.max(-40, (item.preselect ? 40 : 20) - item.rank), apply: take(item, from),
    info: async () => {
      const got = await moreOf(item).answer.catch(() => null), parts: Hover["parts"] = [...(got?.detail ? [{ kind: "code" as const, lang: "", text: got.detail }] : []), ...(got?.docs ?? [])];
      return parts.length ? docsBox(parts, "ed-code-info", ask.onLink) : null;
    },
    };
    itemOf.set(option, item);
    return option;
  };
  const byState = new WeakMap<EditorState, Promise<CompletionResult | null | "own">>();
  /** The program's list for this moment; "own" when the Editor's is to be used. */
  const listFor = (c: CompletionContext): Promise<CompletionResult | null | "own"> => {
    let got = byState.get(c.state);
    if (!got) { got = askFor(c); byState.set(c.state, got); }
    return got;
  };
  const askFor = async (c: CompletionContext): Promise<CompletionResult | null | "own"> => {
    if (!ask.suggests()) return "own";
    const before = c.state.sliceDoc(Math.max(0, c.pos - 1), c.pos), word = c.matchBefore(/[\p{L}\p{N}_$]*/u);
    const sign = ask.signs().complete.includes(before) && before !== "(" ? before : undefined; // after "(" the parameters are shown
    if (!c.explicit && !sign && (!word?.text || /^\d/.test(word.text))) return null;
    const stop = new AbortController();
    c.addEventListener("abort", () => stop.abort());
    let timer: ReturnType<typeof setTimeout> | undefined;
    const answer = await Promise.race([ask.complete(c.view, c.state, c.pos, sign, stop.signal), new Promise<"slow">((r) => { timer = setTimeout(() => r("slow"), SLOW_MS); })]).catch(() => null);
    clearTimeout(timer);
    if (answer === "slow") { stop.abort(); return "own"; }
    if (!answer?.items.length) return null;
    // Nearly always one start for all; one that begins elsewhere is matched from the common start and put in from its own.
    const starts = new Map<number, number>();
    for (const { from } of answer.items) starts.set(from, (starts.get(from) ?? 0) + 1);
    const from = [...starts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? c.pos;
    const typed = word?.text.toLowerCase() ?? "", few = typed !== "" && typed.length <= FEW;
    const items = few ? answer.items.filter(({ item }) => !item.far || (!item.deprecated && (item.filter ?? item.label).toLowerCase().startsWith(typed))) : answer.items;
    if (!items.length) return null;
    // Asked again once there are more letters, for what was left out.
    const all = items.length === answer.items.length, valid = /^[^\p{L}\p{N}_$\s]?[\p{L}\p{N}_$]*$/u;
    return { from, options: items.map(optionOf), ...(answer.incomplete ? {} : { validFor: all ? valid : (text: string) => valid.test(text) && text.length <= FEW && text.toLowerCase().startsWith(typed) }) };
  };
  const theirs: CompletionSource = async (c) => { const got = await listFor(c); return got === "own" ? null : got; };
  /** The Editor's own suggestions, the nth of them, as they are without Code help. */
  const own = (n: number): CompletionSource => async (c) => {
    const source = c.state.languageDataAt<CompletionSource | readonly (string | Option)[]>("autocomplete", c.pos)[n];
    return typeof source === "function" && (await listFor(c)) === "own" ? source(c) : null;
  };

  // ---------------------------------------------------------------- the parameters of a call

  const signatureTip = (is: Signature, at: number): Tooltip => ({
    pos: at, above: true, arrow: false,
    create: () => {
      const { dom, destroy } = docsBox(is.docs ?? [], "ed-code-signature", ask.onLink), line = document.createElement("div");
      line.className = "ed-code-call";
      const { active, label } = is;
      if (active) {
        line.append(label.slice(0, active.from));
        const now = line.appendChild(document.createElement("b"));
        now.textContent = label.slice(active.from, active.to);
        line.append(label.slice(active.to));
      } else codeInto(line, label, "");
      if (is.of > 1) { const n = line.appendChild(document.createElement("span")); n.className = "ed-code-of num"; n.textContent = `${is.at} of ${is.of}`; }
      dom.prepend(line);
      return { dom, destroy };
    },
  });
  let timer: ReturnType<typeof setTimeout> | undefined, stop: AbortController | undefined;
  const askSignature = (view: EditorView, wait: number, aloud = false) => {
    clearTimeout(timer);
    stop?.abort();
    timer = setTimeout(() => {
      const mine = new AbortController(), { doc } = view.state, at = view.state.selection.main.head;
      stop = mine;
      void ask.signature(view, at, mine.signal).then((is) => {
        if (mine.signal.aborted || view.state.doc !== doc || view.state.selection.main.head !== at) return;
        if (is || view.state.field(asked, false)?.signature) view.dispatch({ effects: setSignature.of(is ? { is, at: callAt(doc.sliceString(0, at), at) ?? at } : null) });
        if (is && aloud) ask.say(is.label);
      });
    }, wait);
  };
  const hideSignature = (view: EditorView): boolean => {
    clearTimeout(timer);
    stop?.abort();
    if (!view.state.field(asked, false)?.signature) return false;
    view.dispatch({ effects: setSignature.of(null) });
    return true;
  };

  return [
    autocompletion({ override: [theirs, ...Array.from({ length: SOURCES }, (_, i) => own(i))], addToOptions: [{ render: typeInRow, position: 80 }], positionInfo: infoPlace }),
    resting, asked,
    EditorView.updateListener.of((u) => {
      const open = u.state.field(asked, false)?.signature;
      if (u.docChanged && u.transactions.some((t) => t.isUserEvent("input"))) {
        const head = u.state.selection.main.head, sign = u.state.sliceDoc(Math.max(0, head - 1), head);
        // closeBrackets puts "()" in at once, with the caret between them.
        if (open || ((sign === "(" || sign === "," || sign === "<") && ask.signs().signature.includes(sign))) askSignature(u.view, 60);
      } else if (open && (u.docChanged || u.selectionSet)) askSignature(u.view, 120);
      if (open && u.focusChanged && !u.view.hasFocus) setTimeout(() => { if (!u.view.dom.contains(document.activeElement)) hideSignature(u.view); }, 0);
    }),
    Prec.high(keymap.of([
      { key: "F1", run: showHover, preventDefault: true },
      { key: "Mod-Shift-Space", run: (v) => { askSignature(v, 0, true); return true; }, preventDefault: true },
      { key: "Escape", run: (v) => { if (v.state.field(asked, false)?.hover) { v.dispatch({ effects: setHover.of(null) }); return true; } return false; } },
    ])),
    // After the suggestions' own Escape: the list goes first, then the parameters.
    keymap.of([{ key: "Escape", run: hideSignature }]),
  ];
}
