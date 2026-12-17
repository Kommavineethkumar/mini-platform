// Open tabs from a file the person picked: Arc's StorableSidebar.json, a tab-list JSON (an extension's export, or Chrome's own
// tab objects), or a plain list of addresses. Pure text in, plain data out: nothing here opens, loads or sends anything.
// The Arc shape is read leniently (it is not a published format): every unexpected key is skipped, and a file that does not
// look like any of the three is simply "not recognised". Chrome's binary session files are not read.
import { bookmarkUrlKey } from "./bookmarks";
import { safeBookmarkUrl } from "./bookmarkImport";

export interface ImportedTab { url: string; title: string; pinned: boolean }

export interface TabImport {
  /** The tabs that can be opened: web addresses only, each once, not already open. */
  tabs: ImportedTab[];
  /** Addresses the file holds before anything was left out. */
  found: number;
  skipped: { unsafe: number; duplicate: number; overCap: number };
  recognized: boolean;
  kind: "arc" | "list" | "text" | "none";
}

/** How many tabs one import opens, pinned ones first. */
export const TAB_IMPORT_MAX = 200;
const MAX_INPUT = 8 * 1024 * 1024;
const MAX_TITLE = 300;
const MAX_DEPTH = 64;

type Rec = { readonly [k: string]: unknown };
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const own = (o: Rec, k: string): unknown => Object.getOwnPropertyDescriptor(o, k)?.value;
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const arr = (v: unknown): readonly unknown[] => (Array.isArray(v) ? v : []);
const pick = (v: unknown, ...path: string[]): unknown => {
  let cur = v;
  for (const k of path) { if (!isRec(cur)) return undefined; cur = own(cur, k); }
  return cur;
};

/** Control characters and the invisible text-direction marks that can make a title read as another address. */
const isControl = (c: number) => c < 0x20 || (c >= 0x7f && c <= 0x9f) || (c >= 0x200b && c <= 0x200f) || (c >= 0x2028 && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069) || c === 0xfeff;

function cleanTitle(raw: unknown): string {
  const t = Array.from(typeof raw === "string" ? raw : "").filter((ch) => !isControl(ch.codePointAt(0) ?? 0)).join("").trim();
  if (t.length <= MAX_TITLE) return t;
  const cut = t.slice(0, MAX_TITLE);
  return /[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut;
}

interface Raw { url: string; title: string; pinned: boolean }
interface Read { raws: Raw[]; kind: "arc" | "list" | "text" }

/** Arc keeps tabs as items whose `parentID` leads up to a Favorites, Pinned or Unpinned container. */
function readArc(value: unknown): Read | null {
  const containers = pick(value, "sidebar", "containers");
  if (!Array.isArray(containers)) return null;
  const items = new Map<string, Rec>();
  const kinds = new Map<string, boolean>(); // container id -> pinned?
  for (const c of containers) {
    if (!isRec(c)) continue;
    for (const it of arr(own(c, "items"))) {
      const id = isRec(it) ? str(own(it, "id")) : undefined;
      if (id !== undefined && isRec(it)) items.set(id, it);
    }
    for (const id of arr(own(c, "topAppsContainerIDs"))) if (typeof id === "string") kinds.set(id, true);
    for (const space of arr(own(c, "spaces"))) {
      const ids = isRec(space) ? arr(own(space, "containerIDs")) : [];
      for (let i = 0; i + 1 < ids.length; i++) {
        const mark = ids[i];
        const id = ids[i + 1];
        if ((mark === "pinned" || mark === "unpinned") && typeof id === "string") kinds.set(id, mark === "pinned");
      }
    }
  }
  const raws: Raw[] = [];
  for (const it of items.values()) {
    const url = str(pick(it, "data", "tab", "savedURL"));
    if (url === undefined) continue;
    const seen = new Set<string>();
    let at = str(own(it, "parentID"));
    let pinned: boolean | undefined;
    for (let depth = 0; at !== undefined && depth < MAX_DEPTH && !seen.has(at); depth++) {
      seen.add(at);
      const kind = kinds.get(at);
      if (kind !== undefined) { pinned = kind; break; }
      const up = items.get(at);
      at = up ? str(own(up, "parentID")) : undefined;
    }
    if (pinned === undefined) continue;
    raws.push({ url, title: cleanTitle(pick(it, "data", "tab", "savedTitle") ?? own(it, "title")), pinned });
  }
  return { raws, kind: "arc" };
}

/** An array of `{ url, title?, pinned? }`, or an object holding `tabs` or `windows[].tabs`. */
function readList(value: unknown): Read | null {
  const lists: unknown[] = [];
  if (Array.isArray(value)) lists.push(value);
  else if (isRec(value)) {
    const direct = own(value, "tabs");
    if (Array.isArray(direct)) lists.push(direct);
    for (const w of arr(own(value, "windows"))) if (isRec(w) && Array.isArray(own(w, "tabs"))) lists.push(own(w, "tabs"));
  }
  const raws: Raw[] = [];
  let recognized = false;
  for (const list of lists) {
    for (const t of arr(list)) {
      const url = isRec(t) ? str(own(t, "url")) : undefined;
      if (url === undefined || !isRec(t)) continue;
      recognized = true;
      raws.push({ url, title: cleanTitle(own(t, "title")), pinned: own(t, "pinned") === true });
    }
  }
  return recognized ? { raws, kind: "list" } : null;
}

const ADDRESS = /^(?:[a-z][a-z0-9+.-]*:\/\/|(?:javascript|data|file|about|mailto|chrome|arc|view-source):)\S/i;

/** One address per line, as `address`, `address | title` or `address title`. Blank lines and `#` lines are ignored. */
function readLines(text: string): Read | null {
  const raws: Raw[] = [];
  let lines = 0;
  for (const line of text.split(/\r\n|\r|\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    lines++;
    const bar = t.indexOf("|");
    const head = bar >= 0 ? t.slice(0, bar).trim() : t;
    const space = bar >= 0 ? -1 : head.search(/\s/);
    const url = space > 0 ? head.slice(0, space) : head;
    if (!ADDRESS.test(url)) continue;
    const title = bar >= 0 ? t.slice(bar + 1) : space > 0 ? head.slice(space) : "";
    raws.push({ url, title: cleanTitle(title), pinned: false });
  }
  return raws.length > 0 && raws.length * 2 >= lines ? { raws, kind: "text" } : null;
}

const none = (): TabImport => ({ tabs: [], found: 0, skipped: { unsafe: 0, duplicate: 0, overCap: 0 }, recognized: false, kind: "none" });

/** Read what a file holds. Never throws; a file that is none of the known shapes is `recognized: false`. */
export function parseTabFile(text: string, opts: { existing?: Iterable<string>; max?: number } = {}): TabImport {
  try {
    if (typeof text !== "string" || text.length > MAX_INPUT) return none();
    const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    const head = src.trimStart()[0];
    let read: Read | null = null;
    if (head === "{" || head === "[") {
      let json: unknown;
      try { json = JSON.parse(src); } catch { return none(); }
      read = readArc(json) ?? readList(json);
    } else {
      read = readLines(src);
    }
    if (!read) return none();
    const open = new Set<string>();
    for (const u of opts.existing ?? []) open.add(bookmarkUrlKey(u));
    const out: ImportedTab[] = [];
    const at = new Map<string, number>();
    const skipped = { unsafe: 0, duplicate: 0, overCap: 0 };
    for (const r of read.raws) {
      const url = safeBookmarkUrl(r.url);
      if (!url) { skipped.unsafe++; continue; }
      const key = bookmarkUrlKey(url);
      if (open.has(key)) { skipped.duplicate++; continue; }
      const prev = at.get(key);
      if (prev !== undefined) {
        skipped.duplicate++;
        const was = out[prev];
        if (was && r.pinned && !was.pinned) out[prev] = { url, title: r.title || was.title, pinned: true };
        continue;
      }
      at.set(key, out.length);
      out.push({ url, title: r.title, pinned: r.pinned });
    }
    const max = opts.max ?? TAB_IMPORT_MAX;
    let tabs = out;
    if (out.length > max) {
      skipped.overCap = out.length - max;
      tabs = [...out.filter((t) => t.pinned), ...out.filter((t) => !t.pinned)].slice(0, max);
    }
    return { tabs, found: read.raws.length, skipped, recognized: true, kind: read.kind };
  } catch {
    return none();
  }
}

/** The tabs the two ticks ask for, pinned first, cut to the cap. `overCap` is how many the cap left out. */
export function selectTabs(imp: TabImport, o: { pinned: boolean; other: boolean; max?: number }): { tabs: ImportedTab[]; overCap: number } {
  const chosen = [
    ...(o.pinned ? imp.tabs.filter((t) => t.pinned) : []),
    ...(o.other ? imp.tabs.filter((t) => !t.pinned) : []),
  ];
  const max = o.max ?? TAB_IMPORT_MAX;
  return { tabs: chosen.slice(0, max), overCap: Math.max(0, chosen.length - max) };
}

const n = (k: number, w: string) => `${k.toLocaleString()} ${w}${k === 1 ? "" : "s"}`;

/** The footer words for the two ticks, like `importChoiceLine` for folders. */
export function tabImportLine(imp: TabImport, pinned: boolean, other: boolean): string {
  const { tabs, overCap } = selectTabs(imp, { pinned, other });
  if (!tabs.length) return "Nothing ticked";
  const pins = tabs.filter((t) => t.pinned).length;
  const parts = [`Opens ${n(tabs.length, "tab")}`];
  if (pins) parts.push(`${pins.toLocaleString()} pinned`);
  if (overCap) parts.push(`${overCap.toLocaleString()} left out (limit ${TAB_IMPORT_MAX})`);
  return parts.join(" · ");
}
