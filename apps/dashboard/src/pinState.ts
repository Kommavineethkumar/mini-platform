// Pin to Dashboard: what arrives from another app becomes a tile the person can see, with an Undo. The Store owns it, because a
// pin changes the layout. Adding one never reaches anyone else: a dashboard is kept on this device for this person, and a team's
// layout is not theirs to change. Where that needs saying first (a dashboard that follows the team's layout) or pinning is not
// possible at all (one the organization fixed), `asking` holds the pin for ui/PinAsk.tsx and nothing is added meanwhile.
//
// A pin of a task, an event, a note or a chat stays alive (core/livePins.ts): its tile is read again like any other, from the app it
// came from, and shows how the thing is now. The copy that was sent is kept, and stands whenever the app cannot be asked.
import { signal } from "@preact/signals";
import { asDashError } from "./client";
import { MAX_ITEMS } from "./core/doc";
import { PICTURE_MAX, TASKS_MAX, fileIsGone, isLive, isPart, pictureUrl, readFile, noteIsGone, readChat, readEvent, readNote, readTask, tickNote, type Live, type LiveNote } from "./core/livePins";
import { FILES_APP, arrivalMark, isPin, liveRef, pinFromIntent, pinOf, pinTile, pinTitle, samePin, setCheck, type LiveRef, type Pin } from "./core/pins";
import type { Instance } from "./core/types";
import type { Store } from "./store";

export const PIN_MARK_KEY = "dashboard.pin.last";
export interface Arrival { intent: string; data: unknown; from?: string }

export class Pins {
  /** A pin that waits for the person, or that this dashboard cannot take. */
  readonly asking = signal<{ pin: Pin; why: "team" | "fixed" } | null>(null);
  /** The tile to bring into sight (Grid.tsx). A new object each time, so the same tile can be shown twice. */
  readonly show = signal<{ id: string } | null>(null);
  /** Names of apps with no widget of their own, read once when a tile needs one. */
  readonly names = signal<Record<string, string>>({});
  private waiting: (() => void)[] = [];
  private asked = false;

  constructor(private store: Store) {}

  /**
   * Something sent here, or the Dashboard's own view params (`{tile}`: show that tile again). `opened`: these are the params the
   * pane was opened with. A pane keeps those and hands them over again each time its page starts, so the last one taken in this
   * pane is remembered, and does nothing the second time.
   */
  receive(a: Arrival, opened = false): Promise<void> {
    const next = () => this.receiveOne(a, opened);
    this.line = this.line.then(next, next);
    return this.line;
  }
  /** One at a time, in the order they came: each is added to the dashboard the one before it left. */
  private line: Promise<void> = Promise.resolve();
  private async receiveOne(a: Arrival, opened: boolean): Promise<void> {
    const ws = this.store.workspace(), mark = arrivalMark(a, this.pane);
    if (opened && (await this.store.kv.get(PIN_MARK_KEY, ws).catch(() => null)) === mark) return;
    void this.store.kv.set(PIN_MARK_KEY, mark, ws).catch(() => { /* at worst it is offered once more */ });
    if (this.store.doc.peek()) await this.store.adopt();
    this.whenLoaded(() => (a.intent === "tile" ? this.reveal((a.data as { id: string }).id) : this.take(pinFromIntent(a))));
  }
  /** This page's pane, set once by main.tsx. */
  pane = "";

  /** Run now, or as soon as the layout is there (the Store calls `loaded`). */
  private whenLoaded(fn: () => void): void { if (this.store.doc.peek()) fn(); else this.waiting.push(fn); }
  loaded(): void { const now = this.waiting; this.waiting = []; for (const fn of now) fn(); }

  private take(pin: Pin | null): void {
    const s = this.store, doc = s.doc.peek();
    if (!doc) return;
    if (!pin) { s.say("There was nothing in that the Dashboard can keep. It takes words and web pages.", "warn"); return; }
    if (s.fixed.peek()) { this.asking.value = { pin, why: "fixed" }; return; }
    const same = samePin(doc, pin);
    if (same) { this.reveal(same.id); s.say(`“${pinTitle(pin)}” is already on your Dashboard.`, "info"); return; }
    if (doc.items.length >= MAX_ITEMS) { s.say(`Your dashboard holds at most ${MAX_ITEMS} widgets. Remove one, then send “${pinTitle(pin)}” again.`, "warn"); return; }
    if (s.followsTeam()) { this.asking.value = { pin, why: "team" }; return; }
    this.add(pin);
  }

  /** Put it on the Dashboard: in the first free space (the grid packs densely, so the end of the list is that), shown, with an Undo. */
  add(pin: Pin): void {
    const s = this.store, before = s.doc.peek();
    if (!before) return;
    this.asking.value = null;
    const id = s.add(pinTile({ ...pin, at: Date.now() }));
    if (s.doc.peek() === before) return;
    s.focusId = id;
    this.reveal(id);
    const title = pinTitle(pin), app = this.appName(pin.from);
    const cut = pin.kind === "note" && pin.cut ? ` It is long, so only the first part is on the tile${app ? `. The rest is in ${app}` : ""}.` : "";
    s.did(`“${title}” is on your Dashboard.${s.orgWorkspace() ? " Only you can see it." : ""}${cut}`);
  }

  reveal(id: string): void {
    const inst = this.store.doc.peek()?.items.find((i) => i.id === id);
    if (!inst) { this.store.say("That tile is no longer on your Dashboard.", "info"); return; }
    if (this.store.dayParts.aside.peek().has(id)) this.store.dayParts.all.value = true;
    this.show.value = { id };
  }

  // ---------------------------------------------------------------- how the thing is now
  /** What a tile is about, or null for a plain copy. */
  refOf(inst: Pick<Instance, "ref" | "input">): LiveRef | null { return isPin(inst.ref) ? liveRef(pinOf(inst)) : null; }

  /** Read it from its app. It never throws: an app that cannot be asked leaves the copy standing, and only its own word makes a thing gone. */
  async read(inst: Instance): Promise<Live | null> {
    const ref = this.refOf(inst), s = this.store;
    if (!ref) return null;
    try {
      switch (ref.k) {
        case "task": return readTask(await s.sharedRead("teamboard.tasks.list.v1", { limit: TASKS_MAX }), ref.id);
        case "event": return readEvent(await s.readOther("schedule.event.when.v1", { id: ref.id, day: ref.day }));
        case "chat": return readChat(await s.cachedAgentRuns(20), ref.id);
        case "file": {
          // Files says what it is first, and that alone is asked every minute: a picture is read again only when its size changed.
          const now = readFile(await s.readOther("files.read.v1", { path: ref.id, maxBytes: 20_000, trackRecent: false }));
          if (now.s !== "ok" || now.k !== "file" || now.kind !== "image" || now.size > PICTURE_MAX) return now;
          const had = this.now(inst);
          if (had?.s === "ok" && had.k === "file" && had.picture && had.size === now.size) return { ...now, picture: had.picture };
          const picture = pictureUrl(await s.readOther("files.picture.read.v1", { path: ref.id }).catch(() => null));
          return picture ? { ...now, picture } : now;
        }
        case "note": {
          const now = readNote(await s.readOther("notes.get.v1", { id: ref.id }));
          const pin = pinOf(inst);
          if (now.s === "ok" && now.k === "note" && pin?.kind === "note" && isPart(pin, now)) { s.keepInput(inst.id, { ...inst.input, part: true }); return null; }
          return now;
        }
      }
    } catch (e) {
      const err = asDashError(e);
      return { k: ref.k, s: (ref.k === "note" && noteIsGone(err.message)) || (ref.k === "file" && fileIsGone(err.code, s.decls.peek().some((d) => d.appId === FILES_APP))) ? "gone" : "away" };
    }
  }
  /** What was read last for this tile. Subscribes, so what draws it follows. */
  now(inst: Instance): Live | undefined {
    if (!this.refOf(inst)) return undefined;
    const d = this.store.state(inst.id).value.data;
    return isLive(d) ? d : undefined;
  }
  /** The pin with the words it has now: a live note's own text, a renamed task's title. */
  current(inst: Instance): Pin | null {
    const pin = pinOf(inst), now = pin?.kind === "note" ? this.now(inst) : undefined;
    if (pin?.kind !== "note" || now?.s !== "ok" || now.k === "chat" || now.k === "file") return pin;
    if (now.k !== "note") return now.title ? { ...pin, title: now.title } : pin;
    const { cut: _cut, ...rest } = pin;
    return { ...rest, text: now.text, ...(now.title ? { title: now.title } : {}), ...(now.cut ? { cut: true } : {}) };
  }
  /**
   * Tick a row in the note itself; Notes finds it by its words, so a row of the copy will do until the note was read. The tile shows
   * it at once; a refusal reads the note again.
   */
  tickInNote(inst: Instance, note: LiveNote | undefined, row: { at: number; text: string }, done: boolean): void {
    const ref = this.refOf(inst);
    if (ref?.k !== "note") return;
    if (note) {
      const st = this.store.state(inst.id), lines = note.text.split("\n");
      lines[row.at] = (lines[row.at] ?? "").replace(/\[[ xX]\]/, done ? "[x]" : "[ ]");
      st.value = { ...st.value, data: { ...note, text: lines.join("\n") } satisfies LiveNote };
    }
    void this.store.runAction(inst.id, tickNote(ref.id, row, done, this.store.workspace())).then((ok) => { if (!ok) this.store.refresh(inst.id); });
  }
  /** The thing is gone but its words are worth keeping: the copy stays, and is not looked for again. */
  keepCopy(inst: Instance): void {
    const { back: _back, ...rest } = inst.input ?? {};
    this.store.keepInput(inst.id, { ...rest, part: true });
    this.store.say("Kept as a copy on your Dashboard.");
  }

  /** Tick or clear one row of a note tile. The copy on the tile changes, never the note it came from. */
  tick(id: string, nth: number, done: boolean): void {
    const inst = this.store.doc.peek()?.items.find((i) => i.id === id), pin = inst && pinOf(inst);
    if (!inst || pin?.kind !== "note") return;
    this.store.keepInput(id, { ...inst.input, text: setCheck(pin.text, nth, done) });
  }

  /** The name a person knows an app by, when the Dashboard can tell. */
  appName(id: string | undefined): string | undefined {
    if (!id) return undefined;
    return this.store.decls.value.find((d) => d.appId === id)?.appName ?? this.names.value[id];
  }
  /** Read the names of apps that have no widget here, once, when a pinned tile came from one. */
  learnNames(inst: Instance): void {
    const from = isPin(inst.ref) ? pinOf(inst)?.from : undefined;
    if (!from || this.asked || this.appName(from)) return;
    this.asked = true;
    void this.store.host.summary().then((s) => { this.names.value = Object.fromEntries(s.apps.filter((a) => a.name !== a.id).map((a) => [a.id, a.name])); }).catch(() => { this.asked = false; });
  }

  /**
   * Pages the person let go of over this view, or sent from a tab's menu: Browser tabs, by the shell's word (`mini.pages`). One goes
   * through `take`, which says what became of it; of several the last one is shown. The answer is for a Dashboard that takes none.
   */
  async drop(pages: readonly { url: string; title?: string }[]): Promise<{ ok: true } | { ok: false; reason: string }> {
    if (this.store.fixed.peek()) return { ok: false, reason: "Your organization sets this dashboard, so nothing can be pinned here." };
    for (const { url, title } of pages) await this.receive({ intent: "share.url", data: { url, ...(title ? { title } : {}) }, from: "dev.mini.browser" });
    return { ok: true };
  }

  /** A pinned file, opened where it reads best: a PDF at the page Reader kept, the rest in Files, which shows it. */
  openFile(pin: Extract<Pin, { kind: "file" }>): void {
    const open = () => this.openSource(pin);
    if (!/\.pdf$/i.test(pin.path) || !this.store.host.sendIntent) { open(); return; }
    void this.store.host.sendIntent("open.file", { path: `\${workspace}/${pin.path}`, mime: "application/pdf" }).then((r) => { if (!r.ok && r.status !== "cancelled") open(); }, open);
  }

  /** "From Notes": the thing itself, in the app Mini named as its sender. */
  openSource(pin: Pin): void { if (pin.from && pin.back) this.store.open({ app: pin.from, view: pin.back.view, params: pin.back.params }); }
}

export interface PinWires {
  view?: { instance?: string; params?: unknown };
  initial(): Arrival | null;
  onIntent(fn: (it: Arrival) => void): void;
  onParams(fn: (params: unknown) => void): void;
  store: Pick<Store, "pins">;
}
const tileOf = (p: unknown): string | null => { const t = (p as { tile?: unknown } | null | undefined)?.tile; return typeof t === "string" && t !== "" && t.length <= 100 ? t : null; };

/**
 * Listen for what other apps send here, and for the Dashboard's own `{tile}` that shows one tile again. What the pane was opened
 * with is told apart from what arrives later, because only that is handed over again when the page starts again.
 */
export function wirePins({ view, initial, onIntent, onParams, store }: PinWires): void {
  store.pins.pane = view?.instance ?? "";
  const first = initial(), opened = first ? null : tileOf(view?.params);
  let start = first ? JSON.stringify(first) : "";
  onIntent((it) => { const was = start !== "" && JSON.stringify(it) === start; if (was) start = ""; void store.pins.receive(it, was); });
  if (opened) void store.pins.receive({ intent: "tile", data: { id: opened } }, true);
  onParams((p) => { const id = tileOf(p); if (id) void store.pins.receive({ intent: "tile", data: { id } }); });
}
