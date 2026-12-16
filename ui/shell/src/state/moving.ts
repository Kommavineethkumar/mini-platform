// Moving day (start.html#moving, ONB-19 and ONB-20): moving in from another browser as labelled boxes. Pure, so every rule
// is unit tested without the page or the host.
//
// The rules:
//   - Each source browser gives boxes: bookmarks, history, passwords and cookies. A bookmarks file gives one box.
//     Until a host reads a browser's profile, that browser's bookmarks box works from a file the person chooses.
//   - Nothing moves without a press: a box only starts moving through pressMoveIn, and only if it is chosen and counted.
//   - Bookmarks and history unpack at once. Passwords move as one sealed box: each login unpacks the first time you visit
//     its site, and only on your yes there; a no keeps it sealed and that site does not ask again.
//   - Cookies never move by default: only the sites you pick bring theirs.
//   - Any box that moved can be undone, and a box left behind can be packed again.
//   - A box Mini cannot read yet stays packed and disabled, with the reason. No counts are made up.

export type SourceId = "file" | "chrome" | "safari" | "firefox";
export type BoxKind = "bookmarks" | "history" | "passwords" | "cookies";
export type BoxState = "packed" | "moving" | "unpacked" | "sealed" | "left";

export interface Source { id: SourceId; name: string; kind: "file" | "browser" }
export const SOURCES: readonly Source[] = [
  { id: "file", name: "Bookmarks file", kind: "file" },
  { id: "chrome", name: "Chrome", kind: "browser" },
  { id: "safari", name: "Safari", kind: "browser" },
  { id: "firefox", name: "Firefox", kind: "browser" },
];
export const sourceOf = (id: SourceId): Source => SOURCES.find((s) => s.id === id) ?? SOURCES[0]!;

export interface Box {
  kind: BoxKind;
  label: string;
  /** How many things are in the box, or null before it is counted. */
  count: number | null;
  /** The word for one thing in the box ("bookmark", "visit", "login", "site"). */
  unit: string;
  state: BoxState;
  /** The person's choice: bring this box or leave it. Cookies follow the picked sites. */
  bring: boolean;
  /** Mini can read this box today. */
  available: boolean;
  /** The box reads a bookmarks file the person chooses (a file source, or a browser whose profile Mini cannot read yet). */
  viaFile: boolean;
  /** Why a box cannot be read yet, in a sentence. */
  why?: string;
  /** Passwords: the sites with a login in the sealed box. Cookies: the sites picked to bring theirs. Host names only. */
  sites: string[];
  /** Passwords: sites whose login was unpacked on a first visit. */
  opened: string[];
  /** Passwords: sites where the person said to leave the login sealed. */
  kept: string[];
  /** The handle whoever moved the box gave back, to undo it. */
  batch?: string;
  /** The last thing that happened to the box, in a sentence. */
  note?: string;
}

export interface Move { source: SourceId; boxes: Box[] }

/** What this Mini can read today. Today no host reads another browser's profile, and Vault has no sealed box. */
export interface Readers {
  /** The Browser app is installed and can import a bookmarks file. */
  bookmarksFile: boolean;
  /** Why the bookmarks file box cannot work, when it cannot. */
  bookmarksWhy?: string;
  /** The host can read this browser's profile (bookmarks, history, cookies). */
  profile: Partial<Record<SourceId, boolean>>;
  /** Vault can hold a sealed box that unpacks per site. */
  sealedBox: boolean;
}
export const NO_READERS: Readers = { bookmarksFile: false, profile: {}, sealedBox: false };

const UNITS: Record<BoxKind, [string, string]> = { bookmarks: ["Bookmarks", "bookmark"], history: ["History", "visit"], passwords: ["Passwords", "login"], cookies: ["Cookies", "site"] };

function box(kind: BoxKind, available: boolean, why?: string, viaFile = false): Box {
  const [label, unit] = UNITS[kind];
  return { kind, label, unit, count: null, state: "packed", bring: kind !== "cookies", available, viaFile: available && viaFile, ...(available || !why ? {} : { why }), sites: [], opened: [], kept: [] };
}

/** A fresh move from `source`: every box packed, bookmarks, history and passwords chosen, cookies left until a site is picked. */
export function newMove(source: SourceId, readers: Readers = NO_READERS): Move {
  const s = sourceOf(source);
  if (s.kind === "file") return { source: s.id, boxes: [box("bookmarks", readers.bookmarksFile, readers.bookmarksWhy ?? "Needs the Browser app. Add it from the Library.", true)] };
  const can = readers.profile[s.id] === true;
  const needs = `Needs Mini's desktop app to read ${s.name}'s profile.`;
  const pw = !can ? (s.id === "safari" ? `Safari keeps logins in iCloud Keychain. ${needs}` : needs)
    : !readers.sealedBox ? "Needs Vault's sealed box, which is not built yet." : undefined;
  return {
    source: s.id,
    // Bookmarks can come from a file today; the rest wait for a host that reads the profile.
    boxes: [can ? box("bookmarks", true) : box("bookmarks", readers.bookmarksFile, readers.bookmarksWhy ?? needs, true), box("history", can, needs), box("passwords", can && readers.sealedBox, pw), box("cookies", can, needs)],
  };
}

const plural = (n: number, w: string) => `${n.toLocaleString("en-US")} ${w}${n === 1 ? "" : "s"}`;
const edit = (m: Move, kind: BoxKind, fn: (b: Box) => Box): Move => {
  let changed = false;
  const boxes = m.boxes.map((b) => { if (b.kind !== kind) return b; const n = fn(b); if (n !== b) changed = true; return n; });
  return changed ? { ...m, boxes } : m;
};
export const boxOf = (m: Move, kind: BoxKind): Box | undefined => m.boxes.find((b) => b.kind === kind);

/** A site as Moving day compares it: the host, lower case, without www. or a port. Null for anything that is not a site. */
export function siteOf(raw: string): string | null {
  let s = raw.trim().toLowerCase();
  if (!s) return null;
  if (s.includes("://")) { try { s = new URL(s).hostname; } catch { return null; } }
  s = s.replace(/^www\./, "").replace(/:\d+$/, "").replace(/\.$/, "");
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s) ? s : null;
}

/** Count a packed box (a dry run, or a profile reader). A count never moves anything. */
export function setCount(m: Move, kind: BoxKind, count: number | null, note?: string): Move {
  return edit(m, kind, (b) => (b.state !== "packed" || !b.available ? b : { ...b, count: count === null ? null : Math.max(0, Math.floor(count)), ...(note === undefined ? {} : { note }) }));
}

/** Passwords: the sites with a login in the box, as a reader lists them (host names only, never a login). */
export function setSealedSites(m: Move, sites: readonly string[]): Move {
  const list = [...new Set(sites.map(siteOf).filter((s): s is string => !!s))];
  return edit(m, "passwords", (b) => (b.state !== "packed" ? b : { ...b, sites: list, count: list.length }));
}

/** Bring a packed box or leave it. Cookies are not switched as a whole: pick the sites instead. */
export function toggleBox(m: Move, kind: BoxKind): Move {
  return edit(m, kind, (b) => (b.state !== "packed" || !b.available || b.kind === "cookies" ? b : { ...b, bring: !b.bring }));
}

/** Cookies: bring this site's own cookies. */
export function pickCookieSite(m: Move, raw: string): Move {
  const site = siteOf(raw);
  if (!site) return m;
  return edit(m, "cookies", (b) => (b.state !== "packed" || !b.available || b.sites.includes(site) ? b : { ...b, sites: [...b.sites, site], bring: true }));
}
export function dropCookieSite(m: Move, raw: string): Move {
  const site = siteOf(raw);
  return edit(m, "cookies", (b) => { if (b.state !== "packed" || !site || !b.sites.includes(site)) return b; const sites = b.sites.filter((s) => s !== site); return { ...b, sites, bring: sites.length > 0 }; });
}

/** Would this box move on the next press? */
export function willMove(b: Box): boolean {
  if (b.state !== "packed" || !b.available || !b.bring) return false;
  if (b.kind === "cookies") return b.sites.length > 0;
  return b.count !== null && b.count > 0;
}
export const plan = (m: Move): Box[] => m.boxes.filter(willMove);
export const moving = (m: Move): boolean => m.boxes.some((b) => b.state === "moving");

/**
 * The press. The chosen, counted boxes start moving; the boxes the person chose to leave are left behind. Boxes Mini
 * cannot read, or that are not counted yet, stay packed. The only way a box starts moving.
 */
export function pressMoveIn(m: Move): Move {
  if (moving(m) || !plan(m).length) return m;
  return { ...m, boxes: m.boxes.map((b) => (willMove(b) ? { ...b, state: "moving", note: undefined } : b.state === "packed" && b.available && !b.bring ? { ...b, state: "left" } : b)) };
}

export type BoxResult = { ok: true; count?: number; batch?: string; note?: string } | { ok: false; note: string };

/** What came back for a moving box. Passwords land sealed; a failure packs the box again with the reason. */
export function finishBox(m: Move, kind: BoxKind, r: BoxResult): Move {
  return edit(m, kind, (b) => {
    if (b.state !== "moving") return b;
    if (!r.ok) return { ...b, state: "packed", note: r.note };
    const { batch: _old, note: _n, ...rest } = b;
    return { ...rest, state: b.kind === "passwords" ? "sealed" : "unpacked", ...(r.count === undefined ? {} : { count: r.count }), ...(r.batch ? { batch: r.batch } : {}), ...(r.note ? { note: r.note } : {}), opened: [], kept: [] };
  });
}

/** Undo a box that moved (back to packed, ready to move again), or pack a box that was left behind. */
export function undoBox(m: Move, kind: BoxKind, note?: string): Move {
  return edit(m, kind, (b) => {
    if (b.state !== "unpacked" && b.state !== "sealed" && b.state !== "left") return b;
    const { batch: _b, note: _n, ...rest } = b;
    return { ...rest, state: "packed", opened: [], kept: [], bring: b.kind === "cookies" ? b.sites.length > 0 : true, ...(note ? { note } : {}) };
  });
}

/** A box that can be undone, and what its button says. */
export function undoable(b: Box): "Undo" | "Pack again" | null {
  return b.state === "unpacked" || b.state === "sealed" ? "Undo" : b.state === "left" ? "Pack again" : null;
}

/** Unpack on visit: the site to ask about on this visit, or null. Only a first visit to a site in the sealed box asks. */
export function visitAsk(m: Move, url: string): string | null {
  const b = boxOf(m, "passwords");
  const site = siteOf(url);
  if (!b || b.state !== "sealed" || !site) return null;
  return b.sites.includes(site) && !b.opened.includes(site) && !b.kept.includes(site) ? site : null;
}

/** The answer on the site: yes unpacks that one login; no keeps it sealed and the site does not ask again. */
export function answerVisit(m: Move, site: string, yes: boolean): Move {
  if (visitAsk(m, site) !== site) return m;
  return edit(m, "passwords", (b) => (yes ? { ...b, opened: [...b.opened, site] } : { ...b, kept: [...b.kept, site] }));
}

/** How many logins are still sealed. */
export const stillSealed = (b: Box): number => Math.max(0, (b.count ?? b.sites.length) - b.opened.length);

/** The words on a box's label. */
export function boxStatus(b: Box): string {
  if (!b.available) return "Can't read yet";
  switch (b.state) {
    case "moving": return "Moving";
    case "unpacked": return "Unpacked";
    case "sealed": return "Sealed, unpacks on visit";
    case "left": return "Left behind";
    default:
      if (b.kind === "cookies") return b.sites.length ? `Bringing ${plural(b.sites.length, "site")}` : "Stay behind";
      if (!b.bring) return "Leaving";
      return b.kind === "passwords" ? "Unpacks on visit" : "Bringing";
  }
}

/** The count line on a box ("412 bookmarks"), or what is known instead. */
export function boxCount(b: Box): string {
  if (b.kind === "cookies") return b.sites.length ? plural(b.sites.length, "site") : "Per site";
  if (b.count === null) return b.available && b.kind === "bookmarks" ? "Choose a file" : "Not counted";
  return plural(b.count, b.unit);
}

/** One sentence on the whole move. */
export function summary(m: Move): string {
  const parts: string[] = [];
  for (const b of m.boxes) {
    const n = b.count ?? 0;
    if (b.state === "unpacked") parts.push(`${plural(n, b.unit)} unpacked`);
    else if (b.state === "sealed") parts.push(`${plural(stillSealed(b), b.unit)} sealed in Vault`);
    else if (b.state === "moving") parts.push(`${b.label} moving`);
    else if (b.state === "left") parts.push(`${b.label.toLowerCase()} left behind`);
  }
  if (parts.length) return `${parts.join(", ")}.`.replace(/^./, (c) => c.toUpperCase());
  const p = plan(m);
  // A file is not a browser: when its box can't be read (no Browser app to unpack into), the box says why; say only that nothing can move.
  if (!p.length) {
    const file = sourceOf(m.source).kind === "file";
    if (!m.boxes.some((b) => b.available)) return file ? "Nothing can move from a file yet." : "Mini can't read this browser yet.";
    // A box that reads a file, ready but with no file yet: the next step is the file, not a choice of boxes.
    if (m.boxes.some((b) => b.viaFile) && m.boxes.every((b) => b.count === null)) return "Choose the file your old browser exported.";
    return "Nothing is chosen to move yet.";
  }
  return `Ready to move ${p.map((b) => (b.kind === "cookies" ? `cookies for ${plural(b.sites.length, "site")}` : plural(b.count ?? 0, b.unit))).join(", ")}. Nothing has moved yet.`;
}

// ---------------------------------------------------------------- stored between visits (counts, states and undo handles)

const STATES: BoxState[] = ["packed", "moving", "unpacked", "sealed", "left"];
const KINDS: BoxKind[] = ["bookmarks", "history", "passwords", "cookies"];
const strs = (v: unknown, max = 500): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, max) : []);

/**
 * Read a stored move back, against what Mini can read now (availability and reasons always come from `readers`, never
 * from storage). A box that was moving when Mini quit is packed again: whether it landed is not known.
 */
export function fromStored(raw: unknown, readers: Readers = NO_READERS): Move | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { source?: unknown; boxes?: unknown };
  if (!SOURCES.some((s) => s.id === r.source) || !Array.isArray(r.boxes)) return null;
  let m = newMove(r.source as SourceId, readers);
  for (const x of r.boxes as unknown[]) {
    if (!x || typeof x !== "object") continue;
    const o = x as Partial<Box>;
    if (!KINDS.includes(o.kind as BoxKind)) continue;
    m = edit(m, o.kind as BoxKind, (b) => {
      const state = STATES.includes(o.state as BoxState) ? (o.state as BoxState) : "packed";
      if (!b.available && state === "packed") return b;
      return {
        ...b,
        state: state === "moving" ? "packed" : state,
        bring: typeof o.bring === "boolean" ? o.bring : b.bring,
        count: typeof o.count === "number" && Number.isFinite(o.count) && o.count >= 0 ? Math.floor(o.count) : null,
        sites: strs(o.sites), opened: strs(o.opened), kept: strs(o.kept),
        ...(typeof o.batch === "string" && o.batch ? { batch: o.batch.slice(0, 80) } : {}),
        ...(typeof o.note === "string" ? { note: o.note.slice(0, 200) } : {}),
      };
    });
  }
  return m;
}

/** What is kept between visits: no reasons (they are worked out again), nothing but counts, states, sites and handles. */
export function toStored(m: Move): unknown {
  return { source: m.source, boxes: m.boxes.map(({ why: _w, available: _a, viaFile: _f, label: _l, unit: _u, ...b }) => b) };
}

// ---------------------------------------------------------------- the bookmarks file a person chooses

/** The one plain line on how to get a bookmarks file out of this browser. Null for a file source (nothing to say). */
export function bookmarksHow(source: SourceId): string | null {
  switch (source) {
    case "chrome": return "In Chrome, open the Bookmark manager, choose the three dots, then Export bookmarks. Choose that file here.";
    case "firefox": return "In Firefox, open Library, choose Import and Backup, then Export Bookmarks to HTML. Choose that file here.";
    case "safari": return "In Safari, choose File, then Export, then Bookmarks. Choose that file here.";
    default: return null;
  }
}

/** The first bytes of a chosen file: a plain message when it is a kind Mini cannot read, null when it may be fine. */
export function unreadableFile(head: string): string | null {
  if (head.startsWith("bplist00")) return "That is Safari's own bookmarks file, which Mini can't read. In Safari choose File, then Export, then Bookmarks, and choose that file.";
  if (head.startsWith("mozLz40")) return "That is a compressed Firefox backup, which Mini can't read. In Firefox choose Export Bookmarks to HTML, or use a backup that ends in .json.";
  return null;
}
