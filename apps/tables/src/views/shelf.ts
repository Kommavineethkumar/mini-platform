// The saved views of the files that are open: what is in the list of each, what a press on one does to the sheet, and the writing of
// it (keep.ts, changeViews). The screen changes at once and storage follows, one write after the other; each is made on the list as it is
// kept by then, so two windows with the same file open add to one list. A file of this computer has no place a view may know, so
// its views last as long as it is open, or go along with its copy.
import type { FileSheet } from "@mini/tables";
import type { Desk, OpenFile, SheetView } from "../desk";
import type { Keep } from "../keep";
import { newKey } from "../made";
import { type Look, TABLE } from "./look";
import { added, changed, cleanName, differs, fitted, followed, freeName, type Held, heldNow, leftOut, MOST_VIEWS, NONE, opensWith, pack, packed, type SavedList, type SavedView, sheetOf, without } from "./saved";

interface Deps { keep: Keep; toast(text: string, label?: string, act?: () => void): void; toastError(text: string): void }
const ownerOf = (f: OpenFile): string => f.path || f.id;
const isKept = (f: OpenFile): boolean => !!f.path || !!f.made;
const LOST = "The change to your saved views could not be kept on this device. Try it again.";

export class Shelf {
  private lists = new Map<string, SavedList>();
  /** Writes, one at a time, and how many each list was asked for. */
  private writing: Promise<unknown> = Promise.resolve();
  private asked = new Map<string, number>();
  /** Files the person goes on in: they stay as they are, whatever view they open with. */
  private goingOn = new Set<string>();
  constructor(private readonly desk: Desk, private readonly d: Deps, private readonly tell: () => void) {}

  of(f: OpenFile): SavedList { return this.lists.get(ownerOf(f)) ?? NONE; }
  /** The view the sheet was put to, while there still is one. */
  on(f: OpenFile, v: SheetView | undefined): SavedView | undefined { return v?.saved ? this.of(f).views.find((x) => x.id === v.saved) : undefined; }
  /** Whether the sheet is seen another way by now. Asked with every drawing, so it is worked out once for what it depends on. */
  moved(v: SheetView, saved: SavedView): boolean {
    const now = [v.shown, v.look, v.sort, v.only, v.words, saved], { last } = this;
    if (last?.of.every((x, i) => x === now[i])) return last.is;
    this.last = { of: now, is: differs(v.shown, saved, v) };
    return this.last.is;
  }
  private last: { of: unknown[]; is: boolean } | undefined;

  // ---------------------------------------------------------------------------------------------- opening a file

  /** The file is read anew: its list is too, and follows no column before it is there. */
  leave(f: OpenFile): void { this.lists.delete(ownerOf(f)); }
  /** Its columns are as the person left them: the list is read, and the view the file opens with is put on. */
  async arrive(f: OpenFile): Promise<void> {
    await this.read(f);
    const list = this.of(f), first = list.views.find((v) => v.id === list.first);
    if (!this.goingOn.delete(ownerOf(f)) && first) await this.put(f, first);
  }
  private async read(f: OpenFile): Promise<void> {
    if (!isKept(f)) return;
    const owner = ownerOf(f), turn = this.asked.get(owner);
    await this.writing;
    const list = await this.d.keep.views(owner).catch(() => null);
    if (list && this.asked.get(owner) === turn) this.lists.set(owner, list);
  }
  /** Another window may have saved one meanwhile: looked for when the menu opens. */
  async look(f: OpenFile): Promise<void> { const was = JSON.stringify(this.of(f)); await this.read(f); if (JSON.stringify(this.of(f)) !== was) this.tell(); }
  /** The person goes on in a file made from this one, and its views with them. `only`: just those of one sheet, which is the first of the new file. */
  async carry(f: OpenFile, path: string, only?: number): Promise<boolean> {
    this.goingOn.add(path);
    const sheets = f.table?.sheets ?? [], list = this.of(f), views = list.views.flatMap((v) => (only === undefined ? [v] : sheetOf(v, sheets) === only ? [{ ...v, sheet: { at: 0, name: "" } }] : []));
    await this.writing;
    return this.d.keep.changeViews(path, () => opensWith({ views }, list.first)).then(() => true, () => { this.d.toastError("Your saved views could not be kept for the new file."); return false; });
  }
  /** A table that never became a file went for good. */
  forget(f: OpenFile): void { if (f.made) { this.lists.delete(ownerOf(f)); void this.d.keep.changeViews(ownerOf(f), () => NONE).catch(() => {}); } }

  // ---------------------------------------------------------------------------------------------- changing the list

  private change(f: OpenFile, how: (l: SavedList) => SavedList, quiet = false): void {
    const owner = ownerOf(f), next = how(this.of(f));
    if (next === this.of(f)) return;
    this.lists.set(owner, next);
    this.tell();
    if (!isKept(f)) return;
    const turn = (this.asked.get(owner) ?? 0) + 1, last = (): boolean => this.asked.get(owner) === turn;
    this.asked.set(owner, turn);
    this.writing = this.writing.then(() => this.d.keep.changeViews(owner, how)).then((list) => {
      if (!last() || JSON.stringify(list) === JSON.stringify(this.of(f))) return;
      this.lists.set(owner, list); this.tell();
    }, async () => {
      // What the person sees is what is kept: the list goes back to that.
      const list = last() ? await this.d.keep.views(owner).catch(() => null) : null;
      if (list && last()) { this.lists.set(owner, list); this.tell(); }
      if (!quiet) this.d.toastError(LOST);
    });
  }
  /** Columns of a sheet got other names, or came or went. */
  follow(f: OpenFile, sheet: number, before: FileSheet, now: FileSheet, to: (col: number) => number): void {
    if (this.lists.get(ownerOf(f))?.views.length) this.change(f, (l) => followed(l, f.table?.sheets ?? [], sheet, before, now, to), true);
  }

  private held(v: SheetView): Held | null {
    const h = pack(v.shown, v);
    if (packed(h)) return h;
    this.d.toastError("This view has more conditions than can be kept. Take some away and save it again.");
    return null;
  }
  /** Saves how the sheet in front is seen, under a name. */
  save(name: string, first = false): boolean {
    const f = this.desk.front, v = this.desk.view(), h = v && this.held(v);
    if (!f || !v || !h || this.of(f).views.length >= MOST_VIEWS) return false;
    const one: SavedView = { id: newKey(), name: cleanName(name), sheet: { at: f.sheet, name: f.table?.sheets[f.sheet]?.name ?? "" }, ...h };
    v.saved = one.id;
    this.change(f, (l) => { const next = added(l, one); return first ? opensWith(next, one.id) : next; });
    this.desk.keepPlace();
    return true;
  }
  /** The view that is on holds from now on what is on screen. */
  update(): void {
    const f = this.desk.front, v = this.desk.view(), on = f && this.on(f, v), h = v && on && this.held(v);
    if (!f || !on || !h) return;
    this.change(f, (l) => heldNow(l, on.id, h));
    this.d.toast(`Updated “${on.name}”`, "Undo", () => this.change(f, (l) => heldNow(l, on.id, heldOf(on))));
  }
  /**
   * A view writes down what it found by itself (its column, the order of the values), because a card is about to be moved. That is no
   * change of how the person sees it, so a saved view that is on as it was saved holds it from now on too.
   */
  pinned(f: OpenFile, act: () => void): void {
    const v = this.desk.view(f), on = this.on(f, v), same = !!v && !!on && !this.moved(v, on), was = v?.look;
    act();
    if (!v || !on || !same || v.look === was) return;
    const h = pack(v.shown, v);
    if (packed(h)) this.change(f, (l) => heldNow(l, on.id, h), true);
  }
  rename(f: OpenFile, id: string, name: string): void { this.change(f, (l) => changed(l, id, { name: cleanName(name) })); }
  /** Says which one the new one is. */
  duplicate(f: OpenFile, id: string): string | undefined {
    const l = this.of(f), at = l.views.findIndex((v) => v.id === id);
    if (at < 0 || l.views.length >= MOST_VIEWS) return undefined;
    const one = { ...l.views[at], id: newKey(), name: freeName(l, `${l.views[at].name} copy`) };
    this.change(f, (x) => added(x, one, Math.max(0, x.views.findIndex((v) => v.id === id)) + 1));
    return one.id;
  }
  remove(f: OpenFile, id: string): void {
    const l = this.of(f), at = l.views.findIndex((v) => v.id === id), gone = l.views[at];
    if (!gone) return;
    this.change(f, (x) => without(x, id));
    this.d.toast(`Deleted the view “${gone.name}”`, "Undo", () => this.change(f, (x) => { const back = added(x, gone, Math.min(at, x.views.length)); return l.first === id && !x.first ? opensWith(back, id) : back; }));
  }
  /** The file opens with this view from now on, or as it was left. */
  first(f: OpenFile, id: string | undefined): void { this.change(f, (l) => opensWith(l, id)); }

  // ---------------------------------------------------------------------------------------------- seeing a sheet that way

  async open(id: string): Promise<void> {
    const f = this.desk.front, one = f && this.of(f).views.find((v) => v.id === id);
    if (f && one) await this.put(f, one);
  }
  private async put(f: OpenFile, one: SavedView): Promise<void> {
    const sheet = sheetOf(one, f.table?.sheets ?? []);
    if (sheet !== f.sheet) await this.desk.setSheet(sheet, f);
    const v = f.sheets.get(sheet);
    if (!v || f.sheet !== sheet) return;
    const fit = fitted(v.shown, one), look: Look = { kind: one.kind, sets: { ...v.look.sets, [one.kind]: one.set } };
    this.desk.seeAs({ look, sort: fit.sort, only: fit.only, words: one.words }, one.id, f, v);
    const line = leftOut(one.name, fit);
    if (line) this.d.toast(line);
  }
  /**
   * The table with every row, in the order of the file: no saved view. A layout that came with a saved table goes with it, all but the
   * widths; one the person gave the table stays, without the groups, which put rows in another order and may have some closed.
   */
  plain(): void {
    const f = this.desk.front, v = this.desk.view();
    if (!f || !v) return;
    const { groups: _, shut: __, ...own } = v.look.sets[TABLE] ?? {}, set = this.on(f, v)?.kind === TABLE ? (own.widths ? { widths: own.widths } : {}) : own;
    this.desk.seeAs({ look: { kind: TABLE, sets: { ...v.look.sets, [TABLE]: set } }, sort: null, only: [], words: "" });
  }
}
const heldOf = ({ kind, set, sort, only, words }: SavedView): Held => ({ kind, set, only, words, ...(sort ? { sort } : {}) });
