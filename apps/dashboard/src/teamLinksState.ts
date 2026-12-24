// Team links: the one shared room behind every Team links widget on this Dashboard and its editor (teamRoom.ts opens and keeps it).
import { signal } from "@preact/signals";
import { uid } from "./core/doc";
import {
  LINKS_LAST_KEY, LINKS_MAX, LINKS_ROOM, addressId, endPos, leftovers, linkId, linksProblem, moveTo, newTitle, placeId, readLinks, siteShown, titleId,
  type LinkTarget, type LinkValue, type LinksValue, type RoomEntry, type TeamLink,
} from "./core/teamLinks";
import type { Store } from "./store";
import { TeamRoom, codeOf, type Room, type Said } from "./teamRoom";

const GONE = "Someone removed this link.";
export interface Removed { key: string; title: string; /** Where it stood. */ at: number; value: LinkValue }

export class TeamLinks extends TeamRoom<LinksValue> {
  /** The list as last read. Null: not read yet. */
  readonly list = signal<TeamLink[] | null>(null);
  /** The link this person removed last, while it can still be put back. */
  readonly removed = signal<Removed | null>(null);

  constructor(store: Store, now?: () => number) {
    super(store, {
      name: LINKS_ROOM, lastKey: LINKS_LAST_KEY, validate: linksProblem,
      words: {
        forbidden: "You can no longer change these links, so nothing was saved.",
        shut: "Team links could not be opened, so nothing was saved. Try again.",
        personal: "Team links are kept in a team workspace.",
        moved: "The workspace changed, so your change to Team links may not have been saved there.",
      },
    }, now);
  }

  protected forget(): void { this.list.value = null; this.removed.value = null; }
  protected known(): boolean { return this.list.peek() !== null; }
  protected take(entries: readonly RoomEntry[], from: "live" | "offline" | "kept"): void {
    const list = readLinks(entries);
    // Offline with nothing kept by the room itself: what is on screen is still the last that was known.
    if (from === "offline" && !list.length && this.list.peek()?.length) return;
    if (JSON.stringify(list) !== JSON.stringify(this.list.peek())) this.list.value = list;
  }

  // Only a title or an address can be decided against what was typed: a link is written once, and a place is whoever moved it last.
  protected conflict(id: string, theirs: unknown): void {
    if (!theirs) return;
    if (id.startsWith("title.")) this.store.say("Someone else renamed the same team link while you were offline, so their title was kept.", "info");
    else if (id.startsWith("url.")) this.store.say("Someone else changed the address of the same team link while you were offline, so their address was kept.", "info");
  }

  /** Changes the Portal would not take after all: say so once, and let them go. The list shows what is really there. */
  protected unsent(r: Room<LinksValue>): void {
    const lost = r.unsent();
    const added = lost.flatMap((w) => (w.op === "set" && w.id.startsWith("link.") && linksProblem(w.id, w.value) === null ? [(w.value as LinkValue).title] : []));
    this.store.say(added.length === 1 ? `“${added[0]}” did not reach your team, so it is not in Team links. Add it again.` : "Some of your changes to Team links did not reach your team. Check the list and make them again.", "warn");
    void r.discardUnsent().catch(() => {});
  }

  // ---------------------------------------------------------------- changing the list
  add(target: LinkTarget, title: string): Promise<Said> {
    return this.change(async (r, { name }) => {
      const list = readLinks(r.entries());
      if (list.length >= LINKS_MAX) return `Team links holds ${LINKS_MAX} links. Remove one you no longer need first.`;
      const value: LinkValue = { ...target, ...newTitle(title, name), pos: endPos(list) };
      await r.update(linkId(uid("l")), value, { ifSeq: 0 });
      this.tidy(r);
    });
  }

  /** `seq`: the title entry this person was looking at. A title somebody gave it since is not written over unseen. */
  rename(key: string, title: string, seq: number): Promise<Said> {
    return this.change(async (r, { name }) => {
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
    return this.change(async (r, { name }) => {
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
    return this.change(async (r, { name }) => {
      this.removed.value = null;
      const { back: _, ...value } = gone.value;
      try { await r.update(linkId(gone.key), { ...value, name: newTitle(value.title, name).name, back: true }, { ifSeq: 0 }); }
      catch (e) { if (codeOf(e) === "collab_conflict") return; this.removed.value = gone; throw e; }
    });
  }

  /** With a change of the person's own, clear what is left of links removed long ago, so the room does not grow for ever. */
  private tidy(r: Room<LinksValue>): void {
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
