// A picture pasted or dropped into a Markdown file: it is kept in a folder beside the file, and the link goes in once it is
// there. Until then a small line stands in its place that is not part of the text, so a failure leaves nothing behind, and one
// Undo takes back exactly the link.
import { isolateHistory } from "@codemirror/commands";
import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { inCode } from "./codeLines";
import { writingHost } from "./host";
import { pictureKind, wordsFor } from "./names";

interface Waiting { id: number; name: string }
class SavingLine extends WidgetType {
  constructor(readonly waiting: Waiting) { super(); }
  override eq(other: SavingLine) { return other.waiting.id === this.waiting.id; }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-picture-saving";
    el.setAttribute("role", "status");
    el.textContent = `Saving ${this.waiting.name}…`;
    return el;
  }
  override ignoreEvent() { return true; }
}
const begin = StateEffect.define<Waiting & { pos: number }>({ map: (v, m) => ({ ...v, pos: m.mapPos(v.pos, 1) }) });
const end = StateEffect.define<number>();
/** The pictures on their way, each at the place its link goes, which moves with what is typed meanwhile. */
const waiting = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    let next = set.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(begin)) next = next.update({ add: [Decoration.widget({ widget: new SavingLine(e.value), side: 1, id: e.value.id }).range(e.value.pos)], sort: true });
      else if (e.is(end)) next = next.update({ filter: (_a, _b, d) => (d.spec as { id: number }).id !== e.value });
    }
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});
let ids = 0;

/** Links put in here, so that taking one back can say where its picture still is. */
const placed = new Map<string, string>();
const PLACED_MAX = 50;

const picturesOf = (data: DataTransfer | null): File[] => [...(data?.files ?? [])].filter((f) => f.type.startsWith("image/"));

export async function addPictures(view: EditorView, files: readonly File[], at: number): Promise<void> {
  const host = view.state.facet(writingHost), path = host?.path();
  if (!host || !files.length) return;
  if (!path) { host.say("Save this file first. A picture goes in a folder beside it.", true); return; }
  if (inCode(view.state.doc, view.state.doc.lineAt(at).number)) { host.say("A picture can't go inside a block of code. Put the caret outside it first.", true); return; }
  const mine = files.map((file) => ({ file, id: ++ids, name: file.name || "the picture" }));
  view.dispatch({ effects: mine.map(({ id, name }) => begin.of({ id, name, pos: at })) });
  const made: string[] = [], alone = !view.state.doc.lineAt(at).text.trim();
  let wrong = "";
  // One after another, so two pictures never want the same free name.
  for (const { file, id, name } of mine) {
    let link = "", saved = "";
    try {
      if (!pictureKind(file)) throw new Error("A page can show PNG, JPEG, GIF, WebP, AVIF and SVG pictures.");
      const kept = await host.keepPicture(file, path, host.state(path)?.doc.toString() ?? "");
      saved = kept.path;
      link = `![${wordsFor(kept.path).replace(/[-_]+/g, " ")}](${kept.link})`;
    } catch (e) { wrong = `${files.length > 1 ? `“${name}”` : "The picture"} was not added. ${e instanceof Error ? e.message : String(e)}`; }
    const state = host.state(path);
    let pos = -1;
    state?.field(waiting, false)?.between(0, state.doc.length, (from, _to, d) => { if ((d.spec as { id: number }).id === id) pos = from; });
    if (!link) { if (state) host.change(path, { effects: end.of(id) }); continue; }
    if (!state || pos < 0) { wrong = `The picture is saved as ${saved}, but the file was closed before its link could go in.`; continue; }
    const own = state.selection.main.empty && state.selection.main.head === pos;
    // On a line of their own several stand under each other; among words a space keeps them apart.
    const insert = `${alone ? (made.length ? "\n" : "") : /[^\s([]/.test(state.sliceDoc(Math.max(0, pos - 1), pos)) ? " " : ""}${link}`;
    if (placed.size >= PLACED_MAX) placed.clear();
    placed.set(link, saved);
    host.change(path, { changes: { from: pos, insert }, ...(own ? { selection: { anchor: pos + insert.length }, scrollIntoView: true } : {}), effects: end.of(id), userEvent: "input.paste", annotations: isolateHistory.of("full") });
    made.push(saved);
  }
  if (wrong) host.say(wrong, true);
  else if (made.length) host.say(made.length === 1 ? `Picture saved as ${made[0]}` : `${made.length} pictures saved in ${made[0]?.replace(/\/[^/]*$/, "")}`);
}

export const pictures = [
  waiting,
  EditorView.domEventHandlers({
    paste(e, view) {
      const files = picturesOf(e.clipboardData), html = e.clipboardData?.getData("text/html") ?? "";
      // Cells of a sheet and words of a page bring a picture of themselves along: the words are what was copied.
      if (!files.length || view.state.readOnly || e.clipboardData?.getData("text/plain").trim() || html.replace(/<(?!img\b)[^>]*>/gi, "").replace(/<img\b[^>]*>/gi, "").trim()) return false;
      e.preventDefault();
      const { main } = view.state.selection;
      if (!main.empty) view.dispatch(view.state.replaceSelection(""));
      void addPictures(view, files, view.state.selection.main.head);
      return true;
    },
    drop(e, view) {
      const all = [...(e.dataTransfer?.files ?? [])], files = picturesOf(e.dataTransfer);
      if (!all.length || view.state.readOnly || !files.length) return false;
      e.preventDefault();
      const at = view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.selection.main.head;
      view.dispatch({ selection: { anchor: at } });
      view.focus();
      void addPictures(view, files, at);
      return true;
    },
  }),
  EditorView.updateListener.of((u) => {
    if (!u.docChanged || !placed.size || !u.transactions.some((tr) => tr.isUserEvent("undo"))) return;
    u.changes.iterChanges((from, to) => {
      const gone = u.startState.sliceDoc(from, to).trim(), kept = placed.get(gone);
      if (kept && !u.state.doc.toString().includes(gone)) u.state.facet(writingHost)?.say(`The link is taken back. The picture is still at ${kept}`);
    });
  }),
];
