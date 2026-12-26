// Theme files of other terminals, in and out. Pure text in, colours out: nothing is fetched, run or kept, and what is not a colour
// is left alone. Each file is checked whole before any of it is offered.
import { FALLBACK, ANSI } from "../theme";
import { ANSI_KEYS, COLOR_KEYS, COLOR_NAMES, cleanName, flat, isDark, mix, readColor, type ColorKey, type Colors, type Rgba } from "./model";

export const FILE_MAX = 512 * 1024;
/** As many themes as one file may bring. */
export const FILE_THEMES_MAX = 50;
export const ACCEPT = ".json,.jsonc,.itermcolors,.toml,.yml,.yaml,.conf,.theme,.txt,.xresources,.Xresources,.minitheme";

export interface Found { name: string; colors: Colors; /** Colours the file did not say, taken from the text or from Mini. */ filled: ColorKey[] }
export type ReadResult = { ok: true; themes: Found[]; from: string } | { ok: false; error: string };

type Loose = Partial<Record<ColorKey, Rgba>>;
const ANSI_LOW = ANSI_KEYS.map((k) => k.toLowerCase());

/** The whole theme from what a file said: see-through colours laid on the ground, and what is missing taken from what is there. */
function whole(name: string, c: Loose): Found | null {
  const said = COLOR_KEYS.filter((k) => c[k]);
  if (!c.background && !c.foreground) return null;
  if (said.length < 6) return null;
  const dark = c.background ? isDark(c.background.hex) : !!c.foreground && !isDark(c.foreground.hex);
  const mode = dark ? "dark" : "light";
  const background = c.background?.hex ?? FALLBACK[mode].bg;
  const at = (k: ColorKey, other: string) => (c[k] ? flat(c[k], background) : other);
  const foreground = at("foreground", FALLBACK[mode].fg);
  const out = { background, foreground, cursor: at("cursor", foreground), selection: at("selection", mix(background, foreground, 0.22)) } as Colors;
  ANSI_KEYS.forEach((k, i) => {
    // A file with eight colours means the same eight when they are bright.
    out[k] = at(k, i >= 8 && c[ANSI_KEYS[i - 8]!] ? flat(c[ANSI_KEYS[i - 8]!]!, background) : ANSI[mode][k]);
  });
  return { name, colors: out, filled: COLOR_KEYS.filter((k) => !c[k]) };
}

const put = (to: Loose, k: ColorKey | undefined, v: unknown): void => { const c = k && !to[k] ? readColor(v) : null; if (k && c) to[k] = c; };

// ---- JSON: Mini's own, Windows Terminal's, an editor's

/** JSON with comments and trailing commas, as editors and Windows Terminal write it. */
export function plainJson(text: string): string {
  return text.replace(/("(?:[^"\\\n]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, s: string | undefined) => s ?? "").replace(/("(?:[^"\\\n]|\\.)*")|,(?=\s*[\]}])/g, (_, s: string | undefined) => s ?? "");
}
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null);

function fromWindows(o: Record<string, unknown>, name: string): Found | null {
  const c: Loose = {};
  for (const [k, v] of Object.entries(o)) {
    const low = k.toLowerCase().replace("purple", "magenta");
    if (low === "background" || low === "foreground") put(c, low, v);
    else if (low === "cursorcolor" || low === "cursor") put(c, "cursor", v);
    else if (low === "selectionbackground" || low === "selection") put(c, "selection", v);
    else { const i = ANSI_LOW.indexOf(low); if (i >= 0) put(c, ANSI_KEYS[i], v); }
  }
  return whole(cleanName(o.name) || name, c);
}
function fromEditor(o: Record<string, unknown>, name: string): Found | null {
  const v = obj(o.colors);
  if (!v || !Object.keys(v).some((k) => /^terminal\.|^editor\.(?:back|fore)ground$/.test(k))) return null;
  const c: Loose = {};
  const first = (k: ColorKey, ...from: string[]) => { for (const f of from) put(c, k, v[f]); };
  first("background", "terminal.background", "editor.background", "panel.background");
  first("foreground", "terminal.foreground", "editor.foreground", "foreground");
  first("cursor", "terminalCursor.foreground", "editorCursor.foreground");
  first("selection", "terminal.selectionBackground", "editor.selectionBackground");
  for (const k of ANSI_KEYS) first(k, `terminal.ansi${k[0]!.toUpperCase()}${k.slice(1)}`);
  return whole(cleanName(o.name) || cleanName(o.label) || name, c);
}
function fromJson(text: string, name: string): ReadResult {
  let v: unknown;
  try { v = JSON.parse(plainJson(text)); } catch { return { ok: false, error: "This file is not complete: it looks like JSON, but it can't be read." }; }
  const o = obj(v);
  const rows = Array.isArray(v) ? v : Array.isArray(o?.themes) ? o.themes : Array.isArray(o?.schemes) ? o.schemes : null;
  const read = (row: unknown, n: string): Found | null => {
    const r = obj(row);
    if (!r) return null;
    return fromEditor(r, n) ?? fromWindows(obj(r.colors) ? { ...obj(r.colors), name: r.name } : r, n);
  };
  const themes = (rows ?? [v]).slice(0, FILE_THEMES_MAX).flatMap((r) => read(r, name) ?? []);
  return themes.length ? { ok: true, themes, from: obj(o?.colors) ? "an editor theme" : o?.mini === 1 ? "a Mini theme file" : "a JSON colour file" } : NONE;
}

// ---- iTerm2: a property list. Read by its own few tags, so nothing in the file is ever followed.

function fromItermXml(text: string, name: string): ReadResult {
  const sets: Record<"" | "Dark" | "Light", Loose> = { "": {}, Dark: {}, Light: {} };
  const PLACE: Record<string, ColorKey> = { "Background Color": "background", "Foreground Color": "foreground", "Cursor Color": "cursor", "Selection Color": "selection" };
  for (const m of text.matchAll(/<key>\s*([^<]{3,60}?)\s*<\/key>\s*<dict>([\s\S]*?)<\/dict>/g)) {
    const mode = / \((Dark|Light)\)$/.exec(m[1]!)?.[1] as "Dark" | "Light" | undefined;
    const label = m[1]!.replace(/ \((?:Dark|Light)\)$/, "");
    const n = /^Ansi (\d+) Color$/.exec(label)?.[1];
    const key = n ? ANSI_KEYS[Number(n)] : PLACE[label];
    if (!key) continue;
    const part = (p: string) => Number(new RegExp(`<key>\\s*${p} Component\\s*</key>\\s*<(?:real|integer)>\\s*([-+.\\deE]+)\\s*<`).exec(m[2]!)?.[1] ?? Number.NaN);
    const rgb = [part("Red"), part("Green"), part("Blue")];
    if (rgb.some((x) => !Number.isFinite(x))) continue;
    const a = part("Alpha");
    const said = readColor(`#${rgb.map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, "0")).join("")}`);
    if (said) sets[mode ?? ""][key] = { hex: said.hex, alpha: Number.isFinite(a) && a > 0 ? Math.min(1, a) : 1 };
  }
  const themes = [whole(name, sets[""]), whole(cleanName(`${name} dark`), sets.Dark), whole(cleanName(`${name} light`), sets.Light)].filter((t): t is Found => !!t);
  return themes.length ? { ok: true, themes, from: "an iTerm2 colour file" } : NONE;
}

// ---- settings written a line at a time: Alacritty (TOML and YAML), kitty, Ghostty, Xresources

const WORDS: Record<string, ColorKey> = {
  background: "background", foreground: "foreground", cursor: "cursor", cursorcolor: "cursor", cursorbackground: "cursor",
  selectionbackground: "selection", selectioncolor: "selection", highlightcolor: "selection",
};
function fromLines(text: string, name: string): ReadResult {
  const c: Loose = {};
  let said = "", section = "";
  const open: { indent: number; key: string }[] = [];
  for (const raw of text.split(/\r?\n/).slice(0, 5000)) {
    const called = /^\s*(?:[#;!]+\s*)*(?:name|theme)\s*[:=]\s*["']?([^"'#]{1,80})/i.exec(raw);
    if (called && !said) said = cleanName(called[1]);
    const line = raw.trim();
    if (!line || /^(?:[;!]|#(?![0-9a-f]{6}\b))/i.test(line)) continue;
    const head = /^\[+\s*([\w.\- "']+?)\s*\]+/.exec(line);
    if (head) { section = head[1]!.toLowerCase(); open.length = 0; continue; }
    const m = /^([\w.*?\- "']+?)\s*(?:[:=]\s*|\s+)(.*)$/.exec(line);
    if (!m) continue;
    const indent = raw.length - raw.trimStart().length;
    while (open.length && open.at(-1)!.indent >= indent) open.pop();
    const key = m[1]!.toLowerCase().replace(/["']/g, "").trim(), value = m[2]!.trim();
    if (!value) { open.push({ indent, key }); continue; }
    const path = [section, ...open.map((o) => o.key), key].filter(Boolean).join(".");
    const inline = /^\{(.*)\}/.exec(value);
    if (inline) { for (const p of inline[1]!.split(",")) { const at = /^\s*["']?([\w-]+)["']?\s*[:=]\s*(.+)$/.exec(p); if (at) take(`${path}.${at[1]!.toLowerCase()}`, at[2]!); } continue; }
    // Ghostty: palette = 0=#1d1f21
    const pal = key === "palette" ? /^["']?(\d{1,2})\s*=\s*(.+)$/.exec(value) : null;
    if (pal) put(c, ANSI_KEYS[Number(pal[1])], word(pal[2]!)); else take(path, value);
  }
  function word(v: string): string { return v.replace(/^["']|["'].*$/g, "").replace(/\s+[#;!].*$/, "").trim(); }
  function take(path: string, v: string): void {
    const parts = path.split(/[.*?]+/).filter(Boolean), last = parts.at(-1) ?? "", over = parts.at(-2) ?? "";
    const n = /^colou?r(\d{1,2})$/.exec(last)?.[1];
    if (n) { put(c, ANSI_KEYS[Number(n)], word(v)); return; }
    const color = ANSI_KEYS.indexOf(last as (typeof ANSI_KEYS)[number]);
    if (color >= 0 && color < 8 && (over === "normal" || over === "bright")) { put(c, ANSI_KEYS[color + (over === "bright" ? 8 : 0)], word(v)); return; }
    if (last === "background" && over === "selection") { put(c, "selection", word(v)); return; }
    if (last === "cursor" && over === "cursor") { put(c, "cursor", word(v)); return; }
    if (over && /^(?:cursor|selection|normal|bright|dim|search|matches|focused_match|hints|start|end|vi_mode_cursor|footer_bar|line_indicator|url|tab|bell|mark\d?)$/.test(over)) return;
    put(c, WORDS[last.replace(/[-_]/g, "")], word(v));
  }
  const theme = whole(said || name, c);
  return theme ? { ok: true, themes: [theme], from: "a terminal's settings file" } : NONE;
}

const NONE: ReadResult = { ok: false, error: "No terminal colours were found in this file. It needs a background or a text colour, and at least five more." };

/** The name a file goes by, without its folder and ending. */
export const nameOfFile = (file: string): string => cleanName(file.replace(/^.*[\\/]/, "").replace(/\.(?:color-theme|theme)?\.?(?:jsonc?|itermcolors|toml|ya?ml|conf|theme|txt|xresources|minitheme)$/i, "").replace(/[-_]+/g, " ")).replace(/^./, (c) => c.toUpperCase());

export function readThemes(text: string, file = ""): ReadResult {
  if (text.length > FILE_MAX) return { ok: false, error: "This file is too large to be a theme." };
  if (text.includes("\0")) return { ok: false, error: "This is not a text file, so it can't be a theme." };
  const name = nameOfFile(file) || "Imported theme", at = text.replace(/^\uFEFF/, "").trimStart();
  if (!at) return { ok: false, error: "This file is empty." };
  if (/^<(?:\?xml|!DOCTYPE plist|plist)/i.test(at)) return fromItermXml(at, name);
  if (/^(?:[{]|\[\s*(?:[{\]]|$)|\/[/*])/.test(at)) return fromJson(at, name);
  return fromLines(at, name);
}

/** What was missing, in a sentence, or null when the file said everything. */
export function filledWords(f: Pick<Found, "filled">): string | null {
  if (!f.filled.length) return null;
  const names = f.filled.map((k) => COLOR_NAMES[k].toLowerCase());
  return names.length <= 3 ? `The file did not say its ${names.join(", ").replace(/, ([^,]*)$/, " and $1")}, so Terminal chose ${names.length === 1 ? "one" : "them"}.` : `The file left out ${names.length} colours, so Terminal chose them.`;
}

// ---- out

export type ExportKind = "mini" | "iterm" | "windows" | "alacritty" | "kitty" | "ghostty";
export const EXPORTS: readonly { kind: ExportKind; label: string; ext: string }[] = [
  { kind: "mini", label: "Mini", ext: "minitheme.json" }, { kind: "iterm", label: "iTerm2", ext: "itermcolors" }, { kind: "windows", label: "Windows Terminal", ext: "json" },
  { kind: "alacritty", label: "Alacritty", ext: "toml" }, { kind: "kitty", label: "kitty", ext: "conf" }, { kind: "ghostty", label: "Ghostty", ext: "theme" },
];
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "theme";

export function writeTheme(kind: ExportKind, name: string, c: Colors): { file: string; text: string } {
  const file = `${slug(name)}.${EXPORTS.find((e) => e.kind === kind)!.ext}`;
  const ansi = ANSI_KEYS.map((k) => c[k]);
  const title = name.replace(/[^\p{L}\p{N} ._'()-]/gu, "");
  const toml = (keys: readonly string[], from: number) => keys.map((k, i) => `${k} = "${ansi[from + i]}"`).join("\n");
  switch (kind) {
    case "mini": return { file, text: `${JSON.stringify({ mini: 1, themes: [{ name, colors: c }] }, null, 2)}\n` };
    case "windows": {
      const say = (k: string) => k.replace("magenta", "purple").replace("Magenta", "Purple");
      return { file, text: `${JSON.stringify({ name, background: c.background, foreground: c.foreground, cursorColor: c.cursor, selectionBackground: c.selection, ...Object.fromEntries(ANSI_KEYS.map((k) => [say(k), c[k]])) }, null, 2)}\n` };
    }
    case "iterm": {
      const one = (key: string, v: string) => `\t<key>${key}</key>\n\t<dict>\n\t\t<key>Color Space</key>\n\t\t<string>sRGB</string>\n${(["Red", "Green", "Blue"] as const).map((p, i) => `\t\t<key>${p} Component</key>\n\t\t<real>${(parseInt(v.slice(1 + i * 2, 3 + i * 2), 16) / 255).toFixed(6)}</real>`).join("\n")}\n\t</dict>`;
      return { file, text: `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n${[...ansi.map((v, i) => one(`Ansi ${i} Color`, v)), one("Background Color", c.background), one("Bold Color", c.foreground), one("Cursor Color", c.cursor), one("Cursor Text Color", c.background), one("Foreground Color", c.foreground), one("Selected Text Color", c.foreground), one("Selection Color", c.selection)].join("\n")}\n</dict>\n</plist>\n` };
    }
    case "alacritty": return { file, text: `# name: ${title}\n[colors.primary]\nbackground = "${c.background}"\nforeground = "${c.foreground}"\n\n[colors.cursor]\ntext = "${c.background}"\ncursor = "${c.cursor}"\n\n[colors.selection]\ntext = "${c.foreground}"\nbackground = "${c.selection}"\n\n[colors.normal]\n${toml(ANSI_KEYS.slice(0, 8), 0)}\n\n[colors.bright]\n${toml(ANSI_KEYS.slice(0, 8), 8)}\n` };
    case "kitty": return { file, text: `## name: ${title}\nbackground ${c.background}\nforeground ${c.foreground}\ncursor ${c.cursor}\ncursor_text_color ${c.background}\nselection_background ${c.selection}\nselection_foreground ${c.foreground}\n${ansi.map((v, i) => `color${i} ${v}`).join("\n")}\n` };
    case "ghostty": return { file, text: `# name: ${title}\nbackground = ${c.background}\nforeground = ${c.foreground}\ncursor-color = ${c.cursor}\ncursor-text = ${c.background}\nselection-background = ${c.selection}\nselection-foreground = ${c.foreground}\n${ansi.map((v, i) => `palette = ${i}=${v}`).join("\n")}\n` };
  }
}
