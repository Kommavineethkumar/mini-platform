// Shared files (Labs, `labsShelf`): "Share with <workspace>…" in a file's More menu, "Shared files" in the folder's, and what they
// open, and what teammates ask for (useAsks.ts). With the switch off, and in a personal workspace, none of it exists. Nothing about a file leaves this device before
// "Share file" is pressed. docs/design/shared-files.md
import { useCollabRoom } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { api } from "../api";
import { useLabSwitch } from "../labSwitch";
import { lazyPanel } from "../lazyPanel";
import type { MoreRow } from "../MoreMenu";
import { normalizePath } from "../policy";
import { openNeeds, whyFor } from "./asks";
import { fetchCopy, OFFLINE, ShelfProblem } from "./copy";
import { type Device, deviceFor, type OwnFile } from "./device";
import { lookAt, readOwn, saveCopy } from "./disk";
import { type Bytes, type Desk, type ListRoom, shareFile, shelfWords, stopSharing, sweep, updateCopy } from "./jobs";
import { openRoom, teamName, useRoom, useTeam } from "./rooms";
import { checkFile, cleanWhy, copyRoom, filterRows, markOf, type Marks, mayStop, plural, sha256, type SharedFile, SHELF_ROOM, shelfRows } from "./shelf";
import type { ShelfHost } from "./ShelfSheet";
import { askWords, useAsks } from "./useAsks";
import "./shelf.css";

export const SHELF_KEY = "labsShelf";
const ShelfSheet = lazyPanel(() => import("./ShelfSheet").then((m) => m.ShelfSheet));
const ShareDialog = lazyPanel(() => import("./ShareDialog").then((m) => m.ShareDialog));
const ShareMany = lazyPanel(() => import("./ShareMany").then((m) => m.ShareMany));
const ChooseFile = lazyPanel(() => import("./ChooseFile").then((m) => m.ChooseFile));

export interface ShelfNeeds {
  /** The open folder: where a copy is saved. */
  folder: string;
  workspace: string | undefined;
  narrow: boolean;
  /** This workspace has a folder here. Without one, shared files can still be read. */
  hasFolder: boolean;
  /** No other change is running and this render still shows what is open. */
  available: () => boolean;
  run: (work: (current: () => boolean) => Promise<void>, onError: (words: string) => void) => Promise<void>;
  holdsDraft: (path: string) => boolean;
  /** Read the folder on screen again. */
  refresh: () => void;
}
export interface Shelf {
  /** For the open file's More menu. */
  rows: (path: string) => MoreRow[];
  /** For the folder's. */
  folderRows: MoreRow[];
  /** For several picked files at once; not there while nothing can be shared. `done` runs once every one of them went. */
  many?: { label: string; open: (paths: string[], done: () => void) => void };
  /** Under the results of a search: shared files that match too. */
  found: (query: string) => ComponentChildren;
  /** View params that came while Files is open. True when they were for this. */
  asked: (params: unknown) => boolean;
  layer: ComponentChildren;
}
/** `ask` is the request a file is chosen for, as it was then: it may be closed meanwhile. */
type Open = { of: string } & ({ kind: "shelf"; pick?: string; query?: string } | { kind: "choose"; ask: AskOf } | { kind: "share"; path: string; ask?: AskOf } | { kind: "many"; paths: string[]; done: () => void });
interface AskOf { id: string; name: string; what: string; why: string }
type Ask = { shelf: true } | { share: string };

/** `{ shelf: true }` or `{ share: "<path in the workspace>" }`, from another app or a link. It opens something; it never shares. */
export function askOf(params: unknown): Ask | undefined {
  const p = params as { shelf?: unknown; share?: unknown } | null | undefined;
  if (typeof p?.share === "string") { try { const path = normalizePath(p.share); return path ? { share: path } : undefined; } catch { return undefined; } }
  return p?.shelf === true ? { shelf: true } : undefined;
}

export function useShelf(needs: ShelfNeeds): Shelf {
  const on = useLabSwitch(SHELF_KEY);
  const team = useTeam(on);
  const scopeKey = team?.key, name = team ? teamName(team) : "";
  const { room, failed, retry } = useRoom(team ? SHELF_ROOM : null, scopeKey, checkFile);
  const live = useCollabRoom(room);
  const files = useMemo(() => shelfRows(live.entries), [live.entries]);
  const me = team?.self?.id ? { id: team.self.id, name: (team.self.name || "Someone").trim() || "Someone" } : undefined;
  const readOnly = !team?.capabilities.canWrite || !me || (!!room && live.readOnly);
  const state: ShelfHost["state"] = failed ? "failed" : !room || live.status === "loading" ? "loading" : live.status === "access-removed" || live.status === "closed" ? "removed" : live.status === "offline" ? "offline" : "live";

  const settled = state === "live" || state === "offline";
  const asks = useAsks({ scopeKey, files, me, live: state === "live", readOnly });

  // A layer belongs to the workspace it was opened in, and goes with it.
  const [open, setOpen] = useState<Open>();
  const of = `${needs.workspace ?? ""}\n${scopeKey ?? ""}`;
  const here = team && open?.of === of ? open : undefined;
  useEffect(() => { if (open && !here) setOpen(undefined); }, [open, here]);
  const close = () => setOpen(undefined);
  const showing = here?.kind === "shelf";

  // Work that is under way stops when the team changes or Files closes.
  const device = useMemo<Device | undefined>(() => scopeKey === undefined ? undefined : deviceFor(needs.workspace, scopeKey), [needs.workspace, scopeKey]);
  const visit = useRef(new AbortController());
  useEffect(() => { const mine = new AbortController(); visit.current = mine; return () => mine.abort(); }, [of]);
  const copies = useRef(new Map<string, Uint8Array<ArrayBuffer>>());
  useEffect(() => { copies.current.clear(); }, [of, showing]);
  const desk = (signal: AbortSignal = visit.current.signal): Desk => {
    if (!room || !device || !me || scopeKey === undefined) throw new ShelfProblem(OFFLINE);
    return { open: openRoom, list: room as unknown as ListRoom, device, scopeKey, me, signal };
  };

  // What the person has seen and saved. The marks of one visit stay until it ends, while the device already knows they were seen.
  const [marks, setMarks] = useState<Marks & { of: string }>();
  useEffect(() => {
    if (!device) return;
    let current = true;
    Promise.all([device.read("seen"), device.read("saved")]).then(([seen, saved]) => { if (current) setMarks({ of, seen, saved }); }, () => {});
    return () => { current = false; };
  }, [device, showing]);
  const ids = files.map((f) => `${f.id}:${f.version}`).join(" ");
  useEffect(() => {
    if (!showing || !settled || !device || marks?.of !== of) return;
    void device.change("seen", (seen) => { for (const id of Object.keys(seen)) delete seen[id]; for (const f of files) seen[f.id] = f.version; }).catch(() => {});
  }, [showing, settled, device, ids, marks?.of]);
  const mark = (file: SharedFile) => marks?.of === of ? markOf(file, marks, me?.id) : undefined;

  useEffect(() => {
    if (!room || !device || !me || state !== "live" || readOnly) return;
    void sweep(desk()).catch(() => {});
  }, [room, device, state === "live", readOnly]);

  // Which of my shares come from which file here, for "You already share this file".
  const [own, setOwn] = useState<{ of: string; files: Record<string, OwnFile> }>();
  useEffect(() => {
    if ((here?.kind !== "share" && here?.kind !== "many") || !device) return;
    let current = true;
    device.read("mine").then((all) => { if (current) setOwn({ of, files: all }); }, () => {});
    return () => { current = false; };
  }, [here?.kind, device]);

  // Asked for from outside: at the start, or while Files is open. It waits until the team is known.
  const [ask, setAsk] = useState<Ask | undefined>(() => askOf(mini.view?.params));
  const asked = useCallback((params: unknown) => { const next = askOf(params); if (next) setAsk(next); return !!next; }, []);
  useEffect(() => {
    if (!ask) return;
    setAsk(undefined);
    if (!on) mini.ui.toast("Shared files is off. Turn it on in Settings › Labs.");
    else if (!team) mini.ui.toast("Shared files needs a team workspace. This one is only yours.");
    else if ("shelf" in ask) setOpen({ of, kind: "shelf" });
    else if (readOnly) mini.ui.toast(`You can look at the files shared in ${name}, but not add one.`);
    else if (!needs.hasFolder) mini.ui.toast("Choose a folder for this workspace first. Files shares from there.");
    else setOpen({ of, kind: "share", path: ask.share });
  }, [ask]);

  const readCopy = useCallback(async (file: SharedFile, signal: AbortSignal) => {
    const held = copies.current.get(file.copy);
    if (held) return held;
    if (scopeKey === undefined || !device) throw new ShelfProblem(OFFLINE);
    try {
      const bytes = await fetchCopy(openRoom, copyRoom(file.copy), scopeKey, file, signal);
      if (!signal.aborted) copies.current.set(file.copy, bytes);
      return bytes;
    } finally { void device.forget(copyRoom(file.copy)).catch(() => {}); } // Looking at a file leaves no copy of it here.
  }, [scopeKey, device]);

  if (!team || scopeKey === undefined) return { rows: () => [], folderRows: [], many: undefined, found: () => null, asked, layer: null };

  /** One change of the folder at a time, like every other change in Files. */
  const onDisk = <T,>(work: () => Promise<T>): Promise<T> => new Promise<T>((resolve, reject) => {
    if (!needs.available()) { reject(new ShelfProblem("Files is busy with another change. Try again in a moment.")); return; }
    void needs.run(async () => { resolve(await work()); }, (words) => reject(new ShelfProblem(words)));
  });
  const into = needs.folder ? needs.folder.slice(needs.folder.lastIndexOf("/") + 1) : "the workspace folder";
  const host: ShelfHost = {
    team: name, scopeKey, me, rows: files, state, retry, readOnly, mark, into, canSave: needs.hasFolder, words: shelfWords,
    mayStop: (file) => mayStop(file, me?.id, team.role),
    open: readCopy,
    save: (file, bytes) => onDisk(async () => {
      const path = await saveCopy(file.name, bytes, needs.folder, needs.workspace);
      needs.refresh();
      await device?.change("saved", (all) => { all[file.id] = file.version; }).catch(() => {});
      setMarks((now) => now && { ...now, saved: { ...now.saved, [file.id]: file.version } });
      return { path, name: path.slice(path.lastIndexOf("/") + 1) };
    }),
    unsave: (saved) => onDisk(async () => { await api.trashItem(saved.path); needs.refresh(); }),
    own: async (file) => {
      const mine = (await device?.read("mine"))?.[file.id];
      if (!mine) return undefined;
      const facts = await lookAt(mine.path, needs.workspace);
      if (typeof facts === "string") return { kind: "gone" };
      if (facts.size === mine.size && facts.mtime === mine.mtime) return { kind: "same", path: mine.path };
      // Saved again with the same words in it is not a change.
      const same = facts.size === file.size && await sha256((await readOwn(mine.path, needs.workspace)).bytes) === file.sha256;
      if (same) await device?.change("mine", (all) => { all[file.id] = { path: mine.path, ...facts }; });
      return { kind: same ? "same" : "changed", path: mine.path };
    },
    draft: needs.holdsDraft,
    update: async (file, onPart) => {
      const work = desk(), mine = (await work.device.read("mine"))[file.id];
      if (!mine) throw new ShelfProblem("This device doesn't know which file this copy came from.");
      const next = await updateCopy(work, file.id, await readOwn(mine.path, needs.workspace), onPart);
      return next ? "Updated. Teammates see the new version now." : "The shared copy already holds what your file says.";
    },
    stop: async (file) => { await stopSharing(desk(), file); asks.forget(file.id); mini.ui.toast(`Stopped sharing ${file.name}`); },
    asks,
    needed: {
      me: me?.id, readOnly, online: asks.online && state === "live", takeBack: asks.takeBack, putBack: asks.putBack, words: askWords,
      mayRemove: team.role === "owner" || team.role === "admin" || team.role === "manager",
      answer: needs.hasFolder ? (ask) => setOpen({ of, kind: "choose", ask: { id: ask.id, name: ask.by.name, what: ask.what, why: cleanWhy(whyFor(ask)) } }) : undefined,
    },
  };
  /** Share one file. It stops when the person says so, and when the team changes. */
  const send = async (file: Bytes, why: string, onPart: (done: number, of: number) => void, signal: AbortSignal) => {
    const stop = new AbortController(), end = () => stop.abort(), visitEnds = visit.current.signal;
    signal.addEventListener("abort", end);
    visitEnds.addEventListener("abort", end);
    try { return await shareFile(desk(stop.signal), file, why, onPart); }
    finally { signal.removeEventListener("abort", end); visitEnds.removeEventListener("abort", end); }
  };
  const wait = state === "live" ? undefined : state === "loading" ? "Connecting to your workspace…" : state === "removed" ? `You no longer have access to ${name}.` : "You're offline. You can share this when you're connected.";
  const toShelf = () => setOpen({ of, kind: "shelf" });

  const fresh = files.filter((f) => mark(f) === "New").length;
  const wanted = openNeeds(asks.needs);
  const news = [fresh ? `${fresh} new` : "", wanted ? `${wanted} needed` : ""].filter(Boolean).join(" · ") || (files.length ? plural(files.length, "file") : "");
  const sharedFrom = (path: string) => own?.of === of ? files.find((f) => f.by.id === me?.id && own.files[f.id]?.path === path) : undefined;
  const layer = (): ComponentChildren => {
    if (here?.kind === "shelf") return <ShelfSheet key={of} host={host} first={here.pick} query={here.query} narrow={needs.narrow} onClose={close} />;
    if (here?.kind === "choose") return <ChooseFile key={here.ask.id} name={here.ask.name} what={here.ask.what} start={needs.folder} onPick={(path) => setOpen({ of, kind: "share", path, ask: here.ask })} onClose={toShelf} />;
    if (here?.kind === "many") return <ShareMany key={of} paths={here.paths} workspace={needs.workspace} team={name} wait={wait} draft={needs.holdsDraft} shared={(path) => !!sharedFrom(path)}
      share={send} say={(words) => mini.ui.toast(words)} onDone={() => { close(); here.done(); }} onClose={close} />;
    if (here?.kind !== "share") return null;
    const { path, ask } = here, already = sharedFrom(path);
    return <ShareDialog key={path} path={path} workspace={needs.workspace} team={name} draft={needs.holdsDraft(path)} wait={wait}
      request={ask && { ...ask, gone: asks.state === "ready" && !asks.needs.some((n) => n.ask.id === ask.id) }}
      onShelf={already ? () => setOpen({ of, kind: "shelf", pick: already.id }) : undefined}
      share={async (file, why, onPart, signal) => {
        const shared = await send(file, why, onPart, signal);
        if (!ask) { close(); mini.ui.toast(`Shared ${file.name} with ${name}`); return; }
        // The file is there either way. Only saying what it is for can still go wrong.
        const linked = await asks.answer(ask.id, shared).catch(() => false);
        toShelf();
        mini.ui.toast(linked ? `Shared ${file.name} for ${ask.name}` : `Shared ${file.name} with ${name}`);
      }} onClose={ask ? toShelf : close} />;
  };
  return {
    rows: (path) => readOnly ? [] : [{ key: "share-file", label: `Share with ${name}…`, icon: "users", onSelect: () => setOpen({ of, kind: "share", path }) }],
    folderRows: [{ key: "shelf", label: "Shared files", icon: "users", ...(settled && news ? { sub: news } : {}), onSelect: () => setOpen({ of, kind: "shelf" }) }],
    many: readOnly ? undefined : { label: `Share with ${name}…`, open: (paths, done) => setOpen({ of, kind: "many", paths, done }) },
    found: (query) => {
      const hits = query.trim().length > 1 ? filterRows(files, query).length : 0;
      return hits ? <p class="muted shelf-found"><button type="button" class="shelf-link" onClick={() => setOpen({ of, kind: "shelf", query: query.trim() })}>{hits === 1 ? "1 shared file matches too" : `${hits} shared files match too`}</button></p> : null;
    },
    asked,
    layer: layer(),
  };
}
