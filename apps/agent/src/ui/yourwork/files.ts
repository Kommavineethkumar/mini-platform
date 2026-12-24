// "@" + letters finds workspace files by name: the file in front and the open ones first, then what changed since the last commit,
// then what the Files search finds. Names only, never a file's text; a file is read when the person picks it. A lookup that does not
// answer gives nothing and is not asked again until the list opens anew.
import { useEffect, useRef, useState } from "preact/hooks";
import type { AtMention } from "../../core/templates";
import { type FileMatch, fileNameOf, fileSearchQuery, tabText } from "../composerAdd";
import type { Controller } from "../controller";
import { changedNow } from "./changed";
import { maySecret } from "./secrets";

/** How long typing must pause before a search, and how many letters it takes. */
const WAIT_MS = 200;
const MIN_LETTERS = 2;
const MAX_HITS = 6;

export interface NearFile { path: string; why: "front" | "open" | "changed" }
export interface FileHit { path: string; name: string; /** The folder, and why it is near. */ sub: string }

/** `cart.ts:12` as the file and the line. */
export function placeQuery(query: string): { path: string; line?: number } {
  const m = /^(.+?):(\d{1,7})(?::\d{1,5})?$/.exec(query), line = Number(m?.[2]);
  return m?.[1] && line >= 1 ? { path: m[1], line } : { path: query };
}
/** A name with an ending, or a path: it cannot be a bot's name. */
export const pathLike = (q: string): boolean => /[/\\]|\.[A-Za-z0-9]{1,8}$/.test(q);

/** `loose`: anywhere in the name. Else only where a word of it starts, so "@sam" does not offer every "sample". */
function matches(path: string, q: string, loose: boolean): boolean {
  if (q.includes("/")) return path.toLowerCase().includes(q.toLowerCase());
  const name = fileNameOf(path), all = name.toLowerCase(), low = q.toLowerCase();
  if (loose) return all.includes(low);
  for (let i = all.indexOf(low); i >= 0; i = all.indexOf(low, i + 1)) {
    if (i === 0 || /[-_. ]/.test(name[i - 1] ?? "") || (/[a-z0-9]/.test(name[i - 1] ?? "") && /[A-Z]/.test(name[i] ?? ""))) return true;
  }
  return false;
}

const WHY = { front: "in front in the Editor", open: "open in the Editor", changed: "changed" } as const;

export function fileHits(near: readonly NearFile[], found: readonly FileMatch[], query: string): FileHit[] {
  const q = placeQuery(query).path, loose = pathLike(q), out = new Map<string, FileHit>();
  const add = (path: string, why?: NearFile["why"]) => {
    if (out.has(path) || maySecret(path) || !matches(path, q, loose)) return;
    const name = fileNameOf(path), folder = path.slice(0, Math.max(0, path.length - name.length - 1));
    out.set(path, { path, name: tabText(name, 60), sub: `${tabText(folder, 60) || "Top of the workspace"}${why ? ` · ${WHY[why]}` : ""}` });
  };
  const starts = (p: string) => Number(fileNameOf(p).toLowerCase().startsWith(q.toLowerCase()));
  for (const why of ["front", "open", "changed"] as const) for (const f of near.filter((x) => x.why === why).sort((a, b) => starts(b.path) - starts(a.path))) add(f.path, why);
  for (const f of found) add(f.path);
  return [...out.values()].slice(0, MAX_HITS);
}

/** The files open in the Editor (its remembered tabs) and the changed ones. Never throws. */
export async function nearFiles(c: Pick<Controller, "mini" | "state">): Promise<NearFile[]> {
  const action = (c.state.actions ?? []).filter((a) => /^editor\.files\.recent\.v\d+$/.test(a.id) && a.sideEffect === "none").sort((a, b) => b.id.localeCompare(a.id))[0]?.id;
  const open = async (): Promise<NearFile[]> => {
    if (!action) return [];
    try {
      const res = await c.mini.invoke(action, {}), rows = res.status === "ok" ? (res.output as { files?: unknown } | null)?.files : undefined;
      return (Array.isArray(rows) ? rows : []).flatMap((f: { path?: unknown; active?: unknown } | null) => (typeof f?.path === "string" && !/^[/~]|^[a-z]+:/i.test(f.path) ? [{ path: f.path, why: f.active === true ? "front" as const : "open" as const }] : []));
    } catch { return []; }
  };
  const [tabs, changed] = await Promise.all([open(), changedNow(c)]);
  return [...tabs, ...(changed ?? []).flatMap((f): NearFile[] => (f.kind === "deleted" ? [] : [{ path: f.path, why: "changed" }]))];
}

/** `key`: the open list, undefined while it is closed or cannot hold files. */
export function useFileMentions(c: Controller, key: string | undefined, at: AtMention | undefined): { files: FileHit[]; waiting: boolean } {
  const query = at?.query.trim() ?? "", name = fileNameOf(placeQuery(query).path);
  const on = key !== undefined && typeof c.searchFiles === "function", can = on && name.length >= MIN_LETTERS;
  // `@file:` starts with the files that are open or changed; a search waits for two letters.
  const wanted = can || (on && at?.kind === "file");
  const [near, setNear] = useState<{ key: string; files: NearFile[] }>();
  const [found, setFound] = useState<{ key: string; name: string; files: FileMatch[] }>();
  const halted = useRef<string>();
  useEffect(() => {
    if (!wanted || key === undefined || near?.key === key) return;
    let stale = false;
    void nearFiles(c).then((files) => { if (!stale) setNear({ key, files }); });
    return () => { stale = true; };
  }, [c, wanted, key]);
  useEffect(() => {
    const q = can && halted.current !== key ? fileSearchQuery(name) : undefined;
    if (!q || key === undefined || (found?.key === key && found.name === name)) return;
    let stale = false;
    const t = setTimeout(() => {
      const none = () => { if (!stale) { halted.current = key; setFound({ key, name, files: [] }); } };
      c.searchFiles(q).then((files) => { if (files) { if (!stale) setFound({ key, name, files }); } else none(); }, none);
    }, WAIT_MS);
    return () => { stale = true; clearTimeout(t); };
  }, [c, can, key, name]);
  if (!wanted) return { files: [], waiting: false };
  const mine = found?.key === key ? found : undefined;
  return { files: fileHits(near?.key === key ? near.files : [], mine?.files ?? [], query), waiting: can ? halted.current !== key && mine?.name !== name : near?.key !== key };
}
