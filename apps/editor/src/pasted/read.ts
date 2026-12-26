// Reading a pasted text, and which of its folders is the workspace folder. Loaded with the first text.
import { placesInText, type TextPlaces } from "@mini/kit/src/places";
import { type FolderStat, insideWorkspace } from "@mini/kit/src/workspacePath";
import type { Where } from "./here";

/** How many of its full paths the host is asked about before the text counts as one from another computer. */
const ASKED = 3;

export async function readPlaces(text: string, stat: FolderStat, cwd?: string): Promise<{ found: TextPlaces; where: Where }> {
  const found = placesInText(text), folder = cwd ? await insideWorkspace(cwd, stat).catch(() => null) : null;
  const full = [...new Set(found.places.filter((p) => p.full).map((p) => `${p.drive ?? ""}${p.path}`))].slice(0, ASKED);
  let root: string | null = null;
  for (const p of full) {
    const rel = await insideWorkspace(p, stat).catch(() => null);
    // Without the drive, as the places have it.
    if (rel && p.endsWith(`/${rel}`)) { root = p.slice(0, -rel.length).replace(/^[A-Za-z]:/, ""); break; }
  }
  return { found, where: { root, ...(folder ? { folder } : {}) } };
}
