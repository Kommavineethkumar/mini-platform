// Edit together (Labs, `labsTogether`), the CodeMirror half: a buffer's copy of the shared text, kept with the buffer (so it goes along
// when another tab comes to the front), and the carets and selections of the others. Loaded with desk.ts; a buffer gets it when it
// starts being shared or is joined, and loses it when that is over.
import { Annotation, type ChangeSet, Compartment, EditorState, type Extension, Prec, StateEffect, StateField, Transaction, type TransactionSpec } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { peerHue, peerShape } from "@mini/kit";
import { type Copy, lean, typed } from "./copy";

/** Where a teammate is in the text on screen. `c` is the id they write with. */
export interface Peer { session: string; c: string; name: string; hue: number; anchor: number; head: number; /** They typed or moved just now: their name shows. */ fresh: boolean }
export interface Hooks {
  /** This person changed the text. Heard in the middle of the view's update. */
  onTyped(): void;
  /** They typed, or put the caret elsewhere. */
  onMoved(): void;
  onComposed(): void;
  /** A paste or typing that would make the text too long was left out. */
  onTooLong(): void;
}
/** While a text is shared it does not grow past this by typing or a paste (units). */
export const LIVE_MAX = 400_000;

const slot = new Compartment(), typing = new Compartment();
const setCopy = StateEffect.define<Copy>(), setPeers = StateEffect.define<readonly Peer[]>();
/** The writer of the step a change comes from. */
const stepBy = Annotation.define<string>();

const copyField = StateField.define<Copy | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setCopy)) return e.value;
    return value && tr.docChanged ? typed(value, lean(tr.changes, tr.startState.doc, tr.newDoc)) : value;
  },
});

class Caret extends WidgetType {
  constructor(readonly name: string, readonly hue: number, readonly fresh: boolean, readonly below: boolean, readonly far: boolean) { super(); }
  override eq(o: Caret): boolean { return o.name === this.name && o.hue === this.hue && o.fresh === this.fresh && o.below === this.below && o.far === this.far; }
  override toDOM(): HTMLElement {
    const el = document.createElement("span"), tag = document.createElement("span");
    el.className = "cm-peer";
    // The bar above the text names who is where; read out in the middle of a line they would only be in the way.
    el.setAttribute("aria-hidden", "true");
    tag.className = "peer-tag cm-peer-tag";
    tag.textContent = `${peerShape(this.hue)} ${this.name}`;
    el.append(tag);
    this.updateDOM(el);
    return el;
  }
  override updateDOM(el: HTMLElement): boolean {
    const tag = el.firstElementChild, words = `${peerShape(this.hue)} ${this.name}`;
    if (!tag) return false;
    if (tag.textContent !== words) tag.textContent = words;
    el.dataset.peerHue = String(peerHue(this.hue));
    el.toggleAttribute("data-fresh", this.fresh);
    el.toggleAttribute("data-below", this.below);
    el.toggleAttribute("data-far", this.far);
    return true;
  }
  override ignoreEvent(): boolean { return true; }
}

const WASH = Array.from({ length: 8 }, (_, hue) => Decoration.mark({ class: "cm-peer-sel", attributes: { "data-peer-hue": String(hue) } }));
function draw(list: readonly Peer[], state: EditorState): DecorationSet {
  const first = state.doc.line(1).to;
  return Decoration.set(list.flatMap((p) => {
    const caret = Decoration.widget({ widget: new Caret(p.name, p.hue, p.fresh, p.head <= first, p.head - state.doc.lineAt(p.head).from > 60), side: -1 }).range(p.head), wash = WASH[peerHue(p.hue)];
    return p.anchor === p.head || !wash ? [caret] : [caret, wash.range(Math.min(p.anchor, p.head), Math.max(p.anchor, p.head))];
  }), true);
}
const peersField = StateField.define<{ list: readonly Peer[]; marks: DecorationSet }>({
  create: () => ({ list: [], marks: Decoration.none }),
  update(value, tr) {
    let list = value.list;
    // Their own step takes their caret along; anything else typed where they are goes behind it.
    if (tr.docChanged && list.length) { const by = tr.annotation(stepBy); list = list.map((p) => { const side = p.c === by ? 1 : -1; return { ...p, anchor: tr.changes.mapPos(p.anchor, side), head: tr.changes.mapPos(p.head, side) }; }); }
    for (const e of tr.effects) if (e.is(setPeers)) list = e.value;
    return list === value.list ? value : { list, marks: draw(list, tr.state) };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.marks),
});

const closed: Extension = [EditorState.readOnly.of(true), EditorState.changeFilter.of(() => false)];
const extension = (copy: Copy, open: boolean, hooks: Hooks): Extension => [
  copyField.init(() => copy),
  peersField,
  Prec.highest(typing.of(open ? [] : closed)),
  EditorState.changeFilter.of((tr) => {
    if (!tr.docChanged || !tr.isUserEvent("input") || tr.newDoc.length <= LIVE_MAX || tr.newDoc.length <= tr.startState.doc.length) return true;
    hooks.onTooLong();
    return false;
  }),
  EditorView.updateListener.of((u) => {
    const own = u.transactions.filter((tr) => !tr.annotation(Transaction.remote));
    if (own.some((tr) => tr.docChanged)) hooks.onTyped();
    // Moved along by others' typing alone, the others work out where the caret is themselves.
    if (own.some((tr) => tr.docChanged || tr.selection)) hooks.onMoved();
  }),
  // The view still counts as composing while this event is heard.
  EditorView.domEventHandlers({ compositionend: () => { setTimeout(() => hooks.onComposed(), 0); return false; } }),
];

/** Start keeping `copy` with a buffer. Its text on screen must be what the copy says. `open`: the person may type. */
export const attach = (state: EditorState, copy: Copy, open: boolean, hooks: Hooks): TransactionSpec => {
  const all = extension(copy, open, hooks);
  return { effects: slot.get(state) === undefined ? StateEffect.appendConfig.of(slot.of(all)) : slot.reconfigure(all) };
};
export const detach = (): TransactionSpec => ({ effects: slot.reconfigure([]) });
export const mayType = (open: boolean): TransactionSpec => ({ effects: typing.reconfigure(open ? [] : closed) });
export const copyNow = (state: EditorState | undefined): Copy | null => state?.field(copyField, false) ?? null;
export const peersNow = (state: EditorState | undefined): readonly Peer[] => state?.field(peersField, false)?.list ?? [];
export const showPeers = (list: readonly Peer[]): TransactionSpec => ({ effects: setPeers.of(list) });
/** The copy from now on and what it changes on screen. Not this person's edit: their undo steps over it. */
export const receive = (copy: Copy, changes: ChangeSet | null, by: string | null): TransactionSpec => ({
  ...(changes && !changes.empty ? { changes } : {}), effects: setCopy.of(copy), filter: false,
  annotations: [Transaction.addToHistory.of(false), Transaction.remote.of(true), ...(by ? [stepBy.of(by)] : [])],
});
export const scrollTo = (pos: number): TransactionSpec => ({ effects: EditorView.scrollIntoView(pos, { y: "center" }) });
