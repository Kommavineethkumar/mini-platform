// Saved themes kept in Builder's KV storage (e.g. themes drafted via Mini's Agent `builder.theme.create.v1`), so
// Builder's ThemeMaker can show, preview, refine, and one-click Apply them to Mini. Pure apart from the KvLike it receives.
import type { KvLike } from "./persist";
import { autoFix, readTheme, themeProblems, toPackFile, type MadeTheme } from "./themeMake";

export const THEMES_KEY = "builder:themes:v1";
export const MAX_SAVED_THEMES = 20;

export interface SavedTheme {
  id: string;
  name: string;
  theme: MadeTheme;
  pack: ReturnType<typeof toPackFile>;
  createdAt: number;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function readSavedThemes(raw: unknown): SavedTheme[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedTheme[] = [];
  for (const item of raw) {
    if (!isObj(item) || typeof item.id !== "string" || !item.id) continue;
    const theme = readTheme(item.theme);
    if (!theme) continue;
    out.push({
      id: item.id,
      name: theme.name,
      theme,
      pack: toPackFile(theme),
      createdAt: typeof item.createdAt === "number" && Number.isFinite(item.createdAt) ? item.createdAt : 0,
    });
  }
  return out.slice(0, MAX_SAVED_THEMES);
}

export async function listSavedThemes(kv: KvLike): Promise<SavedTheme[]> {
  return readSavedThemes(await kv.get(THEMES_KEY).catch(() => null));
}

export async function saveTheme(kv: KvLike, rawTheme: MadeTheme, id: string, now = Date.now()): Promise<SavedTheme> {
  const fixed = themeProblems(rawTheme).length ? autoFix(rawTheme) : rawTheme;
  const entry: SavedTheme = { id, name: fixed.name, theme: fixed, pack: toPackFile(fixed), createdAt: now };
  const existing = await listSavedThemes(kv);
  const next = [entry, ...existing.filter((t) => t.id !== id)].slice(0, MAX_SAVED_THEMES);
  await kv.set(THEMES_KEY, next);
  return entry;
}
