// Names from what is inside (Labs): the start of each file, read through Mini and only read, a few at a time, until the person
// stops it. Nothing is kept and nothing leaves the device.
import { mini } from "@mini/sdk";
import { joinPath, parentPath, pathSafety, WORKSPACE } from "../policy";
import type { PickedItem } from "../pick/names";
import { howOf, READS, readWords, whatIsInside, withOldName, type Found } from "./inside";
import { isWeak } from "./weak";

/** Files looked into at one go. A folder with more says so, and the rest come next time. */
export const MOST_FILES = 300;
const AT_ONCE = 4;
/** Pages and notes looked through for links to a file that would get another name. */
const PAGES = { most: 40, bytes: 128 * 1024 };

const bytesOf = (base64: string) => { const bin = atob(base64), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
async function piece(path: string, offset: number, length: number): Promise<{ bytes: Uint8Array; size: number; eof: boolean }> {
  const got = await mini.fs.read(`${WORKSPACE}/${path}`, { encoding: "base64", offset, length });
  return { bytes: bytesOf(got.data), size: got.size, eof: got.eof };
}

/** Do `work` for each item, a few at once, while `go` says so. */
async function each<T>(items: readonly T[], go: () => boolean, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => { while (next < items.length && go()) { const item = items[next++]; if (item !== undefined) await work(item); } }));
}

export const STOPPED = "Stopped before this one.";
export const GOOD = "Its name is good already.";

/** What is inside one item, or why it keeps its name, in words. */
async function lookInto(item: PickedItem): Promise<Found | string> {
  if (item.kind !== "file") return item.kind === "dir" ? "Folders keep their names." : "Links keep their names.";
  if (!isWeak(item.name)) return GOOD;
  const how = howOf(item.name), old = withOldName(item.name, undefined);
  if (!how) return old ?? "Files can't look inside this kind of file.";
  if (pathSafety(item.path).blocked) return "Files keeps this one closed.";
  try {
    const { start, end } = READS[how], head = await piece(item.path, 0, start), whole = head.eof || head.size <= start;
    const tail = end && !whole ? (await piece(item.path, Math.max(start, head.size - end), end)).bytes : undefined;
    return withOldName(item.name, whatIsInside(item.name, head.bytes, whole, tail)) ?? (how === "photo" ? "The photo does not say when it was taken." : how === "pdf" ? "This PDF has no title Files can read." : "Nothing inside says clearly what it is.");
  } catch { return old ?? "Files could not read it."; }
}

export interface Looked {
  found: ReadonlyMap<string, Found | string>;
  /** Paths another file in the folder names, with that file's name: a link there would stop working. */
  linked: ReadonlyMap<string, string>;
}

const escaped = (name: string) => [...new Set([name, encodeURI(name), encodeURIComponent(name), name.replace(/&/g, "&amp;")])];
/** Whether `text` names the file `name`, and not only a longer name that holds it. */
const names = (text: string, name: string) => escaped(name).some((one) => {
  for (let at = text.indexOf(one); at >= 0; at = text.indexOf(one, at + 1)) if (![text[at - 1], text[at + one.length]].some((next) => /[\p{L}\p{N}_]/u.test(next ?? ""))) return true;
  return false;
});

export async function lookInside(items: readonly PickedItem[], inFolder: ReadonlyMap<string, readonly string[]>, watch: { go: () => boolean; progress: (done: number) => void }): Promise<Looked> {
  const found = new Map<string, Found | string>(), linked = new Map<string, string>();
  let done = 0;
  await each(items, watch.go, async (item) => { found.set(item.path, await lookInto(item)); watch.progress(++done); });
  for (const item of items) if (!found.has(item.path)) found.set(item.path, STOPPED);
  const changing = items.filter((item) => typeof found.get(item.path) === "object");
  const pages = [...new Set(changing.map((item) => parentPath(item.path)))].flatMap((folder) => (inFolder.get(folder) ?? [])
    .filter((name) => /\.(md|markdown|mdx|html?)$/i.test(name) && !name.startsWith(".") && !pathSafety(joinPath(folder, name)).blocked).slice(0, PAGES.most).map((name) => ({ folder, name })));
  await each(pages, watch.go, async ({ folder, name }) => {
    try {
      const text = readWords((await piece(joinPath(folder, name), 0, PAGES.bytes)).bytes) ?? "";
      for (const item of changing) if (parentPath(item.path) === folder && item.name !== name && !linked.has(item.path) && names(text, item.name)) linked.set(item.path, name);
    } catch { /* A page that cannot be read says nothing about links. */ }
  });
  return { found, linked };
}
