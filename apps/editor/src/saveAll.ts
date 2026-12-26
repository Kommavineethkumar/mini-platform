// Save every file with unsaved edits in one press (More, "Save all files"). A file that needs an answer of its own first (a name,
// or which version to keep) is left as it is, and named afterwards.

export interface SaveTab { path: string; name: string; dirty: boolean; kind: string; draft?: boolean; external?: boolean; unavailable?: boolean; missing?: boolean; live?: boolean }

/** What a file needs before it can be saved, or null when nothing stands in the way. */
function waitsFor(t: SaveTab): string | null {
  if (t.draft || t.live) return "needs a name first";
  if (t.missing) return "was moved or deleted, so put it back or save a copy";
  if (t.unavailable) return "could not be opened, so save it as a copy";
  if (t.external) return "changed on disk, so choose which version to keep";
  return null;
}

const unsaved = (tabs: readonly SaveTab[]): SaveTab[] => tabs.filter((t) => t.kind === "text" && t.dirty);

/** The files one press saves. */
export const toSave = (tabs: readonly SaveTab[]): string[] => unsaved(tabs).filter((t) => !waitsFor(t)).map((t) => t.path);

const files = (n: number): string => `${n} ${n === 1 ? "file" : "files"}`;

/** What it did. `tabs`: as they are afterwards; `failed` files say why in their own notice. */
export function savedWords(done: number, tabs: readonly SaveTab[], failed: number): string {
  const said = failed ? `Saved ${done} of ${files(done + failed)}.` : `Saved ${files(done)}.`;
  const left = unsaved(tabs).filter((t) => waitsFor(t)), first = left[0];
  if (!first) return said.replace(/\.$/, "");
  return left.length === 1 ? `${said} ${first.name} ${waitsFor(first)}.` : `${said} ${left.length} more need an answer from you first.`;
}
