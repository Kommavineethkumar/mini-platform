import type { SnoozeRepeat } from "./snoozeRepeat";

export type SidebarEntryKind = "tab" | "task" | "session" | "chat" | "run" | "item";

export interface SidebarEntry {
  /** Unique within the app. */
  id: string;
  kind: SidebarEntryKind;
  title: string;
  subtitle?: string;
  /** Pinned tab: the site's colour as `#rrggbb`, drawn as a soft tint and thin ring on the selected tile. Anything else is dropped; hidden on private rows. */
  accent?: string;
  /** The Browser: the engine that draws this tab, only when it is not the one new tabs open in. Drawn as a dot while open tabs use two engines, and named in the row's tooltip. */
  badge?: string;
  /** Mounted view instance that owns this entry. */
  ownerInstance?: string;
  /** `data:` URL (SVG/PNG, ≤ 8 KB) or a path inside the app's package. */
  icon?: string;
  /** The same icon as it moves: a `data:` GIF, PNG, WebP or SVG, ≤ 48 KB. Mini plays it in place of `icon` on the selected row and
   * draws `icon` everywhere else, and always with motion reduced, so give both, and only on the row in front. */
  iconMotion?: string;
  /** Tabs: the page URL (shown as the domain). */
  url?: string;
  /** Arc folder / Stacks pile. */
  group?: { id: string; title: string; color?: string };
  /** Opener (lineage); agent tabs nest under their chat. */
  parentId?: string;
  /**
   * Where this entry came from (Kin): at most 3 links, newest first, the opener first when there is one. Ids only. Never
   * published for a private row. Additive: a shell without Kin ignores it. See `checkEntryKin`.
   */
  from?: KinLink[];
  pinned?: boolean;
  /** The app put it away for good, as an archived session (added 2026-12-26, additive): the sidebar and the home page leave the row out, and
   * Mini's search still finds it. The open row shows whatever this says. Never put on a row that needs the person. */
  archived?: boolean;
  /** Milliseconds. Day places entries on its time spine. */
  openedAt?: number;
  lastActiveAt?: number;
  /** Hidden until then; Day's "Later" section. */
  snoozedUntil?: number;
  /** The row comes back again and again at a time of the day (`at`, `HH:MM`), on `days` (0 is Sunday; none: every day) or once a month on `monthDay`. Never kept on a redacted row. Absent: it does not repeat. */
  snoozeRepeat?: SnoozeRepeat;
  /** The snoozed row comes back when its page changes; `latest`: at `snoozedUntil` at the latest, by the person's own choice. */
  snoozeChange?: { latest: boolean };
  /** When what the row stands for takes place (a live session, a meeting): Unix milliseconds, `end` after `start`. Mini says it in
   * words that stay true while the app is closed ("On now, 12 min left", "In 5 min"), so the app's own words leave it out.
   * Never kept on a redacted row. Absent: no set time. */
  time?: { start: number; end: number };
  /** What the thing came to, in the app's words: `line` is one short line ("3 decided, 5 actions", cut to 120 characters), `points` at
   * most 12 of what was decided or is to be done, one line each (cut to 160). It is not drawn on the row: Mini's search finds a session
   * by it and shows it, and the home page says the line, also while the app is closed. Never kept on a redacted row. */
  about?: { line?: string; points?: string[] };
  /** `asks` (added 2026-12-16, additive): the agent in this row waits on the person's answer, as opposed to `unread` alone,
   * which also covers a turn that ended while nobody looked. Absent: the app does not say. */
  state?: { active?: boolean; loading?: boolean; audible?: boolean; sharing?: boolean; agent?: boolean; unread?: boolean; asks?: boolean; badge?: number | string };
  /** `data:` URL ≤ 64 KB (Stacks piles). */
  thumbnail?: string;
  /** A live mini-chart on the row: 2 to 60 numbers (not negative); the top of the box is `max` (default the largest). */
  spark?: { values: number[]; max?: number; tint?: "accent" | "ok" | "warn" | "danger"; label?: string };
  /** Publish a stable order on tab rows to keep them in app order as focus moves.
   * When the automatic Thread lens selects Tabs, Mini gives the focused app a compact sidebar
   * with a Workspace toggle. An explicit lens choice takes precedence. */
  order?: number;
  /** `true`: this row holds private data and is shown as a neutral placeholder while Mini is locked or Presenting. `false`: it may show. Absent: follows the app's `shell.sidebar` `privacy` declaration (`private` or nothing = public). */
  private?: boolean;
  /** Context menu items; picking one sends `sidebar.action {id, action}`. `hint` (added 2026-12-18, additive): the key the app
   * already binds to the row, as text of at most 24 characters (for example "⌘D"); the menu draws it beside the label and
   * never acts on it. Blank or not text: dropped. */
  actions?: { id: string; label: string; destructive?: boolean; hint?: string }[];
}

// ---------------------------------------------------------------- Kin (ROOMS-SPEC.md 3.8; contract cases: sdk/js/contract/sidebar-kin.cases.json)

/**
 * How an entry is related to the entry it came from. `opened`: a tab opened from another tab (Browser). `found`: a page an
 * Agent run found or a file it changed (`appId` names the Agent). `made`: something an Agent run created, a file or a note
 * (`appId` names the Agent). `cites`: a note that cites a tab (Notes). `forked`: a copy Passing paper's Copy made
 * (`view.duplicate`), naming the item it was copied from in the same app. Newer relations a host does not know are dropped,
 * never refused, so an app may publish them before every host knows them.
 */
export type KinRel = "opened" | "found" | "made" | "cites" | "forked";
export const KIN_RELS: readonly KinRel[] = ["opened", "found", "made", "cites", "forked"];
/** At most this many links on one entry; more are cut, newest (first) kept. */
export const MAX_KIN_LINKS = 3;
const MAX_KIN_ID = 200;

/** A `cites` link's `page`, in bytes, at most (`MAX_KIN_PAGE` in crates/mini-host/src/sidebar.rs). */
export const MAX_KIN_PAGE = 2048;

/**
 * One inbound link: this entry came from the entry `id`. Ids only: never the other entry's title.
 * `appId` is the app that published the other entry; absent means the same app as this one.
 * `page` (a `cites` link only): the web page the other entry showed when this one cited it, as origin and path (no query or
 * fragment), so a reader can tell whether a tab still shows that page. Checked by `kinCitedPage`; dropped on any other relation.
 */
export interface KinLink { rel: KinRel; id: string; appId?: string; page?: string }

export type KinCheck = { ok: true; from?: KinLink[] } | { ok: false; error: string };

const kinObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const utf8 = (s: string) => new TextEncoder().encode(s).length;
/**
 * White space as the host trims it (Rust's `char::is_whitespace`, Unicode White_Space). Not the same as JavaScript's `trim`:
 * it includes U+0085 (next line) and leaves out U+FEFF (byte order mark), which the host trims from link ids on its own.
 */
const HOST_WS = "\\t\\n\\v\\f\\r \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const TRIM_ENTRY_ID = new RegExp(`^[${HOST_WS}]+|[${HOST_WS}]+$`, "g");
const TRIM_KIN_ID = new RegExp(`^[${HOST_WS}\\ufeff]+|[${HOST_WS}\\ufeff]+$`, "g");
/** The host's id rule: 1 to 200 bytes once trimmed (white space and byte order marks), no control characters. */
function kinId(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(TRIM_KIN_ID, "");
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  return s && utf8(s) <= MAX_KIN_ID && !/[\u0000-\u001f\u007f-\u009f]/.test(s) ? s : null;
}

const HOST_WS_ANY = new RegExp(`[${HOST_WS}]`);
/**
 * The page a `cites` link may carry, as the host keeps it (`kin_page` in crates/mini-host/src/sidebar.rs): a text with no
 * white space or control characters; any query or fragment is cut off (from the first `?` or `#`); then it must start
 * `http://` or `https://` (any case), name a host with no user info (no `@` before the path), and be at most 2048 bytes.
 * Anything else is no page (null): the link is kept without it, never refused.
 */
export function kinCitedPage(v: unknown): string | null {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  if (typeof v !== "string" || HOST_WS_ANY.test(v) || /[\u0000-\u001f\u007f-\u009f]/.test(v)) return null;
  const cut = v.search(/[?#]/);
  const s = cut < 0 ? v : v.slice(0, cut);
  const scheme = /^https?:\/\//i.exec(s);
  if (!scheme) return null;
  const rest = s.slice(scheme[0].length);
  const slash = rest.indexOf("/");
  const host = slash < 0 ? rest : rest.slice(0, slash);
  return host && !host.includes("@") && utf8(s) <= MAX_KIN_PAGE ? s : null;
}

/**
 * The `from` of one published entry, as the host keeps it. Absent or null: none. A wrong shape is refused (`invalid_input`);
 * an unknown `rel`, a link to the entry itself and a repeated link are dropped; more than 3 are cut to the first 3. A `cites`
 * link keeps a valid `page` (`kinCitedPage`; the first of repeated links wins), any other relation none. An entry marked
 * `private: true` keeps no `from` at all. A list that ends up empty is left out.
 */
export function checkEntryKin(entry: unknown): KinCheck {
  if (!kinObj(entry)) return { ok: false, error: "entry must be an object" };
  const v = entry.from;
  if (v === undefined || v === null) return { ok: true };
  if (!Array.isArray(v)) return { ok: false, error: "from must be a list of links" };
  // The entry's own id, trimmed as the host trims it (`str::trim`: no byte order mark), for spotting a link to itself.
  const self = typeof entry.id === "string" ? entry.id.replace(TRIM_ENTRY_ID, "") : "";
  const out: KinLink[] = [];
  const seen = new Set<string>();
  for (const k of v) {
    if (!kinObj(k)) return { ok: false, error: "each from link must be an object" };
    if (typeof k.rel !== "string") return { ok: false, error: "from.rel must be a text" };
    const id = kinId(k.id);
    if (!id) return { ok: false, error: `from.id must be 1–${MAX_KIN_ID} characters` };
    let appId: string | undefined;
    if (k.appId !== undefined && k.appId !== null) {
      const a = kinId(k.appId);
      if (!a) return { ok: false, error: `from.appId must be 1–${MAX_KIN_ID} characters` };
      appId = a;
    }
    if (!KIN_RELS.includes(k.rel as KinRel)) continue;
    if (id === self && appId === undefined) continue;
    const key = `${k.rel}\u001f${appId ?? ""}\u001f${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const link: KinLink = appId === undefined ? { rel: k.rel as KinRel, id } : { rel: k.rel as KinRel, id, appId };
    const page = k.rel === "cites" ? kinCitedPage(k.page) : null;
    if (page) link.page = page;
    out.push(link);
  }
  if (entry.private === true) return { ok: true };
  const from = out.slice(0, MAX_KIN_LINKS);
  return from.length ? { ok: true, from } : { ok: true };
}

// ---------------------------------------------------------------- Kin across apps: where a hand-off came from

/**
 * The field of a hand-off that names where it came from: the sending app's own sidebar entry id (a tab, a chat), in an
 * `open.file` intent's data or in `openView` params. Optional and additive: an app that does not know it sends nothing.
 * The sender names only the id. Who sent it comes from Mini, never from the sender: the host stamps an intent's `from`,
 * and the shell turns `openView` params' `kinFrom` into `{ id, appId }` with the calling app's id (`stampKinSource`).
 */
export const KIN_SOURCE_FIELD = "kinFrom";

const rec = (v: unknown): Record<string, unknown> | null => (kinObj(v) ? v : null);
const without = (o: Record<string, unknown>, key: string): Record<string, unknown> => {
  const out = { ...o };
  delete out[key];
  return out;
};

/**
 * The shell's half, for `openView` params from an app frame: a `kinFrom` id becomes `{ id, appId }` with the calling app's
 * id (whatever app the params claimed), a bad one is taken out, and an intent-shaped hand-off (`{ intent, data, from }`)
 * that claims another sender keeps no `data.kinFrom`. The same value comes back when nothing changes.
 */
export function stampKinSource(params: unknown, callerAppId: string): unknown {
  const p = rec(params);
  if (!p) return params;
  let out: Record<string, unknown> = p;
  if (KIN_SOURCE_FIELD in p) {
    const raw = p[KIN_SOURCE_FIELD];
    const id = kinId(typeof raw === "string" ? raw : rec(raw)?.id);
    const app = kinId(callerAppId);
    out = id && app ? { ...p, [KIN_SOURCE_FIELD]: { id, appId: app } } : without(p, KIN_SOURCE_FIELD);
  }
  const data = rec(out.data);
  if (typeof out.intent === "string" && data && KIN_SOURCE_FIELD in data && out.from !== callerAppId) {
    out = { ...out, data: without(data, KIN_SOURCE_FIELD) };
  }
  return out;
}

/**
 * The receiving app's half: the link a hand-off carries, as `opened` from the sender's entry, or null. Read from an intent
 * (`{ intent, data: { kinFrom }, from }`, `from` stamped by the host) or from stamped view params (`{ kinFrom: { id, appId } }`).
 * A bare id with no sender is not a link: the receiver cannot tell whose entry it names.
 */
export function kinSourceOf(params: unknown): KinLink | null {
  const p = rec(params);
  if (!p) return null;
  const data = rec(p.data);
  if (typeof p.intent === "string" && data && KIN_SOURCE_FIELD in data) {
    const id = kinId(data[KIN_SOURCE_FIELD]), appId = kinId(p.from);
    return id && appId ? { rel: "opened", id, appId } : null;
  }
  const s = rec(p[KIN_SOURCE_FIELD]);
  const id = kinId(s?.id), appId = kinId(s?.appId);
  return id && appId ? { rel: "opened", id, appId } : null;
}
