// Open items: what a person has open in an app, one row each in Mini's sidebar (docs/design/open-apps.md, CONTRACT § 3.4).
//
//   const items = openItems({ sidebar: mini.sidebar, instance: mini.view.instance }, {
//     prefix: "pdf:",                         // starts the ids of these rows, so the app's other rows are left alone
//     open: (path) => openPdf(path),          // show it here: this view has nothing open
//     params: (path) => ({ path }),           // what another view of the app is opened with, to show it there
//     close: () => goHome(),                  // the person closed the row of what this view shows
//   });
//   items.show({ key: path, title: "Spec.pdf" });     // this view shows it now
//
// A view shows one item at a time and each item has its own view, so pressing a row never takes the place of something else the
// person has open: a view that shows another item answers `{another: params}` and Mini opens a second view for it. A row stays when
// its view goes away (Mini closed, the view let go to save memory) and opens the item again. Pure but for the sidebar it is given.
import type { SidebarEntry } from "@mini/types";
import type { MiniSidebar } from "./sidebar";

/** Rows kept per workspace; the ones used longest ago go first. */
export const MAX_OPEN_ITEMS = 20;
/** The host's limit on an entry id (crates/mini-host/src/sidebar.rs). */
const MAX_ID_BYTES = 200;
const SETTLE_MS = 120;
/** Says the row is something open, so Mini gives it a × (CONTRACT § 3.4). */
const CLOSE = { id: "close", label: "Close" };

export interface OpenItem {
  /** What the item is, unique in the app and workspace: a path, a page id. It is the row's id, after the prefix. */
  key: string;
  title: string;
  subtitle?: string;
  /** Work goes on in it: the row shows a spinner, and Mini does not let its hidden view go. */
  busy?: boolean;
}

export interface OpenItemsOptions {
  prefix: string;
  /** Show `key` in this view, which has nothing open. `false` when it is not there any more: its row goes. */
  open(key: string): unknown;
  /** The params that open `key` in another view of the app. */
  params(key: string): Record<string, unknown>;
  /** The person closed the row of the item this view shows. `false` keeps it (there are unsaved changes, say). */
  close(key: string): unknown;
  /** May this view take another item though it shows one? Default: no. */
  free?(): boolean;
  /** Is this view taken by something that has no row (a form being filled, say)? Default: no. */
  held?(): boolean;
  /** Answer the plus on the app's row (`create` in the capability): go to where a new item starts, in this view with nothing open. */
  create?(): unknown;
  /** The params of a new, empty view, for the plus while this one shows something. */
  createParams?: Record<string, unknown>;
  max?: number;
}

export interface OpenItemsHost {
  sidebar: Pick<MiniSidebar, "upsert" | "remove" | "list" | "on">;
  /** This view's instance, which the row names as its own. */
  instance?: string;
  now?: () => number;
  settleMs?: number;
}

export interface OpenItems {
  /**
   * This view shows `item` now, or nothing. The one it showed before stays open in the list; with `instead` it is the same place under
   * another name (another folder, a renamed file), so its row becomes this one.
   */
  show(item: OpenItem | null, how?: { instead?: boolean }): void;
  /** The item is gone (deleted): take its row away. */
  forget(key: string): void;
  /** This view shows nothing any more and says nothing of it: the workspace changed, so its rows are another list now. */
  leave(): void;
  /** Say the row again, for a view that is back on screen. */
  again(): void;
  shown(): string | null;
  /** Everything said so far has been sent. For tests. */
  settled(): Promise<void>;
  stop(): void;
}

/** Can `key` be a row of this app? (A path may be longer than an id.) */
export function openItemId(prefix: string, key: string): string | null {
  const id = prefix + key;
  return key && id === id.trim() && new TextEncoder().encode(id).length <= MAX_ID_BYTES && !/\p{Cc}/u.test(id) ? id : null;
}

/** The rows to let go so that at most `max` stay: used longest ago first, never `mine` or one at work. */
export function surplus(rows: readonly SidebarEntry[], prefix: string, mine: string | null, max: number): string[] {
  const own = rows.filter((r) => r.id.startsWith(prefix));
  if (own.length <= max) return [];
  return own.filter((r) => r.id !== mine && !r.state?.loading)
    .sort((a, b) => (a.lastActiveAt ?? 0) - (b.lastActiveAt ?? 0)).slice(0, own.length - max).map((r) => r.id);
}

export function openItems(host: OpenItemsHost, o: OpenItemsOptions): OpenItems {
  const { sidebar } = host, now = host.now ?? Date.now, max = o.max ?? MAX_OPEN_ITEMS;
  let mine: OpenItem | null = null, live = true;
  let openedAt = 0;
  let said = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let line: Promise<unknown> = Promise.resolve();
  const inTurn = (fn: () => Promise<unknown>) => { line = line.then(fn).catch(() => { /* the sidebar is a view: the next change says it again */ }); };
  const idOf = (key: string) => openItemId(o.prefix, key);
  const keyOf = (id: unknown) => (typeof id === "string" && id.startsWith(o.prefix) && id.length > o.prefix.length ? id.slice(o.prefix.length) : null);

  const row = (item: OpenItem, id: string): SidebarEntry => ({
    id, kind: "item", title: item.title, ...(item.subtitle ? { subtitle: item.subtitle } : {}), openedAt, lastActiveAt: now(),
    actions: [CLOSE], state: { active: true, ...(item.busy ? { loading: true } : {}) }, ...(host.instance ? { ownerInstance: host.instance } : {}),
  });
  /** The row of an item no view shows any more. It keeps its words and its place in the list. */
  const release = (id: string) => inTurn(async () => {
    const was = (await sidebar.list()).find((r) => r.id === id);
    // Another view may show it by now.
    if (was && (!was.ownerInstance || was.ownerInstance === host.instance)) await sidebar.upsert([{ ...was, state: {}, ownerInstance: "" }]);
  });
  const send = () => {
    timer = undefined;
    const item = mine, id = item && idOf(item.key);
    if (!live || !item || !id) return;
    const words = JSON.stringify([id, item.title, item.subtitle, !!item.busy]);
    if (words === said) return;
    said = words;
    inTurn(async () => {
      const rows = await sidebar.list();
      const was = rows.find((r) => r.id === id);
      if (was?.openedAt && was.openedAt < openedAt) openedAt = was.openedAt;
      await sidebar.upsert([row(item, id)]);
      const extra = surplus(was ? rows : [...rows, row(item, id)], o.prefix, id, max);
      if (extra.length) await sidebar.remove(extra);
    });
  };
  const soon = () => { clearTimeout(timer); timer = setTimeout(send, host.settleMs ?? SETTLE_MS); };
  const take = (item: OpenItem | null) => { mine = item; said = ""; clearTimeout(timer); timer = undefined; };
  const taken = () => (!!mine && !o.free?.()) || !!o.held?.();
  /** `ours`: only when no other view shows it. */
  const drop = (key: string, ours = false) => {
    const id = idOf(key);
    if (!id) return;
    inTurn(async () => {
      const owner = ours ? (await sidebar.list()).find((r) => r.id === id)?.ownerInstance : undefined;
      if (!owner || owner === host.instance) await sidebar.remove([id]);
    });
  };

  const show: OpenItems["show"] = (item, how) => {
    if (!live) return;
    const before = mine;
    if (before?.key === item?.key) { mine = item; if (item) soon(); return; }
    if (timer) send();
    take(item);
    if (before) {
      if (how?.instead) drop(before.key, true);
      else { const id = idOf(before.key); if (id) release(id); }
    }
    if (!item) return;
    if (!before || !how?.instead) openedAt = now();
    soon();
  };

  const closeRow = async (id: unknown) => {
    const key = keyOf(id);
    if (key === null) return undefined;
    if (mine?.key === key) {
      if ((await o.close(key)) === false) { again(); return { closed: false }; }
      if (mine?.key === key) take(null);
    }
    drop(key);
    return { closed: true };
  };
  const again = () => { said = ""; if (mine) soon(); };

  const offs = [
    sidebar.on("activate", async ({ id }) => {
      const key = keyOf(id);
      if (key === null) return undefined;
      if (mine?.key === key) return { opened: true };
      if (taken()) return { another: o.params(key) };
      const opened = (await o.open(key)) !== false;
      if (!opened) drop(key);
      return { opened };
    }),
    sidebar.on("close", ({ id }) => closeRow(id)),
    sidebar.on("action", ({ id, action }) => (action === CLOSE.id ? closeRow(id) : undefined)),
    ...(o.create ? [sidebar.on("create", async () => {
      if (taken()) return { another: o.createParams ?? {} };
      await o.create?.();
      return { ok: true };
    })] : []),
  ];

  return {
    show,
    forget(key) { if (mine?.key === key) take(null); drop(key); },
    leave() { take(null); },
    again,
    shown: () => mine?.key ?? null,
    async settled() { if (timer) { clearTimeout(timer); send(); } await line; },
    stop() { live = false; clearTimeout(timer); for (const off of offs) off(); },
  };
}

/**
 * Publish the app's other rows (pins, runs, tasks) in place of `sidebar.set`, which would take the open items away: the rows with
 * `prefix` stay as they are.
 */
export async function setRest(sidebar: Pick<MiniSidebar, "upsert" | "remove" | "list">, prefix: string, entries: SidebarEntry[]): Promise<void> {
  const keep = new Set(entries.map((e) => e.id));
  const gone = (await sidebar.list()).filter((r) => !r.id.startsWith(prefix) && !keep.has(r.id)).map((r) => r.id);
  if (gone.length) await sidebar.remove(gone);
  if (entries.length) await sidebar.upsert(entries);
}
