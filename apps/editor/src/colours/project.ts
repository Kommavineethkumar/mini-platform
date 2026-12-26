// The colours a project already uses, the most used first, with the variables that name them; and the ones picked last. Read
// from the style files of the workspace when a picker opens, a bounded number of them, and kept for a while.
import type { RecentKv } from "../recent";
import { type Colour, hexOf, readColour } from "./colour";
import { coloursIn } from "./find";
import { langOf } from "../langs/names";

export interface Used { hex: string; count: number; /** `--accent` or `$accent`, where one is this colour. */ name?: string }
export interface Palette { used: readonly Used[]; /** What each variable is. */ names: ReadonlyMap<string, Colour> }

const STYLES = /\.(?:css|scss|sass|less|pcss)$/i, NOT_SOURCE = /(?:^|\/)(?:node_modules|dist|build|out|coverage|vendor|\.[^/]+)\/|\.min\.css$/i;
const MAX_FILES = 40, MAX_CHARS = 200_000, SHOWN = 24, AT_ONCE = 6;
export const PALETTE_FRESH_MS = 60_000;

/** Counted over texts; a colour that has a name goes before one as often used that has none. */
export function paletteOf(texts: Iterable<{ path: string; text: string }>): Palette {
  const used = new Map<string, Used>(), names = new Map<string, Colour>();
  for (const { path, text } of texts) {
    for (const c of coloursIn(text, langOf(path), undefined, undefined, 2_000)) {
      const hex = hexOf(c.colour), had = used.get(hex) ?? { hex, count: 0 };
      had.count++;
      const name = /((?:--|\$|@)[\w-]+)\s*:\s*$/.exec(text.slice(Math.max(0, c.from - 80), c.from))?.[1];
      // The first one said is the look a page starts with; a later one is another theme's.
      if (name && !names.has(name)) { names.set(name, c.colour); had.name ??= name; }
      used.set(hex, had);
    }
  }
  return { used: [...used.values()].filter((u) => readColour(u.hex)?.colour.a !== 0).sort((a, b) => b.count - a.count || (a.name ? 0 : 1) - (b.name ? 0 : 1)).slice(0, SHOWN), names };
}

export async function readPalette(files: readonly string[], read: (path: string) => Promise<string>, gone: () => boolean): Promise<Palette> {
  const paths = files.filter((p) => STYLES.test(p) && !NOT_SOURCE.test(p)).sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b)).slice(0, MAX_FILES), texts: { path: string; text: string }[] = [];
  for (let i = 0; i < paths.length && !gone(); i += AT_ONCE) {
    const got = await Promise.all(paths.slice(i, i + AT_ONCE).map(async (path) => ({ path, text: await read(path).catch(() => "") })));
    texts.push(...got.filter((f) => f.text.length <= MAX_CHARS));
  }
  return paletteOf(texts);
}

export const RECENT_MAX = 12;
export const recentKey = (workspace: string): string => `editor.colours.v1:${encodeURIComponent(workspace)}`;
export const readRecent = (raw: unknown): string[] => (Array.isArray(raw) ? [...new Set(raw.filter((c): c is string => typeof c === "string" && c.length <= 9 && c.startsWith("#") && !!readColour(c)))].slice(0, RECENT_MAX) : []);
/** Best effort: a refused write leaves the list as it is for this view. */
export async function keepRecent(kv: RecentKv | null, workspace: string, hex: string, had: readonly string[]): Promise<string[]> {
  const stored = kv ? readRecent(await kv.get(recentKey(workspace), workspace).catch(() => null)) : [];
  const next = [hex, ...[...had, ...stored].filter((c) => c !== hex)], list = [...new Set(next)].slice(0, RECENT_MAX);
  await kv?.set(recentKey(workspace), list, workspace).catch((e: unknown) => console.warn("[editor] could not keep the colours picked last", e));
  return list;
}
