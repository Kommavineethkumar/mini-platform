// Shared items: an app says which item its view shows, and Mini gives that item who else has it open, a discussion with @mentions
// and handing it to a teammate (CONTRACT § 5, "Shared items"; docs/design/collaboration-framework.md § Shared items).
//
//   mini.shared.onOpen((key) => openBoard(key));                    // a teammate's link to an item, from Mini
//   mini.shared.show({ key: board.id, title: board.name });         // this view shows it now; null for none
//
//   mini.shared.did("added 3 tasks");                               // optional: the person changed it, for "What changed"
//   mini.shared.gone?.(board.id);                                   // the person stopped sharing it: Mini lets go of its name
//
// The first two are all an app has to do. Name only what the rest of the workspace can open too: the title is seen by all of them.
// A key that arrives in `onOpen` was sent by a teammate, so look it up as you would anything typed by somebody else.
import {
  NO_SHARED_INFO, parseDid, parseRecordSet, parseSharedInfo, parseSharedItem, parseSharedKey, parseShownItem,
  type RecordFields, type RecordSet, type SharedAsk, type SharedInfo, type SharedItem, type ShownItem,
} from "@mini/types/sharedItem";
import { parsePickedItem, pickTitle, type PickedItem } from "@mini/types/sharedPick";
import { type Looked, parseLooked, parseRecordCard, RECORD_LIMITS, type RecordCard, type RecordRef } from "@mini/types/recordCard";
import type { Context } from "@mini/types";

export { SHARED_KEY_MAX, SHARED_PARAM, SHARED_TITLE_MAX, type SharedInfo, type SharedItem, type ShownItem } from "@mini/types/sharedItem";

export type { PickedItem } from "@mini/types/sharedPick";

export interface MiniShared {
  /**
   * This view shows `item` now, or no shared item (`null`). Safe to call on every render: it is sent only when it changed.
   * Mini shows the faces of who else has it open in the view's header; add `ownPresence: true` while the app draws them itself.
   * With `discussion: false` teammates see who has it open and can go there, and Mini offers no discussion or hand-over of its
   * own: for an app that already has one place to talk about the whole item.
   */
  show(item: ShownItem | null): void;
  /**
   * This view shows an item that can be linked to items of other apps, or none (`null`). Mini then offers "Linked items" for it, to this
   * person alone. For their own bill, note or event the key is `mineKey(id)`; for one the team shares, the key `show` has. Naming it here
   * tells nobody else of it. The app must answer `linked.items` (developer/linked-items.md).
   */
  linkable(item: SharedItem | null): void;
  /**
   * Open "Linked items" for the item `linkable` named, for a button of the app's own. `add` goes straight to the search for one more.
   * What it is linked to, and what is chosen there, is between the person and Mini: the app hears nothing of it. Nothing happens while no
   * item is named or this view is hidden, and in an older Mini.
   */
  showLinked(o?: { add?: boolean }): void;
  /**
   * Show the item `key` names: called when the view was opened for it and on every later hand-off. It may be gone, or not be the
   * person's to see; say so in the app then. Returns the stop function.
   */
  onOpen(fn: (key: string) => unknown): () => void;
  /** Open the item's discussion beside the app. Nothing happens while `info().available` is false. */
  discuss(): void;
  /** Open "Hand to a teammate" for the item. Nothing happens while `info().available` is false. */
  handOver(): void;
  /**
   * Open an item in the app it belongs to, by the key that app named it with: the app gets that key in `onOpen` and nothing else.
   * `context` is the workspace or project it is in, when that may be another one. For another app's item this app needs
   * `shell.views`; Mini tells the person when the app is not there. False when `key` is no key.
   */
  openItem(o: { app: string; key: string; context?: Context }): boolean;
  /**
   * The person changed the item this view shows. Mini lists it for the team under "What changed", after their name: `words` go on
   * from it ("added 3 tasks"), in plain words, at most 60 characters; without them it reads "changed it". Everyone in the
   * workspace or project can read them, so say what was done and not what is in it. Call it once a change is made by hand and
   * saved, never for what a teammate, an agent or a sync did. Calls close together become one line. Nothing is sent when no
   * item is on show, and Mini leaves it out where the person may only look or keeps what they have open to themselves.
   *
   * `item`: for a change made without opening the item, like a button on its row in a list. The same rule as for `show`: only one
   * that the rest of the workspace can open too. It does not become the item on show.
   */
  did(words?: string, item?: SharedItem): void;
  /**
   * The person took back something of their own: "Stop sharing", "Make private", moved to their own things. Call it once it is saved,
   * with the key the item had. Mini takes its name out of what it keeps for the team: everyone's lines about it under "What changed", its
   * place on the team shelf and the title of its discussion. The person's own line then says that they stopped sharing something, and
   * not what. Shared again (Undo), say `did` as for any share.
   *
   * Not for deleting a thing the team has together, which stays named in the list. An older Mini has no such call:
   * `mini.shared.gone?.(key)`.
   */
  gone(key: string): void;
  /**
   * The person chooses one of the team's items, from any app, in a list Mini draws over this one: what has an open discussion, is on the
   * team shelf, or is open at a teammate or here. Call it from a press on a button of yours:
   *
   *   const item = await mini.shared.pick({ title: "Link a team item" });
   *   if (item) insert(item.link);
   *
   * `title` is what stands over the list. Null when the person closed it, when it was not asked by a press in this view, and while
   * another such list is open. Only items of the workspace or project this view works in are listed, and the app learns only of the
   * chosen one. Never rejects.
   */
  pick(o?: { title?: string }): Promise<PickedItem | null>;
  /**
   * For Mini's own apps: change fields of a record that a made app shares with the workspace, as the person (docs/design/made-app-links.md).
   * `key` is the record's (`record:<table>:<id>`). Each field must be one the app declares, of its kind; null empties one. With `expect`,
   * only while the record still says that. Set `was` to take it back. Any other app is refused. Never rejects.
   */
  set(o: { app: string; key: string; fields: RecordFields; expect?: RecordFields }): Promise<RecordSet>;
  /**
   * For Mini's own apps: how records that made apps share with the workspace are now, for a card (docs/design/made-app-links.md): name, kind,
   * status with what this person may change it to, and a date or two. At most `RECORD_LIMITS.look` at once. Mini reads them as the person,
   * and tells `onRecords` when one was changed after that. Null when Mini did not answer, or this app may not ask. Never rejects.
   */
  look(items: readonly RecordRef[]): Promise<Looked[] | null>;
  /** For Mini's own apps: such records by a few words of their names, or the ones changed last for "". `missed`: some app's could not be read. Null as for `look`. */
  find(o: { query: string; limit?: number }): Promise<{ records: RecordCard[]; missed: boolean } | null>;
  /** `cb` when a record of a table that `look` was asked about was changed by anyone; without `keys`, any of them may have been. Returns the stop function. */
  onRecords(cb: (changed: { app?: string; keys?: readonly string[] }) => void): () => void;
  /** The last thing Mini said about the item this view shows. */
  info(): SharedInfo;
  /** `cb(info)` now and whenever it changes, for a count beside the app's own button, or how many others are `here`. Returns the stop function. */
  onInfo(cb: (info: SharedInfo) => void): () => void;
}

export interface SharedHost {
  /** Posts to the shell; false while there is no shell to hear it yet. */
  post(type: string, payload: Record<string, unknown>): boolean;
  /** Asks the shell and waits for its answer; rejects when none comes. */
  request?(type: string, payload: Record<string, unknown>, timeoutMs: number): Promise<Record<string, unknown>>;
}

/** Choosing has no hurry: this only ends the wait on a Mini that does not know the question. */
const PICK_WAIT_MS = 10 * 60_000;
const SET_WAIT_MS = 20_000;

export interface SharedRuntime {
  api: MiniShared;
  /** `shared.info` from the shell. */
  heard(raw: unknown): void;
  /** `shared.changed` from the shell. */
  changed(raw: unknown): void;
  /** The shell answered `hello`: it knows nothing of this document yet. */
  connected(): void;
  /** Mini asks this view to show an item. Kept, the newest one, until the app listens. */
  open(key: string): void;
}

export function makeShared(host: SharedHost): SharedRuntime {
  let item: ShownItem | null = null;
  let sent = "null";
  let links: SharedItem | null = null, linksSent = "null";
  let info: SharedInfo = NO_SHARED_INFO;
  let waiting: string | null = null;
  const subs = new Set<(info: SharedInfo) => void>();
  const openers = new Set<(key: string) => unknown>();
  const heardBy = new Set<Parameters<MiniShared["onRecords"]>[0]>();

  const say = () => {
    const next = JSON.stringify(item);
    if (next !== sent && host.post("shared.show", { item })) sent = next;
  };
  const sayLinks = () => {
    const next = JSON.stringify(links);
    if (next !== linksSent && host.post("shared.linkable", { item: links })) linksSent = next;
  };
  const tell = (cb: (info: SharedInfo) => void) => { try { cb(info); } catch (e) { console.error("[mini] shared.onInfo listener failed", e); } };
  const run = (fn: (key: string) => unknown, key: string) => { void (async () => fn(key))().catch((e) => console.error("[mini] shared.onOpen listener failed", e)); };
  const setInfo = (next: SharedInfo) => {
    if (JSON.stringify(next) === JSON.stringify(info)) return;
    info = next;
    for (const cb of [...subs]) tell(cb);
  };
  const ask = (act: SharedAsk) => { if (info.available && item) host.post("shared.ask", { act }); };

  return {
    api: {
      show(next) {
        const clean = next === null ? null : parseShownItem(next);
        if (next !== null && !clean) console.warn("[mini] shared.show: left out (needs a key of 1 to 120 characters and a title)");
        // Until Mini answers for the new item, what it said about the last one does not hold.
        if (clean?.key !== item?.key) setInfo(NO_SHARED_INFO);
        item = clean;
        say();
      },
      linkable(next) {
        const clean = next === null ? null : parseSharedItem(next);
        if (next !== null && !clean) console.warn("[mini] shared.linkable: left out (needs a key of 1 to 120 characters and a title)");
        links = clean;
        sayLinks();
      },
      showLinked(o) { if (links) host.post("shared.linked", o?.add ? { add: true } : {}); },
      onOpen(fn) {
        openers.add(fn);
        if (waiting !== null) { const key = waiting; waiting = null; run(fn, key); }
        return () => { openers.delete(fn); };
      },
      discuss: () => ask("discuss"),
      handOver: () => ask("handOver"),
      openItem({ app, key, context }) {
        const clean = parseSharedKey(key);
        return clean !== null && host.post("shared.open", { app, key: clean, ...(context ? { context } : {}) });
      },
      did(words, named) {
        const said = parseDid(words), other = named === undefined ? null : parseSharedItem(named);
        // One that cannot be named is left out, not told about the item on show.
        if (named === undefined ? item : other) host.post("shared.did", { ...(said ? { words: said } : {}), ...(other ? { item: other } : {}) });
      },
      gone(key) {
        const clean = parseSharedKey(key);
        if (clean !== null) host.post("shared.gone", { key: clean });
      },
      async pick(o) {
        const title = pickTitle(o?.title);
        const answer = await host.request?.("shared.pick", title ? { title } : {}, PICK_WAIT_MS).catch(() => null);
        return parsePickedItem(answer?.item);
      },
      async set({ app, key, fields, expect }) {
        const answer = await host.request?.("shared.set", { app, key, fields, ...(expect ? { expect } : {}) }, SET_WAIT_MS).catch(() => null);
        return parseRecordSet(answer) ?? { ok: false, why: "Mini did not answer. Try again." };
      },
      async look(items) {
        const answer = items.length ? await host.request?.("shared.look", { items }, SET_WAIT_MS).catch(() => null) : { looked: [] };
        return parseLooked(answer?.looked);
      },
      async find({ query, limit = RECORD_LIMITS.found }) {
        const answer = await host.request?.("shared.find", { query: query.slice(0, RECORD_LIMITS.query), limit }, SET_WAIT_MS).catch(() => null), found = answer?.found as { records?: unknown; missed?: unknown } | null | undefined;
        return found && Array.isArray(found.records) ? { records: found.records.flatMap((r) => parseRecordCard(r) ?? []), missed: found.missed === true } : null;
      },
      onRecords(cb) { heardBy.add(cb); return () => { heardBy.delete(cb); }; },
      info: () => info,
      onInfo(cb) { subs.add(cb); tell(cb); return () => { subs.delete(cb); }; },
    },
    heard(raw) {
      // Said for another item, before the shell heard of this one.
      const key = (raw as { key?: unknown } | null)?.key;
      if (item && key === item.key) setInfo(parseSharedInfo(raw));
    },
    changed(raw) {
      const { app, keys } = (raw ?? {}) as { app?: unknown; keys?: unknown };
      const said = typeof app === "string" ? { app, ...(Array.isArray(keys) ? { keys: keys.filter((k): k is string => typeof k === "string") } : {}) } : {};
      for (const cb of [...heardBy]) try { cb(said); } catch (e) { console.error("[mini] shared.onRecords listener failed", e); }
    },
    connected() { sent = "null"; linksSent = "null"; say(); sayLinks(); },
    open(key) { if (openers.size) for (const fn of [...openers]) run(fn, key); else waiting = key; },
  };
}
