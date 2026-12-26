// Shared files (Labs, `labsShelf`): "Share with <workspace>…" in a file's More menu, "Shared files" in the folder's, and what they
// open, and what teammates ask for (useAsks.ts). With the switch off, and in a personal workspace, none of it exists. Nothing about a file leaves this device before
// "Share file" is pressed. docs/design/shared-files.md
import { useCollabRoom } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { api } from "../api";
import { useLabSwitch } from "../labSwitch";
import { lazyPanel } from "../lazyPanel";
import type { MoreRow } from "../MoreMenu";
import { normalizePath } from "../policy";
import { type Need, openNeeds, whyFor } from "./asks";
import { fetchCopy, OFFLINE, ShelfProblem } from "./copy";
import { type Device, deviceFor, type OwnFile } from "./device";
import { lookAt, readOwn, saveCopy } from "./disk";
import { sharedApi } from "./gather";
import { type Bytes, type Desk, type ListRoom, shareFile, shelfWords, stopSharing, sweep, tidyVersions, updateCopy } from "./jobs";
import { isNewNeed, isNews, newsWords, note, shareKeyOf } from "./look";
import { openRoom, scopeNow, teamName, useRoom, useTeam } from "./rooms";
import { CAN_OPEN_APPS } from "./sent";
import { checkFile, cleanLine, cleanWhy, copyRoom, filterRows, markOf, type Marks, mayStop, plural, sha256, type SharedFile, SHELF_ROOM, shelfRows } from "./shelf";
import type { ShelfHost } from "./host";
import type { ShareDialogProps } from "./ShareDialog";
import { askWords, useAsks } from "./useAsks";
import type { Placing } from "./placing";
import { notePlace } from "./teamHere";
import { useWords } from "./useWords";
import { checkStory, type Told, toldRows, VERSIONS_ROOM, type Version } from "./versions";
import { keep, leafOf, lookAtYours, putBackYours, readYours, replaceYours, saveBeside } from "./yours";
import "./shelf.css";

export const SHELF_KEY = "labsShelf";
/** How long a teammate's file waits for the workspace it is in. */
const SWITCH_MS = 5000;
const NOTHING: Told = {};
const later = (a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>): Record<string, number> => {
  const out = { ...a };
  for (const [id, n] of Object.entries(b)) out[id] = Math.max(n, out[id] ?? 0);
  return out;
};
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
  /** What this device knows of `path` and the team: shared by the person, or a copy of what a teammate shared. */
  about: (path: string) => Promise<{ id: string; team: string; at: number; by?: string }[]>;
  open: (id: string) => void;
  /** For the folder's. */
  folderRows: MoreRow[];
  /** What is new in Shared files, in words, for the button of the menu that holds it: empty for nothing, left out without a team. */
  news?: string;
  /** For several picked files at once; not there while nothing can be shared. `done` runs once every one of them went. */
  many?: { label: string; open: (paths: string[], done: () => void) => void };
  /** Under the results of a search: shared files that match too. */
  found: (query: string) => ComponentChildren;
  /** View params that came while Files is open. True when they were for this. */
  asked: (params: unknown) => boolean;
  /** An intent that came to this view. Words another app sent are for this. */
  hear: (intent: unknown) => void;
  layer: ComponentChildren;
}
/** `ask` is the request a file is chosen for, as it was then: it may be closed meanwhile. */
type Open = { of: string } & ({ kind: "shelf"; pick?: string; /** `pick` came from a teammate, through Mini; new each time. */ sent?: number; query?: string; /** `pick` was words from another app a moment ago. */ from?: { app: string; open?: () => void } } | { kind: "choose"; ask: AskOf } | { kind: "share"; path: string; ask?: AskOf } | { kind: "many"; paths: string[]; done: () => void });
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
  // For an agent, also with the switch off: it is told so then. What answers is fetched with the first question.
  useLayoutEffect(() => {
    const offs = [mini.handle("files.shared.list.v1", async (input, ctx) => (await import("./agentRead")).listShared(input, ctx)),
      mini.handle("files.shared.read.v1", async (input, ctx) => (await import("./agentRead")).readShared(input, ctx))];
    return () => { for (const off of offs) off(); };
  }, []);
  const team = useTeam(on);
  const scopeKey = team?.key, name = team ? teamName(team) : "";
  const { room, failed, retry } = useRoom(team ? SHELF_ROOM : null, scopeKey, checkFile);
  const live = useCollabRoom(room);
  const files = useMemo(() => shelfRows(live.entries), [live.entries]);
  // A name with a mark that doesn't show, or a very long one, would have everything this person writes refused by `isPerson`.
  const me = team?.self?.id ? { id: team.self.id, name: cleanLine(team.self.name, 200) || "Someone" } : undefined;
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
  /** What this person just shared, updated or answered with, until Mini has heard of it: the shared file is on screen then. */
  const did = useRef<{ file: string; words: string }>(), onShow = useRef(showing);
  onShow.current = showing;
  // What changed in each version (versions.ts). Only Shared files shows it, so the room is open with it.
  const versions = useRoom(showing ? VERSIONS_ROOM : null, scopeKey, checkStory);
  const { entries: stories, status: storiesStatus } = useCollabRoom(versions.room);
  const told = useMemo(() => toldRows(stories, files), [stories, files]);

  // Who I am here, for Mini's search: its worker reads the list as this device last had it (teamHere.ts).
  useEffect(() => {
    if (state !== "live" || !team || !me || scopeKey === undefined) return;
    void notePlace(mini.kv, needs.workspace, scopeKey, { id: me.id, name }, Date.now()).catch(() => {});
  }, [state, scopeKey, me?.id, name]);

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

  // What the person has looked at and saved, on this device. A file is looked at when it is open. A request is once it is on screen:
  // the device knows it then, while its mark stays until the visit ends.
  const [marks, setMarks] = useState<Marks & { asked: Record<string, number>; of: string }>();
  const known = marks?.of === of ? marks : undefined;
  useEffect(() => {
    if (!device) return;
    let current = true;
    Promise.all([device.read("seen"), device.read("saved"), device.read("asked")]).then(([seen, saved, asked]) => {
      // Another view of Files may have noted more meanwhile; what this one has just noted stays.
      if (current) setMarks((now) => now?.of === of && showing ? { of, seen: later(now.seen, seen), saved: later(now.saved, saved), asked: now.asked } : { of, seen, saved, asked });
    }, () => {});
    return () => { current = false; };
  }, [device, showing]);
  const mark = (file: SharedFile) => known && markOf(file, known, me?.id);
  const newFiles = known && settled ? files.filter((f) => isNews(f, known, me?.id)) : [];
  const newNeeds = known && asks.state === "ready" ? asks.needs.filter((n) => isNewNeed(n, known.asked)) : [];
  const look = (now: SharedFile[]) => {
    if (!known || !now.length) return;
    const noted = now.map((f) => [f.id, f.version] as const), all = state === "live" ? new Set(files.map((f) => f.id)) : undefined;
    setMarks({ ...known, seen: { ...known.seen, ...Object.fromEntries(noted) } });
    void device?.change("seen", (seen) => note(seen, noted, all)).catch(() => {});
  };
  const lookAtNeeds = (now: Need[]) => {
    const all = asks.online ? new Set(asks.needs.map((n) => n.ask.id)) : undefined;
    if (known) void device?.change("asked", (asked) => note(asked, now.map((n) => [n.ask.id, n.ask.at] as const), all)).catch(() => {});
  };

  useEffect(() => {
    if (!room || !device || !me || state !== "live" || readOnly) return;
    void sweep(desk()).catch(() => {});
  }, [room, device, state === "live", readOnly]);

  // Once a visit to Shared files, with both lists there in full.
  const tidies = showing && state === "live" && storiesStatus === "live" && !readOnly && !!me;
  useEffect(() => { if (tidies) void tidyVersions(desk()).catch(() => {}); }, [tidies, of]);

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
    if (!on) mini.ui.toast("Shared files is off. Turn it on in Settings › Advanced › Labs.");
    else if (!team) mini.ui.toast("Shared files needs a team workspace. This one is only yours.");
    else if ("shelf" in ask) setOpen({ of, kind: "shelf" });
    else if (readOnly) mini.ui.toast(`You can look at the files shared in ${name}, but not add one.`);
    else if (!needs.hasFolder) mini.ui.toast("Choose a folder for this workspace first. Files shares from there.");
    else setOpen({ of, kind: "share", path: ask.share });
  }, [ask]);

  // A teammate's file, from Mini: "Go there", a hand-over, a mention, the team shelf. The key is their word: only the id of a share
  // is looked up, in this team's list and nowhere else, and it opens nothing but this sheet.
  const [sent, setSent] = useState<{ key: string | undefined; turn: number }>();
  const lately = useRef<{ key: string; until: number }>();
  useEffect(() => {
    let turn = 0;
    return sharedApi()?.onOpen((key) => setSent({ key: shareKeyOf(key), turn: ++turn }));
  }, []);
  const layered = here && here.kind !== "shelf" ? here.kind : undefined;
  const words = useWords({ workspace: needs.workspace, scopeKey, busy: !!layered, clear: close });
  const busyWith = layered ?? (words.sent ? "words" : undefined);
  useEffect(() => {
    if (!sent) return;
    // Something half done keeps its place. The file opens once that is closed.
    if (on && team && busyWith) { mini.ui.toast("Finish or close this first. The shared file opens after that."); return; }
    setSent(undefined);
    if (sent.key) lately.current = { key: sent.key, until: Date.now() + SWITCH_MS };
    if (!on) mini.ui.toast("Shared files is off. Turn it on in Settings › Advanced › Labs.");
    else if (!team) mini.ui.toast("Shared files needs a team workspace. This one is only yours.");
    else if (!sent.key) mini.ui.toast("That link doesn't lead to a shared file.");
    else setOpen({ of, kind: "shelf", pick: sent.key, sent: sent.turn });
  }, [sent, busyWith]);
  // A file that arrived just ahead of the switch into its workspace is looked for again there.
  useEffect(() => {
    const last = lately.current;
    lately.current = undefined;
    if (last && Date.now() < last.until && team) setSent({ key: last.key, turn: Date.now() });
  }, [of]);
  const pickedHere = here?.kind === "shelf" && here.pick !== undefined && files.some((f) => f.id === here.pick);
  useEffect(() => { if (pickedHere) lately.current = undefined; }, [pickedHere]);

  const readCopy = useCallback(async (file: Version | SharedFile, signal: AbortSignal) => {
    const held = copies.current.get(file.copy);
    if (held) return held;
    if (scopeKey === undefined || !device) throw new ShelfProblem(OFFLINE);
    try {
      const bytes = await fetchCopy(openRoom, copyRoom(file.copy), scopeKey, file, signal);
      if (!signal.aborted) copies.current.set(file.copy, bytes);
      return bytes;
    } finally { void device.forget(copyRoom(file.copy)).catch(() => {}); } // Looking at a file leaves no copy of it here.
  }, [scopeKey, device]);

  /** One change of the folder at a time, like every other change in Files. */
  const onDisk = <T,>(work: () => Promise<T>): Promise<T> => new Promise<T>((resolve, reject) => {
    if (!needs.available()) { reject(new ShelfProblem("Files is busy with another change. Try again in a moment.")); return; }
    void needs.run(async () => { resolve(await work()); }, (words) => reject(new ShelfProblem(words)));
  });
  const into = needs.folder ? leafOf(needs.folder) : "the workspace folder";
  /** Words from another app: the dialog, also where they can't be shared, so they are not lost and the person knows why. */
  const wordsLayer = (share: ShareDialogProps["share"], wait?: string): ComponentChildren => {
    const { sent } = words;
    if (!sent) return null;
    const personal = scopeNow()?.kind === "personal";
    const closed = !on ? { says: "Shared files is off, so nothing was shared. Turn it on in Settings › Advanced › Labs, then come back here.", label: "Open Labs", open: () => mini.ui.openView({ app: "core", view: "settings", params: { section: "labs", row: "lab-sharedfiles" } }) }
      : !team ? { says: personal ? "This workspace is only yours, so nothing was shared. Go to a team workspace and send it from there." : "Shared files can't be opened here right now, so nothing was shared." }
        : readOnly ? { says: `You can look at the files shared in ${name}, but not add one. Nothing was shared.` } : undefined;
    return <ShareDialog key={sent.id} path="" workspace={needs.workspace} team={name || "your team"} scopeKey={readOnly ? undefined : scopeKey} files={files} draft={false} wait={wait} share={share} onClose={words.done}
      words={{ sent, closed, save: needs.hasFolder ? async (file) => {
        const path = await onDisk(() => saveCopy(file.name, file.bytes, needs.folder, needs.workspace));
        needs.refresh();
        words.done();
        mini.ui.toast(`Saved as ${leafOf(path)} in ${into}. Nothing was shared.`);
      } : undefined }} />;
  };

  if (!team || scopeKey === undefined || !device) return { rows: () => [], about: async () => [], open: () => {}, folderRows: [], many: undefined, found: () => null, asked, hear: words.hear, layer: wordsLayer(async () => { throw new ShelfProblem(OFFLINE); }) };

  /** Which version of a file the person has a copy of, or none again. */
  const saved = async (id: string, version: number | undefined) => {
    const edit = (all: Record<string, number>) => { if (version === undefined) delete all[id]; else all[id] = version; };
    await device?.change("saved", edit).catch(() => {});
    setMarks((now) => { if (!now) return now; const next = { ...now.saved }; edit(next); return { ...now, saved: next }; });
  };
  const host: ShelfHost = {
    team: name, scopeKey, me, device, rows: files, state, retry, readOnly, mark, news: newFiles, look, into, canSave: needs.hasFolder, words: shelfWords,
    mayStop: (file) => mayStop(file, me?.id, team.role),
    open: readCopy,
    save: (file, bytes) => onDisk(async () => {
      const path = await saveCopy(file.name, bytes, needs.folder, needs.workspace), notes = device;
      needs.refresh();
      const was = { version: (await notes.read("saved"))[file.id], kept: (await notes.read("kept"))[file.id] };
      await keep(notes, file.id, { path, version: file.version, sha256: file.sha256 });
      await saved(file.id, file.version);
      return { path, name: leafOf(path), was };
    }),
    saveBefore: (file, bytes) => onDisk(async () => {
      const path = await saveCopy(file.name, bytes, needs.folder, needs.workspace);
      needs.refresh();
      return { path, name: leafOf(path) };
    }),
    unsave: (file, copy) => onDisk(async () => {
      await api.trashItem(copy.path);
      needs.refresh();
      if (!copy.was) return;
      await keep(device, file.id, copy.was.kept);
      await saved(file.id, copy.was.version);
    }),
    told: (file) => told.get(file.id) ?? NOTHING,
    openBefore: async (_file, before, signal) => {
      try { return await readCopy(before, signal); }
      catch (e) { throw signal.aborted || state !== "live" ? e : new ShelfProblem(`Version ${before.version} is not there any more, or not in full.`); }
    },
    yours: (file) => lookAtYours(device, file, needs.workspace),
    readYours: (file) => readYours(device, file, needs.workspace),
    replace: (file, bytes) => onDisk(async () => {
      const notes = device, kept = (await notes.read("kept"))[file.id];
      if (kept && needs.holdsDraft(kept.path)) return { kind: "draft" as const };
      const out = await replaceYours(notes, file, bytes, needs.workspace);
      if (out.kind === "replaced" || out.kind === "same") { needs.refresh(); await saved(file.id, file.version); }
      return out;
    }),
    putBack: (file, replaced) => onDisk(async () => {
      if (needs.holdsDraft(replaced.path)) throw new ShelfProblem("Your copy is open with edits that are not saved, so it stays as it is now.");
      await putBackYours(device, file.id, replaced, needs.workspace);
      needs.refresh();
      await saved(file.id, replaced.was.version);
    }),
    beside: (file, bytes) => onDisk(async () => {
      const notes = device, was = { version: (await notes.read("saved"))[file.id], kept: (await notes.read("kept"))[file.id] };
      const path = await saveBeside(notes, file, bytes, needs.workspace);
      needs.refresh();
      await saved(file.id, file.version);
      return { path, name: leafOf(path), was };
    }),
    own: async (file) => {
      const mine = (await device.read("mine"))?.[file.id];
      if (!mine) return undefined;
      const facts = await lookAt(mine.path, needs.workspace);
      if (typeof facts === "string") return { kind: "gone" };
      if (facts.size === mine.size && facts.mtime === mine.mtime) return { kind: "same", path: mine.path };
      // Saved again with the same words in it is not a change.
      const same = facts.size === file.size && await sha256((await readOwn(mine.path, needs.workspace)).bytes) === file.sha256;
      if (same) await device.change("mine", (all) => { all[file.id] = { path: mine.path, ...facts }; });
      return { kind: same ? "same" : "changed", path: mine.path };
    },
    draft: needs.holdsDraft,
    // Only while the file is on show, and once. What was done, never what is in it.
    did: (file, words) => { const last = did.current; did.current = undefined; if (words ?? last?.file === file.id) sharedApi()?.did?.(words ?? last?.words ?? ""); },
    from: here?.kind === "shelf" && here.from && here.pick ? { file: here.pick, ...here.from } : undefined,
    readMine: async (file) => {
      const mine = (await device.read("mine"))[file.id];
      if (!mine) throw new ShelfProblem("This device doesn't know which file this copy came from.");
      return await readOwn(mine.path, needs.workspace);
    },
    update: async (file, next, note, back, onPart) => {
      const done = await updateCopy(desk(), file.id, next, { onPart, note, ...(back === undefined ? {} : { back: true }) });
      if (!done) return "The shared copy already holds this.";
      if (onShow.current) did.current = { file: file.id, words: back === undefined ? "updated the file" : "brought back an earlier version" };
      return back === undefined ? "Updated. Teammates see the new version now." : `Version ${back} is back, as version ${done.version}.`;
    },
    stop: async (file) => { await stopSharing(desk(), file); sharedApi()?.gone?.(file.id); asks.forget(file.id); mini.ui.toast(`Stopped sharing ${file.name}`); },
    asks,
    needed: {
      isNew: (need) => newNeeds.some((n) => n.ask.id === need.ask.id), look: lookAtNeeds,
      me: me?.id, readOnly, online: asks.online && state === "live", takeBack: asks.takeBack, putBack: asks.putBack, words: askWords,
      mayRemove: team.role === "owner" || team.role === "admin" || team.role === "manager",
      answer: needs.hasFolder ? (ask) => setOpen({ of, kind: "choose", ask: { id: ask.id, name: ask.by.name, what: ask.what, why: cleanWhy(whyFor(ask)) } }) : undefined,
    },
  };
  /** Share one file, and put it in its group. It stops when the person says so, and when the team changes. */
  const send = async (file: Bytes, why: string, onPart: (done: number, of: number) => void, signal: AbortSignal, placing?: Placing) => {
    const stop = new AbortController(), end = () => stop.abort(), visitEnds = visit.current.signal;
    signal.addEventListener("abort", end);
    visitEnds.addEventListener("abort", end);
    try {
      const shared = await shareFile(desk(stop.signal), file, why, onPart, !!sharedFrom(file.path));
      // It is shared either way. Only its group can still go wrong.
      return { ...shared, astray: placing && !await placing.put(shared.id).then(() => true, () => false) ? placing.name : undefined };
    }
    finally { signal.removeEventListener("abort", end); visitEnds.removeEventListener("abort", end); }
  };
  const wait = state === "live" ? undefined : state === "loading" ? "Connecting to your workspace…" : state === "removed" ? `You no longer have access to ${name}.` : "You are offline. You can share this when you are back online.";
  const astray = (group: string | undefined) => group === undefined ? "" : `, but not in “${group}”. You can move it there from its menu in Shared files`;
  const toShelf = () => setOpen({ of, kind: "shelf" });

  const fresh = newFiles.length;
  const wanted = openNeeds(asks.needs);
  const news = [fresh ? `${fresh} new` : "", wanted ? `${wanted} needed` : ""].filter(Boolean).join(" · ") || (files.length ? plural(files.length, "file") : "");
  const sharedFrom = (path: string) => own?.of === of ? files.find((f) => f.by.id === me?.id && own.files[f.id]?.path === path) : undefined;
  const layer = (): ComponentChildren => {
    if (here?.kind === "shelf") return <ShelfSheet key={of} host={host} first={here.pick} sent={here.sent} query={here.query} narrow={needs.narrow} onClose={close} />;
    if (here?.kind === "choose") return <ChooseFile key={here.ask.id} name={here.ask.name} what={here.ask.what} start={needs.folder} onPick={(path) => setOpen({ of, kind: "share", path, ask: here.ask })} onClose={toShelf} />;
    if (here?.kind === "many") return <ShareMany key={of} paths={here.paths} workspace={needs.workspace} team={name} scopeKey={scopeKey} files={files} wait={wait} draft={needs.holdsDraft} shared={(path) => !!sharedFrom(path)}
      share={send} say={(words) => mini.ui.toast(words)} onDone={() => { close(); here.done(); }} onClose={close} />;
    if (here?.kind !== "share") return wordsLayer(async (file, why, onPart, signal, placing) => {
      const sent = words.sent, shared = await send(file, why, onPart, signal, placing);
      words.done();
      did.current = { file: shared.id, words: "shared the file" };
      const app = sent?.from, back = sent?.back;
      setOpen({ of, kind: "shelf", pick: shared.id, ...(sent?.app ? { from: { app: sent.app, ...(CAN_OPEN_APPS && app && back ? { open: () => mini.ui.openView({ app, view: back.view, params: back.params }) } : {}) } } : {}) });
      mini.ui.toast(`Shared ${file.name} with ${name}${astray(shared.astray)}`);
    }, wait);
    const { path, ask } = here, already = sharedFrom(path);
    return <ShareDialog key={path} path={path} workspace={needs.workspace} team={name} scopeKey={readOnly ? undefined : scopeKey} files={files} draft={needs.holdsDraft(path)} wait={wait}
      request={ask && { ...ask, gone: asks.state === "ready" && !asks.needs.some((n) => n.ask.id === ask.id) }}
      onShelf={already ? () => setOpen({ of, kind: "shelf", pick: already.id }) : undefined}
      share={async (file, why, onPart, signal, placing) => {
        const shared = await send(file, why, onPart, signal, placing);
        if (!ask) { close(); mini.ui.toast(`Shared ${file.name} with ${name}${astray(shared.astray)}`); return; }
        // The file is there either way. Only saying what it is for can still go wrong.
        const linked = await asks.answer(ask.id, shared).catch(() => false);
        did.current = { file: shared.id, words: linked ? "shared the file for a request" : "shared the file" };
        // Beside the list the file shows at once. Narrow, the list with the request comes first.
        if (needs.narrow) toShelf(); else setOpen({ of, kind: "shelf", pick: shared.id });
        mini.ui.toast(`${linked ? `Shared ${file.name} for ${ask.name}` : `Shared ${file.name} with ${name}`}${astray(shared.astray)}`);
      }} onClose={ask ? toShelf : close} />;
  };
  return {
    rows: (path) => readOnly ? [] : [{ key: "share-file", label: `Share with ${name}…`, icon: "share", onSelect: () => setOpen({ of, kind: "share", path }) }],
    about: async (path) => {
      if (!device || !files.length) return [];
      const [mine, saved] = await Promise.all([device.read("mine"), device.read("kept")]);
      return files.flatMap((f) => f.by.id === me?.id ? mine[f.id]?.path === path ? [{ id: f.id, team: name, at: f.at }] : [] : saved[f.id]?.path === path ? [{ id: f.id, team: name, at: f.at, by: f.by.name }] : []);
    },
    open: (id) => setOpen({ of, kind: "shelf", pick: id }),
    folderRows: [{ key: "shelf", label: "Shared files", icon: "users", ...(settled && news ? { sub: news } : {}), onSelect: () => setOpen({ of, kind: "shelf" }) }],
    news: newsWords(fresh, newNeeds.length),
    many: readOnly ? undefined : { label: `Share with ${name}…`, open: (paths, done) => setOpen({ of, kind: "many", paths, done }) },
    found: (query) => {
      const hits = query.trim().length > 1 ? filterRows(files, query).length : 0;
      return hits ? <p class="muted shelf-found"><button type="button" class="shelf-link" onClick={() => setOpen({ of, kind: "shelf", query: query.trim() })}>{hits === 1 ? "1 shared file matches too" : `${hits} shared files match too`}</button></p> : null;
    },
    asked, hear: words.hear,
    layer: layer(),
  };
}
