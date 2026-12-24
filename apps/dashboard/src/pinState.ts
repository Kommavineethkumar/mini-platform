// Pin to Dashboard: what arrives from another app becomes a tile the person can see, with an Undo. The Store owns it, because a
// pin changes the layout. Adding one never reaches anyone else: a dashboard is kept on this device for this person, and a team's
// layout is not theirs to change. Where that needs saying first (a dashboard that follows the team's layout) or pinning is not
// possible at all (one the organization fixed), `asking` holds the pin for ui/PinAsk.tsx and nothing is added meanwhile.
import { signal } from "@preact/signals";
import { MAX_ITEMS } from "./core/doc";
import { arrivalMark, isPin, pinFromIntent, pinOf, pinTile, pinTitle, samePin, setCheck, type Pin } from "./core/pins";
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
  async receive(a: Arrival, opened = false): Promise<void> {
    const ws = this.store.workspace(), mark = arrivalMark(a, this.pane);
    if (opened && (await this.store.kv.get(PIN_MARK_KEY, ws).catch(() => null)) === mark) return;
    void this.store.kv.set(PIN_MARK_KEY, mark, ws).catch(() => { /* at worst it is offered once more */ });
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
    const team = s.followsTeam();
    const id = s.add(pinTile(pin));
    const after = s.doc.peek();
    if (after === before) return;
    s.focusId = id;
    this.reveal(id);
    const title = pinTitle(pin), app = this.appName(pin.from);
    const cut = pin.kind === "note" && pin.cut ? ` It is long, so only the first part is on the tile${app ? `. The rest is in ${app}` : ""}.` : "";
    s.say(`“${title}” is on your Dashboard.${s.orgWorkspace() ? " Only you can see it." : ""}${cut}`);
    s.toastAction.value = { label: "Undo", run: () => {
      // Nothing changed since: the whole layout goes back, so a dashboard nobody had edited, or one that follows the team, is that again.
      if (s.doc.peek() === after) s.putBack(before, team); else s.remove(id);
      s.say(`“${title}” is off your Dashboard again.`, "info");
    } };
  }

  reveal(id: string): void {
    const inst = this.store.doc.peek()?.items.find((i) => i.id === id);
    if (!inst) { this.store.say("That tile is no longer on your Dashboard.", "info"); return; }
    if (this.store.dayParts.aside.peek().has(id)) this.store.dayParts.all.value = true;
    this.show.value = { id };
  }

  /** Tick or clear one row of a note tile. The copy on the tile changes, never the note it came from. */
  tick(id: string, nth: number, done: boolean): void {
    const inst = this.store.doc.peek()?.items.find((i) => i.id === id), pin = inst && pinOf(inst);
    if (!inst || pin?.kind !== "note") return;
    this.store.setSettings(id, { ...inst.input, text: setCheck(pin.text, nth, done) });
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
