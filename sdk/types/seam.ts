// Living seams (CONTRACT § 5, "Seam crossings"): an app frame tells the shell that something arrived in it from outside,
// pasted or dropped, so the shell can draw the seam between the pane it came from and this one. Only the kind of thing
// and how it came: never the text, the address, the file name or the picture. Shared by `@mini/sdk` (`mini.seam.crossed`)
// and the shell, which checks every message with `parseSeamCrossed`.

/** What kind of thing arrived. */
export type SeamCrossedKind = "text" | "link" | "file" | "image";
/** How it arrived. */
export type SeamCrossedVia = "paste" | "drop";

/**
 * App → shell `seam.crossed`: `via` defaults to `"paste"`. `landing` is the app's own name for where it put what arrived
 * (a token, ids only, `SEAM_LANDING`), given only when the app can take it back out: the shell then offers "Undo" on that
 * crossing in the seam's ledger and, only on the person's press, sends that frame the command `seam.undo {landing}`.
 */
export interface SeamCrossed { kind: SeamCrossedKind; via?: SeamCrossedVia; landing?: string }

/** What a landing token may be: 1 to 64 letters, digits, `_`, `-` and `.`, so no words, address or path can ride in it. */
export const SEAM_LANDING = /^[A-Za-z0-9_.-]{1,64}$/;

/** The landing token, or null when it is not one. */
export function parseSeamLanding(raw: unknown): string | null {
  return typeof raw === "string" && SEAM_LANDING.test(raw) ? raw : null;
}

/** Shell → app command name: take back out what arrived at `landing` (`{ landing }`), if it is still there as it landed. */
export const SEAM_UNDO = "seam.undo";

export const SEAM_CROSSED_KINDS: readonly SeamCrossedKind[] = ["text", "link", "file", "image"];
export const SEAM_CROSSED_VIAS: readonly SeamCrossedVia[] = ["paste", "drop"];

/**
 * The message's fields, or null when `kind` is not one of the four or `via` is present and not one of the two. `landing`
 * is kept only when `parseSeamLanding` takes it (a bad one is dropped, not the message). Any other field is dropped, so
 * content sent by mistake never goes further.
 */
export function parseSeamCrossed(raw: unknown): { kind: SeamCrossedKind; via: SeamCrossedVia; landing?: string } | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const kind = SEAM_CROSSED_KINDS.find((k) => k === r.kind);
  if (!kind) return null;
  const via = r.via === undefined ? "paste" : SEAM_CROSSED_VIAS.find((v) => v === r.via);
  if (!via) return null;
  const landing = parseSeamLanding(r.landing);
  return landing ? { kind, via, landing } : { kind, via };
}

// ---------------------------------------------------------------- where it came from

/**
 * App → shell `seam.lifted`: this frame put something on the clipboard (`copy`, a copy or cut with something selected, or a
 * Clipboard API write) or started a drag (`drag`), or a drag it started has ended (`drag` with `ended: true`). Nothing about
 * what: no kind, no content. The SDK sends it by itself from every app frame. The shell keeps only the latest of each, for
 * the pane, and uses it to tell a paste or drop from another Mini pane from one that came from outside Mini.
 */
export type SeamLiftedVia = "copy" | "drag";
export interface SeamLifted { via: SeamLiftedVia; ended?: true; place?: SeamPlace; source?: string }

/**
 * Where in the app a copy or drag came from, so the seam's ledger can ask the app to show that place again: the app's own
 * view params for it (CONTRACT § 5, `view.params`), ids only. At most four fields; a key is a short identifier, a value a
 * number, a boolean or a short token of letters, digits, `_`, `-` and `.` (no spaces, slashes or `@`), so no words, address
 * or file path can ride in it. The shell hands it back only to the pane that lifted, and only on the person's press.
 */
export type SeamPlace = Record<string, string | number | boolean>;

export const SEAM_PLACE_MAX_FIELDS = 4;
export const SEAM_PLACE_VALUE_MAX = 64;
const PLACE_KEY = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const PLACE_TOKEN = /^[A-Za-z0-9_.-]+$/;

/** A clean copy of a place, or null when it is not one (see `SeamPlace`). Never throws. */
export function parseSeamPlace(raw: unknown): SeamPlace | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const entries = Object.entries(raw as Record<string, unknown>);
  if (!entries.length || entries.length > SEAM_PLACE_MAX_FIELDS) return null;
  const out: SeamPlace = {};
  for (const [k, v] of entries) {
    if (!PLACE_KEY.test(k)) return null;
    if (typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) out[k] = v;
    else if (typeof v === "string" && v.length > 0 && v.length <= SEAM_PLACE_VALUE_MAX && PLACE_TOKEN.test(v)) out[k] = v;
    else return null;
  }
  return out;
}

export const SEAM_LIFTED_VIAS: readonly SeamLiftedVia[] = ["copy", "drag"];

/**
 * The message's fields, or null when `via` is not one of the two. `ended` counts only as `true` on a drag; `place` and
 * `source` are kept only on a copy or a drag that starts, and only when `parseSeamPlace` and `parseSeamLanding` take them
 * (a bad one is dropped, not the message); any other field is dropped.
 */
export function parseSeamLifted(raw: unknown): { via: SeamLiftedVia; ended: boolean; place?: SeamPlace; source?: string } | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const via = SEAM_LIFTED_VIAS.find((v) => v === r.via);
  if (!via) return null;
  const ended = via === "drag" && r.ended === true;
  const place = ended ? null : parseSeamPlace(r.place);
  const source = ended ? null : parseSeamLanding(r.source);
  return { via, ended, ...(place ? { place } : {}), ...(source ? { source } : {}) };
}

// ---------------------------------------------------------------- when it changes where it came from

/**
 * A living source (round twenty-one). An app that can tell when what was lifted changes where it came from names the lift
 * with a source token on `seam.lifted` (`source`, the same shape as a landing token: ids only). When that passage later
 * changes in the app, the app says `seam.changed { source }` (App → shell), nothing about how. The seam's ledger then marks
 * the crossings that carried it, and offers "Take the change" when the app it went into can swap it (it gave a landing).
 * Only the person's press runs it: the shell asks the source pane `seam.source { source }` for the passage as it is now
 * (`{ ok: true, text }`), and hands it straight to the receiving pane with `seam.update { landing, text }`, which swaps what
 * landed for it only while that is still as it landed. The words pass through the shell only for that press: never kept,
 * never logged.
 */
export interface SeamChanged { source: string }

/** The message's source token, or null when it is not one. Any other field is dropped. */
export function parseSeamChanged(raw: unknown): { source: string } | null {
  if (!raw || typeof raw !== "object") return null;
  const source = parseSeamLanding((raw as Record<string, unknown>).source);
  return source ? { source } : null;
}

/** Shell → app command name: the passage behind `source` as it is now (`{ source }` → `{ ok: true, text }`, or `{ ok: false, reason }`). */
export const SEAM_SOURCE = "seam.source";
/** Shell → app command name: swap what landed at `landing` for `text` (`{ landing, text }`), if it is still there as it landed. */
export const SEAM_UPDATE = "seam.update";
/** The longest passage a press carries; a longer one is refused rather than cut. */
export const SEAM_TAKE_MAX = 20_000;

// ---------------------------------------------------------------- quote the selection across the seam

/**
 * Quote the selection (round thirty-seven; the hub's "Quote the selection", "quoted with its source"). With the lab on, the
 * Lasso card beside a text selection offers "Quote into Notes on the right" for each pane across a seam from it whose app
 * takes a quote. Only the person's press runs it: the shell sends that pane, and no other, the command
 * `seam.quote { text, title?, url?, from? }` (what was selected, the page's title and address, the name of the app it came
 * from), which the app puts where the person is writing as a quote with its source line and answers
 * `{ ok: true, landing? }` (a landing token, as for a paste, so the ledger's Undo can take it back out) or
 * `{ ok: false, reason }`. The words pass through the shell for that press only: the seam log keeps the kind and the
 * token, never the words, the title or the address. No manifest declares `seam.quote`, so only the shell sends it.
 */
export const SEAM_QUOTE = "seam.quote";
/** The longest selection a quote carries (the Lasso's own limit); a longer one is refused rather than cut. */
export const SEAM_QUOTE_MAX = 4000;
/** The longest title, and app name, a quote's source line keeps; a longer one is cut at a word. */
export const SEAM_QUOTE_TITLE_MAX = 120;

export interface SeamQuote { text: string; title?: string; url?: string; from?: string }

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is being dropped
const QUOTE_HIDDEN = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

/** One plain line of at most `max` characters, cut at a word; "" when there is none. */
function quoteLine(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  const one = raw.replace(QUOTE_HIDDEN, " ").replace(/\s+/g, " ").trim();
  if (one.length <= max) return one;
  const cut = one.slice(0, max);
  const at = cut.lastIndexOf(" ");
  return `${(at > max / 3 ? cut.slice(0, at) : cut).replace(/[\s.,;:]+$/, "")}...`;
}

/**
 * Where a quote came from, as an address fit to keep in a note: `http:` or `https:` only, without a user name, password,
 * query or fragment (any of which can carry a session or a code), at most 2048 characters; null otherwise.
 */
export function quoteSourceUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 4096) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (!u.hostname) return null;
  const out = `${u.protocol}//${u.host}${u.pathname === "/" ? "" : u.pathname}`;
  return out.length <= 2048 ? out : null;
}

/**
 * A clean quote, or null when it carries no text or more than SEAM_QUOTE_MAX characters. The text keeps its lines (hidden
 * characters dropped, trimmed); the title and app name become one plain line each; the address is kept only as
 * `quoteSourceUrl` allows. Any other field is dropped.
 */
export function parseSeamQuote(raw: unknown): SeamQuote | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.text !== "string") return null;
  const text = r.text.replace(/\r\n?/g, "\n").replace(QUOTE_HIDDEN, "").trim();
  if (!text || text.length > SEAM_QUOTE_MAX) return null;
  const title = quoteLine(r.title, SEAM_QUOTE_TITLE_MAX);
  const from = quoteLine(r.from, 60);
  const url = quoteSourceUrl(r.url);
  return { text, ...(title ? { title } : {}), ...(url ? { url } : {}), ...(from ? { from } : {}) };
}

// ---------------------------------------------------------------- name the source of a quote (round seventy-two)

/**
 * A quote's source in the source app's own words (round seventy-two; the hub's "quoted with its source", for researchers
 * who quote papers). A quote out of a PDF carried no title or address, so it landed as "From Reader" and the person had to
 * look up the paper and page again. Now, on the person's press of "Quote into ..." and only with the lab on, when the
 * selection's app is one that names its sources and the selection carries its seam place, the shell first asks that pane,
 * and no other, `seam.cite { place }` (the place it gave itself, ids only). The app answers `{ ok: true, title }` with one
 * plain line, such as "Deep-sea vents, p. 12", or `{ ok: false, reason }`; the shell then uses that line as the quote's
 * title. The line passes through the shell for that press only and never reaches the seam log. No manifest declares
 * `seam.cite`, so only the shell sends it.
 */
export const SEAM_CITE = "seam.cite";

/** An app's answer to `seam.cite`: its one plain line, at most SEAM_QUOTE_TITLE_MAX characters, or null (refused, too long, none). */
export function parseSeamCite(raw: unknown): string | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.ok !== true || typeof r.title !== "string") return null;
  const line = r.title.replace(QUOTE_HIDDEN, " ").replace(/\s+/g, " ").trim();
  return line && line.length <= SEAM_QUOTE_TITLE_MAX ? line : null;
}
