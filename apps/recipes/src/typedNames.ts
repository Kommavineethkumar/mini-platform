// The folder, file or note that is called exactly what was typed: asked of Files and Notes on this device, by the words alone. Of what
// they answer only the name and the place are looked at. Pure, but for the call it is given.
import { folderPath, NOTE_ID } from "./core";
import type { NameKind, NamedThing, NamesOf } from "./typedFill";

type Call = (action: string, input: Record<string, unknown>) => Promise<unknown>;
/** A name shorter than this is in too many places to look for. */
const LEAST = 2, NAME_MAX = 100;
/** The bar waits 2.5 seconds in all. */
const WAIT_MS = 1_200;
/** How far down and into how many folders it is looked for, as the launcher's own search for folders does. */
const LEVELS = 3, LOOKS = 30;
/** Folders of parts a project is built from, with thousands inside. */
const HEAVY: ReadonlySet<string> = new Set(["node_modules", "target", "dist", "build", "vendor"]);

const fold = (s: string): string => s.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
const list = (out: unknown, key: string): Record<string, unknown>[] => { const v = (out as Record<string, unknown> | null)?.[key]; return Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []; };
const inTime = <T,>(p: Promise<T>): Promise<T> => { let t: ReturnType<typeof setTimeout>; return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new Error("no answer in time")), WAIT_MS); })]).finally(() => clearTimeout(t)); };

export const namesHere = (call: Call): NamesOf => async (kind: NameKind, name: string): Promise<NamedThing[]> => {
  if ([...name].length < LEAST || name.length > NAME_MAX) return [];
  const want = fold(name);
  if (kind === "note") {
    return list(await inTime(call("notes.search.v1", { query: name, limit: 50 })), "notes")
      .flatMap((n) => (typeof n.id === "string" && NOTE_ID.test(n.id) && typeof n.title === "string" && fold(n.title) === want ? [{ value: n.id, title: n.title }] : []));
  }
  // Folder by folder from the top, as Files lists them: names only, and no file is opened to look into it.
  const found: NamedThing[] = [], until = Date.now() + WAIT_MS;
  let level = [""], left = LOOKS;
  for (let deep = 0; deep < LEVELS && level.length && left > 0 && Date.now() < until; deep++) {
    const now = level.slice(0, left);
    left -= now.length;
    const entries = (await Promise.all(now.map((path) => inTime(call("files.list.v1", path ? { path } : {})).then((r) => list(r, "entries"), () => [])))).flat();
    level = [];
    for (const e of entries) {
      const at = typeof e.path === "string" && e.hidden !== true && e.blocked !== true ? folderPath(e.path) : null, title = at?.split("/").pop() ?? "";
      if (!at || !title) continue;
      if (e.kind === "dir" && !HEAVY.has(title)) level.push(at);
      if ((e.kind === "dir") !== (kind === "folder")) continue;
      const called = [at, title, ...(kind === "path" ? [title.replace(/(?!^)\.[^.]+$/, "")] : [])];
      if (called.some((t) => fold(t) === want)) found.push({ value: at, title: name.includes("/") ? at : title });
    }
  }
  return found;
};
