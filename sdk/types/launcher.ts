// The launcher as a platform (docs/superpowers/specs/2026-12-24-launcher-platform-design.md; CONTRACT § 2 "Launcher commands"
// and § 5 "Launcher screens"): the `launcher` manifest block, and the screens an app answers with. Pure, no imports.
//
// The manifest half mirrors crates/mini-contract/src/launcher.rs: same rules, same messages, the same cases
// (sdk/js/contract/launcher.cases.json). Change both together. The screen half lives only here: the shell reads what an app
// answered through `readLauncherScreen`, and an app's tests run the same rules through `checkLauncherScreen`.

export const LAUNCHER_COMMANDS_MAX = 20;
export const LAUNCHER_TITLE_MAX = 60;
export const LAUNCHER_SUBTITLE_MAX = 120;
export const LAUNCHER_KEYWORDS_MAX = 12;
export const LAUNCHER_KEYWORD_MAX = 40;
export const LAUNCHER_ARGUMENTS_MAX = 3;
export const LAUNCHER_OPTIONS_MAX = 50;
export const LAUNCHER_INPUT_MAX_BYTES = 4096;

export type LauncherMode = "run" | "screen" | "open";
export const LAUNCHER_MODES: readonly LauncherMode[] = ["run", "screen", "open"];

/** One choice of an argument. */
export interface LauncherOption { value: string; title: string }

/** A box beside the command's name. Its value reaches the action's input (or the view's params) under `name`. */
export interface LauncherArgument {
  name: string;
  title: string;
  required?: boolean;
  /** Present: a choice instead of text. */
  options?: LauncherOption[];
}

/** One row a package adds to the launcher (`launcher.commands[]`). */
export interface LauncherCommand {
  id: string;
  title: string;
  subtitle?: string;
  /** A kit icon name; absent: the app's own icon. */
  icon?: string;
  /** More words that find it. */
  keywords?: string[];
  /** `run`: runs `action`. `screen`: asks `action` (side effect none) for a screen and steps into it. `open`: opens `view`. */
  mode: LauncherMode;
  action?: string;
  view?: string;
  arguments?: LauncherArgument[];
  /** Fixed input of the action, or fixed params of the view; an argument of the same name wins. */
  input?: Record<string, unknown>;
  /** Shown from the start (default true). `false`: starts hidden, the person can show it. */
  default?: boolean;
  /** Offered for anything typed ("Save a quick note: “buy milk”"). Its first argument, which takes text, gets what was typed. */
  fallback?: boolean;
}

/**
 * The package's own things among the launcher's results. `action` (side effect none) is asked `{query}` and answers a list, as a
 * `screen` command does. An app that did not come with Mini is asked only once the person chooses it.
 */
export interface LauncherSearch {
  action: string;
  /** What the things are listed under; absent: the app's name. */
  title?: string;
}

export interface LauncherBlock { search?: LauncherSearch; commands?: LauncherCommand[] }

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
// Control characters, as Rust's `char::is_control` has them.
const CONTROL = /\p{Cc}/u;
/** Characters that draw nothing, break the line or turn the text around: zero-width spaces, line separators, bidi overrides. */
const HIDDEN = /[\u200b\u2028-\u202e\u2060-\u2069\ufeff]/u;
/** Something other than spaces, joiners, marks and fillers. The same list as `draws` in crates/mini-contract/src/launcher.rs. */
// biome-ignore lint/suspicious/noMisleadingCharacterClass: single code points that draw nothing, none of them part of a joined character
const DRAWS = /[^\s\u00ad\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u2069\u2800\u3164\ufe00-\ufe0f\ufeff\uffa0\u{e0000}-\u{e01ef}]/u;
/** One line of 1 to `max` characters that a person can see, without control or hidden characters. */
export const launcherLineOk = (v: unknown, max: number): v is string => typeof v === "string" && DRAWS.test(v) && v.length <= max && !CONTROL.test(v) && !HIDDEN.test(v);
const lineOk = launcherLineOk;
/** Text an app took from somewhere else, as it is drawn: hidden characters are left out, so a pasted title is still a row. */
const drawn = (v: unknown): unknown => (typeof v === "string" ? v.replace(/[\u2028\u2029]/gu, " ").replace(new RegExp(HIDDEN, "gu"), "") : v);
const ICON = /^[a-z0-9-]{1,40}$/;
const bytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;

/**
 * Why the manifest's `launcher` block does not install, or null. The first problem, in the host's words
 * (`Manifest::validate_launcher`).
 */
export function launcherProblem(manifest: unknown): string | null {
  const m: Json = isObj(manifest) ? manifest : {};
  if (m.launcher === undefined || m.launcher === null) return null;
  if (!isObj(m.launcher)) return "launcher must be an object";
  const actions = new Map(list(m.actions).filter(isObj).map((a) => [a.id, a]));
  const search = m.launcher.search == null ? null : searchProblem(m.launcher.search, actions);
  if (search) return search;
  const commands = m.launcher.commands;
  if (commands === undefined) return null;
  if (!Array.isArray(commands)) return "launcher.commands must be a list";
  if (commands.length > LAUNCHER_COMMANDS_MAX) return `launcher.commands: a package may declare at most ${LAUNCHER_COMMANDS_MAX} commands`;
  const views = new Set(list(m.views).filter(isObj).map((v) => v.id));
  const ids = new Set<string>();
  for (const [i, raw] of commands.entries()) {
    const at = `launcher.commands[${i}]`;
    const c: Json = isObj(raw) ? raw : {};
    if (typeof c.id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,39}$/.test(c.id)) return `${at}.id must be 1 to 40 characters of a-z, 0-9, . - _`;
    if (ids.has(c.id)) return `${at}.id: \`${c.id}\` is declared twice`;
    ids.add(c.id);
    if (!lineOk(c.title, LAUNCHER_TITLE_MAX)) return `${at}.title must be one line of 1 to ${LAUNCHER_TITLE_MAX} visible characters`;
    if (c.subtitle != null && !lineOk(c.subtitle, LAUNCHER_SUBTITLE_MAX)) return `${at}.subtitle must be one line of 1 to ${LAUNCHER_SUBTITLE_MAX} visible characters`;
    if (c.icon != null && !(typeof c.icon === "string" && ICON.test(c.icon))) return `${at}.icon must be a kit icon name such as plus or search (a-z, 0-9, -)`;
    if (c.keywords != null && !(Array.isArray(c.keywords) && c.keywords.length <= LAUNCHER_KEYWORDS_MAX && c.keywords.every((k) => lineOk(k, LAUNCHER_KEYWORD_MAX)))) {
      return `${at}.keywords must be at most ${LAUNCHER_KEYWORDS_MAX} words of at most ${LAUNCHER_KEYWORD_MAX} characters`;
    }
    const problem = targetProblem(at, c, actions, views) ?? argumentsProblem(at, c);
    if (problem) return problem;
    if (c.input != null && !(isObj(c.input) && bytes(c.input) <= LAUNCHER_INPUT_MAX_BYTES)) return `${at}.input must be an object of at most ${LAUNCHER_INPUT_MAX_BYTES} bytes`;
    if (c.fallback === true && !takesText(c)) return `${at}.fallback needs a first argument that takes text, not a choice`;
  }
  return null;
}

/** Its first argument is a box to write in: what `fallback` needs. */
function takesText(c: Json): boolean {
  const first = list(c.arguments)[0];
  return isObj(first) && !list(first.options).length;
}

function searchProblem(v: unknown, actions: ReadonlyMap<unknown, Json>): string | null {
  const s: Json = isObj(v) ? v : {};
  if (typeof s.action !== "string" || !s.action) return "launcher.search.action must name one of this package's actions";
  const a = actions.get(s.action);
  if (!a) return `launcher.search.action names \`${s.action}\`, which is not one of this package's actions`;
  if (a.sideEffect !== "none") return `launcher.search.action \`${s.action}\` answers as the person types, so its sideEffect must be none`;
  return s.title != null && !lineOk(s.title, LAUNCHER_TITLE_MAX) ? `launcher.search.title must be one line of 1 to ${LAUNCHER_TITLE_MAX} visible characters` : null;
}

function targetProblem(at: string, c: Json, actions: ReadonlyMap<unknown, Json>, views: ReadonlySet<unknown>): string | null {
  const { mode } = c;
  if (mode === "run" || mode === "screen") {
    if (typeof c.action !== "string" || c.view != null) return `${at}: mode ${mode} needs an action and no view`;
    const a = actions.get(c.action);
    if (!a) return `${at}.action names \`${c.action}\`, which is not one of this package's actions`;
    return mode === "screen" && a.sideEffect !== "none" ? `${at}.action \`${c.action}\` answers a screen, so its sideEffect must be none` : null;
  }
  if (mode === "open") {
    if (typeof c.view !== "string" || c.action != null) return `${at}: mode open needs a view and no action`;
    return views.has(c.view) ? null : `${at}.view names the unknown view \`${c.view}\``;
  }
  return `${at}.mode must be one of ${LAUNCHER_MODES.join(", ")}`;
}

function argumentsProblem(at: string, c: Json): string | null {
  if (c.arguments == null) return null;
  if (!Array.isArray(c.arguments) || c.arguments.length > LAUNCHER_ARGUMENTS_MAX) return `${at}.arguments: a command may ask for at most ${LAUNCHER_ARGUMENTS_MAX}`;
  const names = new Set<string>();
  for (const [j, raw] of c.arguments.entries()) {
    const here = `${at}.arguments[${j}]`;
    const a: Json = isObj(raw) ? raw : {};
    if (typeof a.name !== "string" || !/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(a.name)) return `${here}.name must be 1 to 40 letters, digits or _, starting with a letter`;
    if (names.has(a.name)) return `${here}.name: \`${a.name}\` is declared twice`;
    names.add(a.name);
    if (!lineOk(a.title, LAUNCHER_KEYWORD_MAX)) return `${here}.title must be one line of 1 to ${LAUNCHER_KEYWORD_MAX} visible characters`;
    const options = a.options ?? [];
    const good = Array.isArray(options) && options.length <= LAUNCHER_OPTIONS_MAX
      && options.every((o) => isObj(o) && lineOk(o.value, LAUNCHER_SUBTITLE_MAX) && lineOk(o.title, LAUNCHER_TITLE_MAX))
      && new Set(options.map((o) => (o as Json).value)).size === options.length;
    if (!good) return `${here}.options must be at most ${LAUNCHER_OPTIONS_MAX} choices, each with its own value and a title`;
  }
  return null;
}

/** The commands a manifest declares. None when the block would not install: a package that got in another way shows nothing. */
export function launcherCommandsOf(manifest: unknown): LauncherCommand[] {
  if (!isObj(manifest) || !isObj(manifest.launcher) || launcherProblem(manifest)) return [];
  return list(manifest.launcher.commands) as LauncherCommand[];
}

/** How the package's own things are found, or null. None when the block would not install. */
export function launcherSearchOf(manifest: unknown): LauncherSearch | null {
  if (!isObj(manifest) || !isObj(manifest.launcher) || manifest.launcher.search == null || launcherProblem(manifest)) return null;
  return manifest.launcher.search as unknown as LauncherSearch;
}

// ---------------------------------------------------------------- screens

export type LauncherTone = "neutral" | "ok" | "warn" | "danger" | "agent";
export const LAUNCHER_TONES: readonly LauncherTone[] = ["neutral", "ok", "warn", "danger", "agent"];

/** The limits of one screen. Longer text is refused, never cut, so an app sees it in its tests. */
export const LAUNCHER_SCREEN = { items: 200, sections: 20, actions: 12, tags: 3, facts: 20, title: 200, subtitle: 300, text: 20_000, copy: 100_000, url: 2048, bytes: 512 * 1024, filterOptions: 20, picture: 100 * 1024, pictureSide: 1024, refreshMin: 5, refreshMax: 300 } as const;
/** Opens the filter of a list that has one. An action cannot have it there. */
export const LAUNCHER_FILTER_KEY = "Mod+P";

interface ActionBase {
  title: string;
  icon?: string;
  /** Its key while the row is selected, for example `Mod+Shift+C`. Mod+K, Mod+Enter and Mod+1 to 9 are Mini's. */
  key?: string;
  tone?: "danger";
  /** Actions with the same section are listed together. */
  section?: string;
}
/** What happens after an action ran: the launcher closes (default), stays, asks the screen again, or goes back one step. */
export type LauncherAfter = "close" | "stay" | "refresh" | "back";
/** What can be done with a row. The first is what Return does. Every `action` and `view` is the package's own. */
export type LauncherAction = ActionBase & (
  | { do: "run"; action: string; input?: Record<string, unknown>; after?: LauncherAfter }
  /** The form Mini draws from an own action's input schema, filled with `input`. */
  | { do: "form"; action: string; input?: Record<string, unknown>; after?: LauncherAfter }
  /** Another screen: an own action with side effect none. */
  | { do: "screen"; action: string; input?: Record<string, unknown> }
  | { do: "open"; view: string; params?: Record<string, unknown> }
  | { do: "copy"; text: string }
  /** Types the text where the person was typing; copies it when there is no such place. */
  | { do: "insert"; text: string }
  /** A web or mail address, or the link to a shared item (`mini://open?app=…&item=…`), which opens it in Mini. */
  | { do: "link"; url: string }
);

export interface LauncherTag { text: string; tone?: LauncherTone; icon?: string }
export interface LauncherFact { label: string; value: string }
/** Beside the list for the selected row, or a screen of its own. */
export interface LauncherDetail {
  /** A picture over the words, as for an item. It needs `alt`: what it shows, for a person who cannot see it. */
  image?: string;
  alt?: string;
  /** Text is text: line breaks are kept, nothing is markup. */
  text?: string;
  /** Text with headings, lists, to-dos, quotes, code, tables, bold and italic. Words only: a link says its address, a picture its description. */
  markdown?: string;
  facts?: LauncherFact[];
}

export interface LauncherItem {
  id: string;
  title: string;
  subtitle?: string;
  icon?: string;
  /** Drawn in place of the icon: an emoji or a symbol. */
  mark?: string;
  /** Drawn in place of the icon: a colour, `#rrggbb`. */
  color?: string;
  /** Drawn in place of the icon: a PNG, JPEG, WebP or GIF as a `data:` address, at most 100 KB and 1024 pixels a side. */
  image?: string;
  keywords?: string[];
  tags?: LauncherTag[];
  detail?: LauncherDetail;
  actions?: LauncherAction[];
}
export interface LauncherSection { title?: string; items: LauncherItem[] }

/** One choice beside the field, such as which folder. `value` is the one in use now. */
export interface LauncherFilter { title: string; options: LauncherOption[]; value: string }
/** Shown when there is nothing to list. `action` is a button, and what Return does. */
export interface LauncherEmpty { title: string; text?: string; icon?: string; action?: LauncherAction }

export interface LauncherListScreen {
  screen: "list";
  /** Where it is, on the chip beside the field; absent: the command's title. */
  title?: string;
  layout?: "list" | "grid";
  placeholder?: string;
  /** Who filters: Mini (default), or the app, asked again with `query` as the person types. */
  search?: "mini" | "app";
  /** Choosing one asks the app again with its `value` as `filter`. An answer without a filter keeps the last one. */
  filter?: LauncherFilter;
  sections: LauncherSection[];
  empty?: LauncherEmpty;
  /** There is more: asked for with `cursor` when the person reaches the end. That answer only adds rows. */
  next?: string;
  /** Asked again every so many seconds (5 to 300) while it is in front of the person. */
  refreshEvery?: number;
}
export interface LauncherDetailScreen extends LauncherDetail {
  screen: "detail";
  title?: string;
  heading?: string;
  actions?: LauncherAction[];
  /** Asked again every so many seconds (5 to 300) while it is in front of the person. */
  refreshEvery?: number;
}
export type LauncherScreen = LauncherListScreen | LauncherDetailScreen;

/** What an app may write: a list may give `items` in place of one untitled section. */
export type LauncherAnswer = LauncherDetailScreen | (Omit<LauncherListScreen, "sections"> & ({ sections: LauncherSection[] } | { items: LauncherItem[] }));

/** What the shell adds to a screen action's input, beside the command's own input and arguments. */
export interface LauncherAsk { query?: string; filter?: string; cursor?: string }

/** The link to a shared item as `itemLink` writes it (sdk/types/itemLink.ts). No other Mini link: one could carry an app's own params. */
const ITEM_LINK = /^mini:\/\/open\?app=[a-z0-9.-]+(?:&view=[A-Za-z0-9._-]+)?&item=[^\s&#=]+(?:&ws=[A-Za-z0-9_.-]+(?:&prj=[A-Za-z0-9_.-]+)?)?$/;
export const launcherItemLink = (url: string): boolean => ITEM_LINK.test(url);

const KEY = /^(Mod|Ctrl|Alt|Shift)(\+(Mod|Ctrl|Alt|Shift))*\+[A-Z0-9]$/;
const RESERVED_KEYS = /^Mod\+(K|[1-9])$/;
const AFTERS: readonly unknown[] = ["close", "stay", "refresh", "back"];

const PICTURE = /^data:image\/(?:png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/;
/** Width and height as a picture's own first bytes say them; null when they are no PNG, GIF, WebP or JPEG. */
function pictureSize(b: Uint8Array): [number, number] | null {
  const word = (at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
  const big = (at: number, n: number) => b.subarray(at, at + n).reduce((v, x) => v * 256 + x, 0);
  const little = (at: number, n: number) => b.subarray(at, at + n).reduceRight((v, x) => v * 256 + x, 0);
  if (b.length < 30) return null;
  if (word(1, 3) === "PNG" && word(12, 4) === "IHDR") return [big(16, 4), big(20, 4)];
  if (word(0, 4) === "GIF8") return [little(6, 2), little(8, 2)];
  if (word(0, 4) === "RIFF" && word(8, 4) === "WEBP") {
    const kind = word(12, 4), bits = little(21, 4);
    return kind === "VP8 " ? [little(26, 2) & 0x3fff, little(28, 2) & 0x3fff] : kind === "VP8L" ? [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1] : kind === "VP8X" ? [little(24, 3) + 1, little(27, 3) + 1] : null;
  }
  if (big(0, 2) !== 0xffd8) return null;
  // A JPEG is a row of parts; the one that starts the picture holds its size.
  for (let at = 2; at + 9 < b.length && b[at] === 0xff; at += 2 + big(at + 2, 2)) {
    const part = b[at + 1] ?? 0;
    if (part >= 0xc0 && part <= 0xcf && part !== 0xc4 && part !== 0xc8 && part !== 0xcc) return [big(at + 7, 2), big(at + 5, 2)];
  }
  return null;
}

/** Collects what is wrong and says whether a value may be kept. */
class Reader {
  problems: string[] = [];
  /** Note a problem; always undefined, so a caller can return it. */
  no(what: string): undefined { this.problems.push(what); return undefined; }
  line(o: Json, k: string, max: number, at: string): string | undefined {
    const v = drawn(o[k]);
    if (v === undefined || v === null) return undefined;
    return lineOk(v, max) ? v : this.no(`${at}.${k} must be one line of 1 to ${max} visible characters`);
  }
  text(o: Json, k: string, max: number, at: string): string | undefined {
    const v = o[k];
    if (v === undefined || v === null) return undefined;
    return typeof v === "string" && v.length <= max ? v : this.no(`${at}.${k} must be text of at most ${max} characters`);
  }
  icon(o: Json, at: string): string | undefined {
    if (o.icon === undefined || o.icon === null) return undefined;
    return typeof o.icon === "string" && ICON.test(o.icon) ? o.icon : this.no(`${at}.icon must be a kit icon name such as note`);
  }
  /** A picture carried in the answer. Its size in pixels counts too: a few bytes can unpack to more than a window can hold. */
  picture(o: Json, at: string): string | undefined {
    if (o.image === undefined || o.image === null) return undefined;
    const data = typeof o.image === "string" && o.image.length <= LAUNCHER_SCREEN.picture * 1.4 ? PICTURE.exec(o.image)?.[1] : undefined;
    let size: [number, number] | null = null;
    try { if (data && data.length * 0.75 <= LAUNCHER_SCREEN.picture + 2) size = pictureSize(Uint8Array.from(atob(data), (c) => c.charCodeAt(0))); } catch { /* not whole */ }
    return size && size.every((n) => n > 0 && n <= LAUNCHER_SCREEN.pictureSide) ? (o.image as string)
      : this.no(`${at}.image must be a PNG, JPEG, WebP or GIF as data:image/…;base64, of at most ${LAUNCHER_SCREEN.picture / 1024} KB and ${LAUNCHER_SCREEN.pictureSide} pixels a side`);
  }
  every(o: Json): { refreshEvery?: number } {
    const n = o.refreshEvery;
    if (n === undefined || n === null) return {};
    if (typeof n === "number" && n >= LAUNCHER_SCREEN.refreshMin && n <= LAUNCHER_SCREEN.refreshMax) return { refreshEvery: n };
    this.no(`refreshEvery must be ${LAUNCHER_SCREEN.refreshMin} to ${LAUNCHER_SCREEN.refreshMax} seconds`);
    return {};
  }
  object(o: Json, k: string, at: string): Json | undefined {
    const v = o[k];
    if (v === undefined || v === null) return undefined;
    return isObj(v) ? v : this.no(`${at}.${k} must be an object`);
  }
  many<T>(v: unknown, max: number, at: string, read: (x: unknown, at: string) => T | undefined): T[] {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v)) { this.no(`${at} must be a list`); return []; }
    if (v.length > max) this.no(`${at} may have at most ${max} entries`);
    return v.slice(0, max).flatMap((x, i) => { const r = read(x, `${at}[${i}]`); return r === undefined ? [] : [r]; });
  }

  action = (v: unknown, at: string): LauncherAction | undefined => {
    if (!isObj(v)) return this.no(`${at} must be an object`);
    const title = drawn(v.title);
    if (!lineOk(title, LAUNCHER_TITLE_MAX)) return this.no(`${at}.title must be one line of 1 to ${LAUNCHER_TITLE_MAX} visible characters`);
    const icon = this.icon(v, at), section = this.line(v, "section", LAUNCHER_TITLE_MAX, at);
    const key = typeof v.key === "string" && KEY.test(v.key) && !RESERVED_KEYS.test(v.key) ? v.key : undefined;
    if (v.key != null && !key) this.no(`${at}.key must look like Mod+Shift+C, and not be Mod+K or Mod+1 to 9`);
    const base: ActionBase = { title, ...(icon ? { icon } : {}), ...(section ? { section } : {}), ...(key ? { key } : {}), ...(v.tone === "danger" ? { tone: "danger" as const } : {}) };
    const input = this.object(v, "input", at);
    const own = typeof v.action === "string" && v.action ? v.action : null;
    switch (v.do) {
      case "run": case "form": {
        if (!own) return this.no(`${at}: do ${v.do} needs an action`);
        if (v.after != null && !AFTERS.includes(v.after)) this.no(`${at}.after must be close, stay, refresh or back`);
        const after = AFTERS.includes(v.after) ? { after: v.after as LauncherAfter } : {};
        return { ...base, do: v.do, action: own, ...(input ? { input } : {}), ...after };
      }
      case "screen": return own ? { ...base, do: "screen", action: own, ...(input ? { input } : {}) } : this.no(`${at}: do screen needs an action`);
      case "open": {
        const params = this.object(v, "params", at);
        return typeof v.view === "string" && v.view ? { ...base, do: "open", view: v.view, ...(params ? { params } : {}) } : this.no(`${at}: do open needs a view`);
      }
      case "copy": case "insert":
        return typeof v.text === "string" && v.text && v.text.length <= LAUNCHER_SCREEN.copy ? { ...base, do: v.do, text: v.text } : this.no(`${at}: do ${v.do} needs text of at most ${LAUNCHER_SCREEN.copy} characters`);
      case "link":
        return typeof v.url === "string" && v.url.length <= LAUNCHER_SCREEN.url && (/^(https?:\/\/|mailto:)/i.test(v.url) || launcherItemLink(v.url)) && !/\s/.test(v.url) && !CONTROL.test(v.url)
          ? { ...base, do: "link", url: v.url } : this.no(`${at}: do link needs an address that starts with https://, http:// or mailto:, or a link to a shared item`);
      default: return this.no(`${at}.do must be run, form, screen, open, copy, insert or link`);
    }
  };
  actions(o: Json, at: string): { actions?: LauncherAction[] } {
    const a = this.many(o.actions, LAUNCHER_SCREEN.actions, `${at}.actions`, this.action);
    return a.length ? { actions: a } : {};
  }
  tag = (v: unknown, at: string): LauncherTag | undefined => {
    const text = isObj(v) ? drawn(v.text) : null;
    if (!isObj(v) || !lineOk(text, LAUNCHER_KEYWORD_MAX)) return this.no(`${at}.text must be one line of 1 to ${LAUNCHER_KEYWORD_MAX} visible characters`);
    const tone = (LAUNCHER_TONES as readonly unknown[]).includes(v.tone) ? (v.tone as LauncherTone) : undefined;
    if (v.tone != null && !tone) this.no(`${at}.tone must be one of ${LAUNCHER_TONES.join(", ")}`);
    const icon = this.icon(v, at);
    return { text, ...(tone ? { tone } : {}), ...(icon ? { icon } : {}) };
  };
  fact = (v: unknown, at: string): LauncherFact | undefined => {
    const [label, value] = isObj(v) ? [drawn(v.label), drawn(v.value)] : [];
    return lineOk(label, LAUNCHER_KEYWORD_MAX) && lineOk(value, LAUNCHER_SCREEN.subtitle) ? { label, value } : this.no(`${at} needs a label and a value, one line each`);
  };
  detail(o: Json, at: string): LauncherDetail {
    const text = this.text(o, "text", LAUNCHER_SCREEN.text, at), markdown = this.text(o, "markdown", LAUNCHER_SCREEN.text, at);
    const facts = this.many(o.facts, LAUNCHER_SCREEN.facts, `${at}.facts`, this.fact);
    const image = this.picture(o, at), alt = this.line(o, "alt", LAUNCHER_SCREEN.subtitle, at);
    if (image && !alt) this.no(`${at}.image needs alt: what the picture shows, in words`);
    return { ...(image && alt ? { image, alt } : {}), ...(text ? { text } : {}), ...(markdown ? { markdown } : {}), ...(facts.length ? { facts } : {}) };
  }
  filter(v: Json): LauncherFilter | undefined {
    const f = v.filter;
    if (f === undefined || f === null) return undefined;
    if (!isObj(f)) return this.no("filter must be an object");
    const title = drawn(f.title), seen = new Set<string>();
    const options = this.many(f.options, LAUNCHER_SCREEN.filterOptions, "filter.options", (o, at) => {
      const name = isObj(o) ? drawn(o.title) : null;
      if (!isObj(o) || !lineOk(o.value, LAUNCHER_SUBTITLE_MAX) || !lineOk(name, LAUNCHER_TITLE_MAX) || seen.has(o.value)) return this.no(`${at} needs its own value and a title, one line each`);
      seen.add(o.value);
      return { value: o.value, title: name };
    });
    if (!lineOk(title, LAUNCHER_KEYWORD_MAX)) return this.no(`filter.title must be one line of 1 to ${LAUNCHER_KEYWORD_MAX} visible characters`);
    if (typeof f.value !== "string" || !seen.has(f.value)) return this.no("filter.value must be the value of one of its options");
    return { title, options, value: f.value };
  }
  empty(v: Json): LauncherEmpty | undefined {
    const e = v.empty;
    if (e === undefined || e === null) return undefined;
    const title = isObj(e) ? this.line(e, "title", LAUNCHER_SUBTITLE_MAX, "empty") : undefined;
    if (!isObj(e) || !title) return this.no("empty needs a title");
    const text = this.line(e, "text", LAUNCHER_SCREEN.subtitle, "empty"), icon = this.icon(e, "empty");
    const action = e.action === undefined || e.action === null ? undefined : this.action(e.action, "empty.action");
    return { title, ...(text ? { text } : {}), ...(icon ? { icon } : {}), ...(action ? { action } : {}) };
  }
  item = (v: unknown, at: string): LauncherItem | undefined => {
    if (!isObj(v)) return this.no(`${at} must be an object`);
    // An id is what the app knows the row by, so it is taken as it is.
    if (!(typeof v.id === "string" && v.id.trim() && v.id.length <= LAUNCHER_SCREEN.title && !CONTROL.test(v.id))) return this.no(`${at}.id must be one line of 1 to ${LAUNCHER_SCREEN.title} characters`);
    const title = drawn(v.title);
    if (!lineOk(title, LAUNCHER_SCREEN.title)) return this.no(`${at}.title must be one line of 1 to ${LAUNCHER_SCREEN.title} visible characters`);
    const subtitle = this.line(v, "subtitle", LAUNCHER_SCREEN.subtitle, at), icon = this.icon(v, at), mark = this.line(v, "mark", 16, at);
    const color = typeof v.color === "string" && /^#[0-9a-f]{6}$/i.test(v.color) ? v.color : undefined;
    if (v.color != null && !color) this.no(`${at}.color must look like #1a2b3c`);
    const image = this.picture(v, at);
    const keywords = this.many(v.keywords, LAUNCHER_KEYWORDS_MAX, `${at}.keywords`, (x, here) => { const k = drawn(x); return lineOk(k, LAUNCHER_SUBTITLE_MAX) ? k : this.no(`${here} must be one line of text`); });
    const tags = this.many(v.tags, LAUNCHER_SCREEN.tags, `${at}.tags`, this.tag);
    const detail = isObj(v.detail) ? this.detail(v.detail, `${at}.detail`) : undefined;
    if (v.detail != null && !detail) this.no(`${at}.detail must be an object`);
    return {
      id: v.id, title, ...(subtitle ? { subtitle } : {}), ...(icon ? { icon } : {}), ...(mark ? { mark } : {}), ...(color ? { color } : {}), ...(image ? { image } : {}),
      ...(keywords.length ? { keywords } : {}), ...(tags.length ? { tags } : {}), ...(detail && Object.keys(detail).length ? { detail } : {}), ...this.actions(v, at),
    };
  };

  list(v: Json): LauncherListScreen {
    const flat = v.sections === undefined || v.sections === null;
    let left: number = LAUNCHER_SCREEN.items;
    const seen = new Set<string>();
    const filter = this.filter(v);
    const items = (x: unknown, at: string): LauncherItem[] => {
      const got = this.many(x, left, at, (it, here) => {
        const r = this.item(it, here);
        if (!r) return undefined;
        for (const [i, a] of (filter ? r.actions ?? [] : []).entries()) {
          if (a.key === LAUNCHER_FILTER_KEY) { this.no(`${here}.actions[${i}].key: ${LAUNCHER_FILTER_KEY} opens the filter of this list`); delete a.key; }
        }
        if (seen.has(r.id)) return this.no(`${here}.id: \`${r.id}\` is used twice`);
        seen.add(r.id);
        return r;
      });
      left -= got.length;
      return got;
    };
    const sections: LauncherSection[] = flat
      ? [{ items: items(v.items, "items") }]
      : this.many(v.sections, LAUNCHER_SCREEN.sections, "sections", (s, at) => {
        if (!isObj(s)) return this.no(`${at} must be an object`);
        const title = this.line(s, "title", LAUNCHER_TITLE_MAX, at);
        return { ...(title ? { title } : {}), items: items(s.items, `${at}.items`) };
      });
    if (flat && !Array.isArray(v.items)) this.no("a list needs items or sections");
    const title = this.line(v, "title", LAUNCHER_TITLE_MAX, "screen"), placeholder = this.line(v, "placeholder", LAUNCHER_TITLE_MAX, "screen");
    if (v.layout != null && v.layout !== "list" && v.layout !== "grid") this.no("layout must be list or grid");
    if (v.search != null && v.search !== "mini" && v.search !== "app") this.no("search must be mini or app");
    const empty = this.empty(v);
    const next = this.line(v, "next", LAUNCHER_SCREEN.url, "screen");
    return {
      screen: "list", ...(title ? { title } : {}), ...(v.layout === "grid" ? { layout: "grid" as const } : {}), ...(placeholder ? { placeholder } : {}),
      ...(v.search === "app" ? { search: "app" as const } : {}), ...(filter ? { filter } : {}), sections: sections.filter((s) => s.items.length),
      ...(empty ? { empty } : {}), ...(next ? { next } : {}), ...this.every(v),
    };
  }
}

/**
 * What an app answered, as a screen the shell can draw. An entry that is not well formed is left out and said in `problems`;
 * `screen` is null when there is nothing to draw (not an object, an unknown kind, or over the size limit). Never throws.
 */
export function readLauncherScreen(v: unknown): { screen: LauncherScreen | null; problems: string[] } {
  const r = new Reader();
  if (!isObj(v)) return { screen: null, problems: ["a screen must be an object"] };
  if (v.screen !== "list" && v.screen !== "detail") return { screen: null, problems: ["screen must be list or detail"] };
  let size = 0;
  try { size = bytes(v); } catch { return { screen: null, problems: ["a screen must be plain JSON"] }; }
  if (size > LAUNCHER_SCREEN.bytes) return { screen: null, problems: [`a screen may be at most ${LAUNCHER_SCREEN.bytes / 1024} KB`] };
  if (v.screen === "list") { const screen = r.list(v); return { screen, problems: r.problems }; }
  const title = r.line(v, "title", LAUNCHER_TITLE_MAX, "screen"), heading = r.line(v, "heading", LAUNCHER_SCREEN.title, "screen");
  const screen: LauncherDetailScreen = { screen: "detail", ...(title ? { title } : {}), ...(heading ? { heading } : {}), ...r.detail(v, "screen"), ...r.actions(v, "screen"), ...r.every(v) };
  return { screen, problems: r.problems };
}

/** Why `v` is not a screen Mini draws whole, or null when it is. For an app's own tests. */
export function checkLauncherScreen(v: unknown): string | null {
  return readLauncherScreen(v).problems[0] ?? null;
}

/**
 * May a screen of this package offer `a`? Its action or view must be the package's own, and a `screen` step must have side
 * effect none. The shell asks before it shows an action and again when it is pressed.
 */
export function launcherActionAllowed(manifest: unknown, a: LauncherAction): boolean {
  const m: Json = isObj(manifest) ? manifest : {};
  if (a.do === "open") return list(m.views).some((v) => isObj(v) && v.id === a.view);
  if (a.do !== "run" && a.do !== "form" && a.do !== "screen") return true;
  const own = list(m.actions).find((x) => isObj(x) && x.id === a.action) as Json | undefined;
  return !!own && (a.do !== "screen" || own.sideEffect === "none");
}
