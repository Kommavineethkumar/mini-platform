// Team links: the one shared room behind every Team links widget on this Dashboard and its editor. It is open only while one of
// them is mounted and the Dashboard is on screen (`hold`); what was read stays on screen until it is open again. No presence:
// nobody is told who has the list open.
import { mini, type CollabRoom, type CollabScope, type MiniCollab } from "@mini/sdk";
import { effect, signal } from "@preact/signals";
import { uid } from "./core/doc";
import {
  LINKS_LAST_KEY, LINKS_MAX, LINKS_ROOM, addressId, endPos, leftovers, linkId, linksProblem, moveTo, newTitle, placeId, readLinks, siteShown, titleId,
  type LinkTarget, type LinkValue, type LinksValue, type RoomEntry, type TeamLink,
} from "./core/teamLinks";
import type { Store } from "./store";

type Room = CollabRoom<LinksValue, never>;
const collab = (): MiniCollab | undefined => (mini as { collab?: MiniCollab }).collab;
const codeOf = (e: unknown): string => (e as { collabCode?: string } | null)?.collabCode ?? "";

/** What a change came to: nothing to say, or the sentence that says why it was not made. */
export type Said = string | null;
const GONE = "Someone removed this link.";
function whyNot(e: unknown, now = "Your change was not saved. Try again."): string {
  switch (codeOf(e)) {
    case "collab_forbidden": return "You can no longer change these links, so nothing was saved.";
    case "collab_offline": return "Mini couldn't keep your change while offline. Try again when you are back online.";
    default: return now;
  }
}

export interface Removed { key: string; title: string; /** Where it stood. */ at: number; value: LinkValue }

export class TeamLinks {
  /** The team's scope, as the shell says it before the room is open. Null: this is not a team's copy. */
  readonly scope = signal<CollabScope | null>(null);
  /** The list as last read. Null: not read yet. */
  readonly list = signal<TeamLink[] | null>(null);
  readonly canWrite = signal(false);
  readonly offline = signal(false);
  readonly failed = signal(false);
  /** The person may not see the list any more. */
  readonly shut = signal(false);
  /** The link this person removed last, while it can still be put back. */
  readonly removed = signal<Removed | null>(null);
  private room: Room | null = null;
  private opening: Promise<Room | null> = Promise.resolve(null);
  private gen = 0;
  private holds = 0;
  private busy = 0;
  private offs: (() => void)[] = [];
  private stop: (() => void) | undefined;
  private kept = "";

  constructor(private store: Store, private now: () => number = Date.now) {}

  /** A widget or the editor is on the page. The room is open while there is one, and the Dashboard is on screen. */
  hold(): () => void {
    if (this.holds++ === 0) {
      const offScope = collab()?.onScope((s) => {
        if (s.key !== this.scope.peek()?.key || this.room?.status === "closed") this.open();
        else if (!this.room) this.access(s);
      });
      const offShown = effect(() => { if (this.store.hiddenSince.value === null) this.open(); else this.close(); });
      this.stop = () => { offScope?.(); offShown(); this.close(); };
    }
    let held = true;
    return () => {
      if (!held) return;
      held = false; this.holds--;
      if (this.holds === 0) { this.stop?.(); this.stop = undefined; }
    };
  }

  /** Until the room is open the shell's word on the role stands, so nothing jumps in later. */
  private access(s: CollabScope): void { this.scope.value = s; this.canWrite.value = s.capabilities.canWrite && !!s.self; }

  private open(): void {
    this.close();
    const gen = this.gen, api = collab();
    let scope: CollabScope | null = null;
    try { const s = api?.scope(); if (s && s.kind !== "personal" && this.store.orgWorkspace()) scope = s; } catch { /* not hosted */ }
    if (scope?.key !== this.scope.peek()?.key) { this.list.value = null; this.removed.value = null; this.kept = ""; }
    this.failed.value = false; this.offline.value = false; this.shut.value = false;
    if (!api || !scope) { this.scope.value = null; this.canWrite.value = false; this.opening = Promise.resolve(null); return; }
    this.access(scope);
    if (!this.list.peek()) void this.recall(scope, gen);
    this.opening = api.room<LinksValue, never>(LINKS_ROOM, { validate: linksProblem, presenceMs: 0 }).then((r) => {
      if (gen !== this.gen || r.scope.kind === "personal") { r.close(); return null; }
      const read = () => this.read(r);
      this.offs = [
        r.subscribe("change", read), r.subscribe("status", read), r.subscribe("access", read),
        // Only a title or an address can be decided against what was typed: a link is written once, and a place is whoever moved it last.
        r.subscribe("conflict", ({ id, theirs }) => {
          if (this.busy || !theirs) return;
          if (id.startsWith("title.")) this.store.say("Someone else renamed the same team link while you were offline, so their title was kept.", "info");
          else if (id.startsWith("url.")) this.store.say("Someone else changed the address of the same team link while you were offline, so their address was kept.", "info");
        }),
        r.subscribe("unsent", () => this.unsent(r)),
      ];
      this.room = r;
      read(); this.unsent(r);
      return r;
    }, () => { if (gen === this.gen) this.failed.value = true; return null; });
  }

  private close(): void {
    this.gen++;
    for (const off of this.offs) off();
    this.offs = [];
    this.room?.close();
    this.room = null;
  }

  /** Open it again after a failure; settles once it is open or has failed again. */
  async retry(): Promise<void> { if (this.holds && this.store.hiddenSince.peek() === null) this.open(); await this.opening; }

  private read(r: Room): void {
    if (r !== this.room || r.status === "closed") return;
    this.scope.value = r.scope;
    this.canWrite.value = !r.readOnly && !!r.scope.self;
    this.offline.value = r.status === "offline";
    this.shut.value = r.status === "access-removed";
    const entries = this.shut.peek() ? [] : r.entries(), list = readLinks(entries);
    // Offline with nothing kept by the room itself: what is on screen is still the last that was known.
    if (this.offline.peek() && !list.length && this.list.peek()?.length) return;
    if (JSON.stringify(list) !== JSON.stringify(this.list.peek())) this.list.value = list;
    if (r.status === "live" || this.shut.peek()) this.remember(r, entries);
  }

  // ---------------------------------------------------------------- the last known list
  private remember(r: Room, entries: readonly RoomEntry[]): void {
    let here = "";
    try { here = collab()?.scope().key ?? ""; } catch { /* not hosted */ }
    if (here !== r.scope.key) return; // storage is the workspace's on screen
    const rows = entries.filter((e) => !e.pending && linksProblem(e.id, e.value) === null).map(({ id, value, seq, by, at }) => ({ id, value, seq, by, at }));
    const text = JSON.stringify(rows);
    if (text === this.kept) return;
    this.kept = text;
    void this.store.kv.set(LINKS_LAST_KEY, { v: 1, scope: r.scope.key, me: r.scope.self?.id ?? "", rows }, this.store.workspace()).catch(() => { this.kept = ""; });
  }
  private async recall(scope: CollabScope, gen: number): Promise<void> {
    const kept = await this.store.kv.get(LINKS_LAST_KEY, this.store.workspace()).catch(() => null) as { v?: unknown; scope?: unknown; me?: unknown; rows?: unknown } | null | undefined;
    if (gen !== this.gen || this.list.peek() || !scope.capabilities.canRead) return;
    if (kept?.v !== 1 || kept.scope !== scope.key || kept.me !== (scope.self?.id ?? "") || !Array.isArray(kept.rows)) return;
    const rows = kept.rows.filter((e): e is RoomEntry => !!e && typeof e.id === "string" && typeof e.by === "string" && typeof e.at === "number" && typeof e.seq === "number");
    this.list.value = readLinks(rows);
  }

  /** Changes the Portal would not take after all: say so once, and let them go. The list shows what is really there. */
  private unsent(r: Room): void {
    const lost = r.unsent();
    if (!lost.length) return;
    const added = lost.flatMap((w) => (w.op === "set" && w.id.startsWith("link.") && linksProblem(w.id, w.value) === null ? [(w.value as LinkValue).title] : []));
    this.store.say(added.length === 1 ? `“${added[0]}” did not reach your team, so it is not in Team links. Add it again.` : "Some of your changes to Team links did not reach your team. Check the list and make them again.", "warn");
    void r.discardUnsent().catch(() => {});
  }

  // ---------------------------------------------------------------- changing the list
  /** The team or project whose list it is. */
  place(): string { const l = this.scope.value?.label; return l?.project || l?.workspace || "this workspace"; }
  me(): string | undefined { return this.scope.value?.self?.id; }

  /** One change to the room. Null when it was made (or waits to be sent); otherwise why it was not. */
  private async change(run: (r: Room, name: string) => Promise<unknown>): Promise<Said> {
    const key = this.scope.peek()?.key, r = this.room ?? await this.opening;
    if (!r) return key ? "Team links could not be opened, so nothing was saved. Try again." : "Team links are kept in a team workspace.";
    const self = r.scope.self;
    if (!self || r.readOnly) return whyNot({ collabCode: "collab_forbidden" });
    this.busy++;
    try { const why = await run(r, self.name); return typeof why === "string" ? why : null; }
    catch (e) {
      // The room closed under the write: the person is somewhere else now.
      if (key !== this.scope.peek()?.key) { this.store.say("The workspace changed, so your change to Team links may not have been saved there.", "warn"); return null; }
      return whyNot(e);
    } finally { this.busy--; this.read(r); } // the Portal's answer says who and when, and comes with no event of its own
  }

  add(target: LinkTarget, title: string): Promise<Said> {
    return this.change(async (r, name) => {
      const list = readLinks(r.entries());
      if (list.length >= LINKS_MAX) return `Team links holds ${LINKS_MAX} links. Remove one you no longer need first.`;
      const value: LinkValue = { ...target, ...newTitle(title, name), pos: endPos(list) };
      await r.update(linkId(uid("l")), value, { ifSeq: 0 });
      this.tidy(r);
    });
  }

  /** `seq`: the title entry this person was looking at. A title somebody gave it since is not written over unseen. */
  rename(key: string, title: string, seq: number): Promise<Said> {
    return this.change(async (r, name) => {
      if (!r.get(linkId(key))) return GONE;
      const waits = r.get(titleId(key))?.pending;
      try { await r.update(titleId(key), newTitle(title, name), waits ? undefined : { ifSeq: seq }); }
      catch (e) {
        if (codeOf(e) !== "collab_conflict") throw e;
        const now = readLinks(r.entries()).find((l) => l.key === key);
        return now?.renamed ? `${now.renamed.by === this.me() ? "You" : now.renamed.name || "Someone"} just named it “${now.title}”. Save again to use yours.` : GONE;
      }
    });
  }

  /** The same for the address it opens. `url` has been through `teamAddress`. */
  readdress(key: string, url: string, seq: number): Promise<Said> {
    return this.change(async (r, name) => {
      if (!r.get(linkId(key))) return GONE;
      const id = addressId(key), waits = r.get(id)?.pending;
      try { await r.update(id, { url, name: newTitle("", name).name }, waits ? undefined : { ifSeq: seq }); }
      catch (e) {
        if (codeOf(e) !== "collab_conflict") throw e;
        const now = readLinks(r.entries()).find((l) => l.key === key);
        return now?.readdressed && now.url ? `${now.readdressed.by === this.me() ? "You" : now.readdressed.name || "Someone"} just changed the address. It now goes to ${siteShown(now.url)}. Save again to use yours.` : GONE;
      }
    });
  }

  move(key: string, by: 1 | -1): Promise<Said> {
    return this.change(async (r) => {
      const write = async () => {
        const list = readLinks(r.entries());
        await Promise.all(moveTo(list, key, list.findIndex((l) => l.key === key) + by).map((p) => r.update(placeId(p.key), { pos: p.pos })));
      };
      // Someone moved the same link at the same moment: once more, from where it stands now.
      await write().catch((e) => { if (codeOf(e) === "collab_conflict") return write(); throw e; });
    });
  }

  remove(key: string): Promise<Said> {
    return this.change(async (r) => {
      const list = readLinks(r.entries()), at = list.findIndex((l) => l.key === key), one = list[at], e = r.get(linkId(key));
      if (!one || !e) return;
      const value = structuredClone(e.value) as LinkValue, was = this.removed.peek();
      this.removed.value = { key, title: one.title, at, value };
      try { await r.remove(linkId(key), e.pending ? undefined : { ifSeq: e.seq }); }
      catch (x) {
        if (codeOf(x) === "collab_conflict" && !r.get(linkId(key))) return; // someone else removed it first
        this.removed.value = was;
        throw x;
      }
      this.tidy(r);
    });
  }

  /** Put the link back, unless someone already has. What others did to its title, address or place meanwhile was never touched, and stays. */
  undo(): Promise<Said> {
    const gone = this.removed.peek();
    if (!gone) return Promise.resolve(null);
    return this.change(async (r, name) => {
      this.removed.value = null;
      const { back: _, ...value } = gone.value;
      try { await r.update(linkId(gone.key), { ...value, name: newTitle(value.title, name).name, back: true }, { ifSeq: 0 }); }
      catch (e) { if (codeOf(e) === "collab_conflict") return; this.removed.value = gone; throw e; }
    });
  }

  /** With a change of the person's own, clear what is left of links removed long ago, so the room does not grow for ever. */
  private tidy(r: Room): void {
    if (r.status !== "live") return;
    const old = leftovers(r.entries(), this.now());
    if (!old.length) return;
    this.busy++;
    void r.batch(old.map((e) => ({ op: "del" as const, id: e.id, ifSeq: e.seq }))).catch(() => {}).then(() => { this.busy--; });
  }
}

const made = new WeakMap<Store, TeamLinks>();
/** The Dashboard's one Team links. Nothing opens until something holds it. */
export function teamLinks(store: Store): TeamLinks {
  const t = made.get(store) ?? new TeamLinks(store);
  made.set(store, t);
  return t;
}
