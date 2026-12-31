// A PDF's home, the view's half (home.ts holds the rules): remembers where on the web the open PDF came from, notices that the
// file being opened is one the Reader knew by another path and brings what was kept there over (carry.ts), and finds a PDF that
// is missing. A file is taken for the same one only when its fingerprint is the same and the old path is empty: with both there
// it is a copy, and nothing is moved. Everything here waits for the PDF to be open; none of it holds the page back.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { insideWorkspace, isFullPath, type FolderStat } from "@mini/kit/src/workspacePath";
import { keptRecord } from "../shelf/keep";
import { api } from "../api";
import { basename, hostPath, WORKSPACE } from "../policy";
import { hostRead } from "../ranged";
import type { DocState, ReaderSession } from "../session";
import { offerAction } from "../toastActions";
import { moveBookmarks } from "../bookmarks";
import { another, asideOf } from "./another";
import { moveCite } from "../cite/kept";
import { pathId, type PlaceKv } from "../filePlace";
import { moveLine, readViews, viewsKey } from "../ownView";
import { readSpots, spotsKey } from "../spot";
import { carryOver, keepsHere, type CarryKv } from "./carry";
import { look } from "./look";
import { markLabs } from "./markLabs";
import { pdfsUnder, rank, theSame, type Entry, type FoundPdf } from "./folderPdfs";
import { asidesOf, EMPTY_HOME, homeOf, putAside, without, loadHome, movedTo, readPrint, relinked, sameFile, unlinked, updateHome, withPrint, withWeb, type Home, type WebHome } from "./home";

export interface HomeDeps {
  session: ReaderSession;
  /** The Study lab is on: excerpts are read and carried only then. */
  study: boolean;
  tell(text: string): void;
  /** The PDF at `from` is not there any more: a sidebar row that would open it has nothing to open. */
  left(from: string): void;
  /** Called before what is kept is put away: what is still being written goes into storage, and is read again after. */
  settle(): Promise<void>;
  /** The pins changed in storage. */
  pinsChanged(): void;
}

/** Looking for one missing PDF: its old path, the PDFs that may be it, and the very same file when there is one. */
export interface Hunt { path: string; busy: boolean; pdfs: FoundPdf[]; same: string | null; cut: boolean; failed?: true }

export interface HomeApi {
  /** The open PDF is another document than the one that was marked at its path, and the person has not said what to do with those marks. */
  other: { /** Put the marks away, to come back with their own PDF. */ clean(): void; /** They belong on this one. */ stay(): void } | null;
  /** Shows the marks of an earlier PDF at this path, and puts away what is here; undefined without any. */
  earlier?: () => void;
  /** Where the open PDF is from on the web, when the Browser said so. */
  web: WebHome | null;
  webOf(path: string): WebHome | null;
  /** The Browser handed the PDF at `path` over from this address. */
  arrived(path: string, web: WebHome): void;
  forgetWeb(): void;
  /** Goes up when what is kept for a PDF was moved in storage: read it again. */
  moves: number;
  hunt: Hunt | null;
  /** Look for the PDF that was at `path`. */
  find(path: string): void;
  stopFinding(): void;
  /** The missing PDF being looked for is the one at `to`. Resolves with whether it was put right. */
  isHere(to: string): Promise<boolean>;
}

const kvNow = (): CarryKv | undefined => { try { return mini.kv as unknown as CarryKv; } catch { return undefined; } };
const workspaceNow = (): string | undefined => { try { return mini.context?.workspace || undefined; } catch { return undefined; } };

const NO_LABS = { passed: false, sitting: false, paper: false, dates: false, drawn: true };

/** The path inside the workspace folder of a file another app names by its full path, or null when it is somewhere else. */
export async function workspacePathOf(full: string): Promise<string | null> {
  return isFullPath(full) ? insideWorkspace(full, ((p: string) => mini.fs.stat(p)) as unknown as FolderStat) : full;
}

/** A file as a person tells it from the one at `other`: its name, or its folder too when both have one name. */
export const namedApart = (path: string, other: string): string => (basename(path) === basename(other) ? path : basename(path));

/** "This PDF was renamed": said when it was asked for by the path it had before. */
export const renamedLine = (from: string, to: string): string =>
  basename(from) !== basename(to) ? `This PDF was renamed. It is ${basename(to)} now.` : `This PDF was moved. It is in ${to.includes("/") ? to.slice(0, to.lastIndexOf("/")) : "your workspace folder"} now.`;

/** What the other Labs tools keep: marks, a ribbon, a stamp, dates. */
const marksLine = (from: string, to: string): string => `What you kept on ${namedApart(from, to)} is here now.`;
export function carriedLine(c: { excerpts: number; pin: boolean; page: number; bookmarks: number; marks?: number }, from: string, to: string): string {
  const name = namedApart(from, to);
  if (c.excerpts) return c.excerpts === 1 ? `Your excerpt from ${name} is here now.` : `Your ${c.excerpts} excerpts from ${name} are here now.`;
  if (c.pin) return `Your pin and your places from ${name} are here now.`;
  if (c.bookmarks) return `Your ${c.bookmarks === 1 ? "bookmark" : `${c.bookmarks} bookmarks`} from ${name} ${c.bookmarks === 1 ? "is" : "are"} here now.`;
  if (c.marks) return marksLine(from, to);
  return c.page > 1 ? `Back at page ${c.page}, where you were in ${name}.` : "";
}

export function useHome(d: HomeDeps, s: Pick<DocState, "path" | "status" | "generation">): HomeApi {
  const deps = useRef(d);
  deps.current = d;
  const workspace = workspaceNow();
  const [home, setHome] = useState<{ ws: string | undefined; home: Home }>({ ws: undefined, home: EMPTY_HOME });
  const [moves, setMoves] = useState(0);
  const [hunt, setHunt] = useState<Hunt | null>(null);
  const [other, setOther] = useState<{ generation: number; path: string } | null>(null);
  /** Goes up when the open PDF is to be looked at again. */
  const [again, setAgain] = useState(0);
  const huntNow = useRef(0);
  const endUndo = useRef(() => {});
  /** The opening that "This PDF was renamed" was said for. */
  const said = useRef(-1);
  const known = home.ws === workspace ? home.home : EMPTY_HOME;

  const change = useCallback(async (ws: string, fn: (h: Home) => Home): Promise<Home | null> => {
    const kv = kvNow();
    if (!kv) return null;
    const next = await updateHome(kv, ws, fn);
    if (workspaceNow() === ws) setHome({ ws, home: next });
    return next;
  }, []);

  useEffect(() => {
    const kv = kvNow();
    if (!kv || !workspace) return;
    let live = true;
    void loadHome(kv, workspace).then((h) => { if (live) setHome({ ws: workspace, home: h }); }).catch(() => { /* nothing is known of these PDFs */ });
    return () => { live = false; };
  }, [workspace]);

  // The path a PDF has now, for a link that names the one it had before.
  useEffect(() => {
    const { session } = deps.current;
    session.renamedTo = async (path) => {
      const kv = kvNow(), ws = workspaceNow();
      return kv && ws ? movedTo(await loadHome(kv, ws), path) : undefined;
    };
    return () => { session.renamedTo = undefined; };
  }, []);

  // Only the last of these lines can be undone: what an earlier one moved may have been moved on since.
  const say = useCallback((text: string, undo: () => Promise<void>) => {
    endUndo.current();
    endUndo.current = offerAction(text, "Undo", () => void undo().catch(() => deps.current.tell("That could not be undone. Nothing was lost.")));
  }, []);

  /** What was kept at `from` goes to `to`, and `from` leads there from now on. The line to say about it, with its Undo. */
  const bring = useCallback(async (ws: string, kv: CarryKv, from: string, to: string): Promise<{ excerpts: number; pin: boolean; page: number; bookmarks: number; marks: number; left: number; undo(): Promise<void> }> => {
    const { session, study } = deps.current;
    const { generation } = session.state, open = session.state.path === to && session.inThisWorkspace() ? session.state : null;
    // Where the old path leads must be kept with it: nothing moves when that cannot be.
    await updateHome(kv, ws, (h) => h);
    const records = await api.library(30).then((r) => r.documents, () => []);
    const place = records.find((r) => r.path === from) ?? await keptRecord(from, ws).catch(() => undefined), here = records.find((r) => r.path === to) ?? (open ? undefined : await keptRecord(to, ws).catch(() => undefined));
    const carried = await carryOver(kv, ws, from, to, { study, title: open?.title ?? here?.title ?? "" });
    const marks = await moveBookmarks({ kv: kv as PlaceKv, workspace: ws, account: mini.context?.account }, await pathId(from), await pathId(to)).catch(() => null);
    // How it was looked at, and the line it was left at. Best effort, as they are kept.
    const account = mini.context?.account, went: (() => Promise<unknown>)[] = [];
    for (const [key, read] of [[viewsKey(account), readViews], [spotsKey(account), readSpots]] as const) {
      const move = async (a: string, b: string) => moveLine({ kv: kv as PlaceKv, workspace: ws }, key, read, await pathId(a), await pathId(b)).catch(() => false);
      if (await move(from, to)) went.push(() => move(to, from));
    }
    // Some of what is kept stayed: the old path is still where its own details are.
    const cited = carried.left ? null : await moveCite(kv, ws, from, to).catch(() => null);
    const labs = carried.left ? null : markLabs();
    const passed = labs && await import("./carryMarks").then((m) => m.carryMarks(kv, ws, from, to, labs)).catch(() => null);
    const before = await loadHome(kv, ws);
    // Some of it stayed: the old path is still where that is.
    if (!carried.left) await change(ws, (h) => relinked(h, from, to, Date.now()));
    // The page reached: only for a PDF that had none of its own yet, and a person who has not gone anywhere in it.
    let page = 0;
    if (place && open && session.state.generation === generation && session.startedAt === "first" && session.state.page === 1 && session.state.pages === place.pages) {
      page = place.page;
      if (place.rotation) session.setRotation(place.rotation);
      if (page > 1) session.goto(page);
    }
    // Found by the person before it was opened there ("Find it"): it opens at that page, and stands where it stood in the list.
    const put = place && !open && !here ? await api.putBack({ ...place, path: to }, Math.max(0, records.findIndex((r) => r.path === from))).then(() => true, () => false) : false;
    if (place && (open || here || put)) await api.forget(from).catch(() => { /* its row says itself that the file is gone */ });
    setMoves((n) => n + 1);
    if (carried.pin) deps.current.pinsChanged();
    if (!carried.left) deps.current.left(from);
    return {
      ...carried, page, bookmarks: marks?.count ?? 0, marks: passed?.count ?? 0,
      undo: async () => {
        await carried.undo();
        await marks?.undo();
        for (const back of went) await back();
        await cited?.undo();
        await passed?.undo();
        await change(ws, (h) => unlinked(h, before, from, to));
        if (place) await api.saveProgress(from, place.page, place.pages, place.title, place.rotation).catch(() => undefined);
        const shown = session.state.path === to;
        if (put && !shown) await api.forget(to).catch(() => undefined);
        if ((put ? place?.page ?? 0 : page) > 1 && shown && session.state.page === (put ? place?.page : page)) session.goto(1);
        setMoves((n) => n + 1);
        if (carried.pin) deps.current.pinsChanged();
      },
    };
  }, [change]);

  // A PDF was opened: keep its fingerprint, and see whether it is one that was known by another path.
  const ready = s.status === "ready" && !!s.path;
  useEffect(() => {
    const { session, study } = deps.current, kv = kvNow(), ws = workspaceNow();
    if (!ready || !kv || !ws || !session.inThisWorkspace()) return;
    const { generation, path } = session.state;
    const here = () => session.state.generation === generation && workspaceNow() === ws;
    if (session.askedFor && said.current !== generation) { said.current = generation; deps.current.tell(renamedLine(session.askedFor, path)); }
    void (async () => {
      const [print, doc] = await Promise.all([session.fingerprint(), session.document().catch(() => null)]);
      if (!here()) return;
      const was = await loadHome(kv, ws), had = homeOf(was, path)?.doc;
      // Another document has this path now. What was marked on the one before stays as it is until the person says so, and nothing joins it.
      if (had && doc && another(had, doc)) {
        const { marked } = await import("./aside"), account = mini.context?.account;
        if (await marked(kv, ws, account, path)) {
          const shows = await marked(kv, ws, account, path, study, markLabs() ?? NO_LABS);
          if (here() && shows) setOther({ generation, path });
          return;
        }
        if (!here()) return;
      }
      const { copies, known: old } = sameFile(was, path, print);
      const states = session.folder.closed ? [] : await Promise.all(copies.slice(0, 12).map(look));
      const gone = copies.filter((_, i) => states[i] === "gone");
      // One of them is still there: this is a copy of it, with a life of its own.
      let from = states.some((x) => x !== "gone") ? undefined : gone[0], done = false;
      // Put away from this very path: they come back only to where nothing is kept, as the person chose what shows here.
      if (from && asideOf(from) === path && await (await import("./aside")).marked(kv, ws, mini.context?.account, path)) from = undefined;
      if (here() && from && await keepsHere(kv, ws, path, study)) {
        // Excerpts and pins at both paths stay as they are, until the person says it is the same PDF. What was drawn on it, and what other tools keep, can stand with what is here.
        const labs = markLabs(), m = labs && await import("./carryMarks");
        const c = labs && m && here() && await m.keepsMarks(kv, ws, from, labs) && here() ? await m.carryMarks(kv, ws, from, path, labs) : null;
        if (c?.count) { setMoves((n) => n + 1); if (here()) say(marksLine(from, path), async () => { await c.undo(); setMoves((n) => n + 1); }); }
      } else if (from) {
        if (!here()) return;
        const c = await bring(ws, kv, from, path), line = carriedLine(c, from, path);
        done = !c.left;
        if (here() && line) say(line, c.undo);
      }
      // Study was off when the PDF was found at its new path: its excerpts come now.
      for (const at of study && !done ? old : []) {
        if (!here() || !(await keepsHere(kv, ws, at, true)) || (await look(at)) !== "gone" || (await keepsHere(kv, ws, path, true))) continue;
        const c = await bring(ws, kv, at, path), line = carriedLine(c, at, path);
        if (here() && line) say(line, c.undo);
      }
      // The same for a tool that was off then. Its marks only come to where it has none, so what is here is never in the way.
      const labs = old.length ? markLabs() : null, m = labs && await import("./carryMarks");
      for (const at of labs && m ? old : []) {
        if (!labs || !m || !here() || !(await m.keepsMarks(kv, ws, at, labs)) || (await look(at)) !== "gone" || !here()) continue;
        if (!(await m.carryMarks(kv, ws, at, path, labs)).count) continue;
        setMoves((n) => n + 1);
        if (here()) deps.current.tell(marksLine(at, path));
      }
      if (print && here()) await change(ws, (h) => withPrint(h, path, print, Date.now(), doc));
    })().catch(() => { /* it is looked at again the next time it opens */ });
  }, [ready, s.generation, d.study, again, bring, change, say]);

  /** Puts what is kept here away, and brings what is at `back` in its place. */
  const swap = useCallback(async (back: string | null, said: (kept: boolean) => string) => {
    const kv = kvNow(), ws = workspaceNow(), { session } = deps.current, { path, generation } = session.state, account = mini.context?.account;
    if (!kv || !ws || !session.inThisWorkspace()) return;
    try {
      await deps.current.settle();
      const m = await import("./aside"), before = await loadHome(kv, ws), kept = await m.marked(kv, ws, account, path);
      const to = kept ? await m.freeAside(kv, ws, account, path, new Set(before.pdfs.map((p) => p.path))) : null, undo: (() => Promise<unknown>)[] = [];
      const restore = async () => {
        for (const u of undo.reverse()) await u();
        await change(ws, (h) => [path, to, back].reduce<Home>((o, at) => { const was = at ? homeOf(before, at) : undefined; return at ? { ...o, pdfs: [...(was ? [was] : []), ...without(o, at).pdfs] } : o; }, h));
      };
      try {
        if (to) { undo.push(await m.moveAll(kv, ws, account, path, to)); await change(ws, (h) => putAside(h, path, to, Date.now())); }
        if (back) { undo.push(await m.moveAll(kv, ws, account, back, path)); await change(ws, (h) => without(h, back)); }
        // From now on this path is known as the document that is open.
        const [print, doc] = await Promise.all([session.fingerprint(), session.document().catch(() => null)]);
        if (print && session.state.generation === generation) await change(ws, (h) => withPrint(h, path, print, Date.now(), doc));
      } catch (e) { await restore(); throw e; }
      const look = () => { setOther(null); setMoves((n) => n + 1); setAgain((n) => n + 1); };
      look();
      say(said(kept), async () => { await deps.current.settle(); await restore(); look(); });
    } catch { deps.current.tell("Your marks could not be moved. They are still where they were."); }
  }, [change, say]);
  const others = useMemo(() => (other ? {
    clean: () => void swap(null, () => "Your marks were put away. They come back with their own PDF, or from More."),
    stay: () => {
      const { session } = deps.current, { path, generation } = session.state, ws = workspaceNow();
      setOther(null);
      void Promise.all([session.fingerprint(), session.document()]).then(([print, doc]) => {
        if (print && ws && session.state.generation === generation) return change(ws, (h) => withPrint(h, path, print, Date.now(), doc)).then(() => setAgain((n) => n + 1));
      }).catch(() => { /* asked again the next time it opens */ });
    },
  } : null), [other, swap, change]);

  const webOf = useCallback((path: string): WebHome | null => (path ? homeOf(known, path)?.web ?? null : null), [known]);
  const arrived = useCallback((path: string, web: WebHome) => {
    const ws = workspaceNow();
    if (ws) void change(ws, (h) => withWeb(h, path, web, Date.now())).catch(() => { /* the PDF opens without it */ });
  }, [change]);
  const forgetWeb = useCallback(() => {
    const ws = workspaceNow(), { path } = deps.current.session.state;
    if (ws && path) void change(ws, (h) => withWeb(h, path, null, Date.now())).then(() => deps.current.tell("The web address was removed from this PDF."), () => deps.current.tell("Couldn't remove the web address. Try again."));
  }, [change]);

  const stopFinding = useCallback(() => { huntNow.current++; setHunt(null); }, []);
  const find = useCallback((path: string) => {
    const kv = kvNow(), ws = workspaceNow(), mine = ++huntNow.current, live = () => huntNow.current === mine && workspaceNow() === ws;
    if (!kv || !ws) return;
    setHunt({ path, busy: true, pdfs: [], same: null, cut: false });
    void (async () => {
      const list = (folder: string) => mini.fs.list(folder ? hostPath(folder) : WORKSPACE) as Promise<Entry[]>;
      // The top of the folder is asked for by itself, so a folder that can't be read is not taken for an empty one.
      const first = await list("");
      const { pdfs, cut } = await pdfsUnder((f) => (f ? list(f) : Promise.resolve(first)), live);
      if (!live()) return;
      const want = homeOf(await loadHome(kv, ws), path)?.print;
      const same = await theSame(pdfs, want, (p) => {
        const read = hostRead(hostPath(p.path));
        return readPrint(p.size, async (a, b) => { const got = await read(a, b - a); return got.length === b - a ? got : got.subarray(a, b); });
      });
      if (live()) setHunt({ path, busy: false, pdfs: rank(pdfs, path, same), same, cut });
    })().catch(() => { if (live()) setHunt({ path, busy: false, pdfs: [], same: null, cut: false, failed: true }); });
  }, []);
  const isHere = useCallback(async (to: string): Promise<boolean> => {
    const kv = kvNow(), ws = workspaceNow(), from = hunt?.path;
    if (!kv || !ws || !from) return false;
    try {
      if ((await look(from)) === "there") { deps.current.tell(`${basename(from)} is back where it was.`); setMoves((n) => n + 1); stopFinding(); return true; }
      const c = await bring(ws, kv, from, to), name = namedApart(to, from);
      if (c.left) { deps.current.tell(`${name} can’t take these excerpts too. They stay where they were.`); return false; }
      say(c.excerpts ? `Found. Your ${c.excerpts === 1 ? "excerpt is" : `${c.excerpts} excerpts are`} with ${name} now.` : `Found. Links to ${basename(from)} open ${name} now.`, c.undo);
      stopFinding();
      return true;
    } catch { deps.current.tell("Couldn't put these together. Nothing was changed. Try again."); return false; }
  }, [hunt?.path, bring, say, stopFinding]);
  // A look belongs to the workspace it was started in.
  useEffect(() => stopFinding, [workspace, stopFinding]);

  const web = ready ? webOf(s.path) : null;
  const asked = ready && other?.generation === s.generation && other.path === s.path ? others : null, back = ready && !asked ? asidesOf(known, s.path)[0] : undefined;
  const earlier = useMemo(() => (back ? () => void swap(back, (kept) => (kept ? "These are your earlier marks. The others are in More." : "These are your earlier marks.")) : undefined), [back, swap]);
  return useMemo(() => ({ other: asked, earlier, web, webOf, arrived, forgetWeb, moves, hunt, find, stopFinding, isHere }), [asked, earlier, web, webOf, arrived, forgetWeb, moves, hunt, find, stopFinding, isHere]);
}
