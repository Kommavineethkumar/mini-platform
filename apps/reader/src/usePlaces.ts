// Pins as places in the Reader, the view's half (place.ts holds the rules). A pinned PDF is a sidebar row with the place
// actions; its spot stays in the Reader's own storage on this device and is written only here, on the person's press (the
// More menu's Pin and "Remember this spot", or a row's menu in Mini's sidebar). Going back moves the view, and the page
// view's zoom, and nothing else: the document, its comments and its reviews are never touched. No action reads or writes
// the spot, and nothing of it goes into the entry.
// More places in one PDF: once its first spot is kept, "Keep another place in this PDF" (the row's menu, or More › More… ›
// the same words) keeps up to three more, each its own "Back to Spec, page 12"; forgetting one, and unpinning, answer with what
// Mini's Undo can bring back (place.ts `forgetMorePlace`, `withoutPin`).
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { Fit, Rotation } from "./core";
import { setRest } from "@mini/sdk/openItems";
import { pinsHeldLine, refusedAccess } from "./accessTaken";
import { explain } from "./api";
import { isOpenRow, movedPins, occupied, OPEN_PREFIX, pinRows, shownPath } from "./openPdfs";
import { instanceNow, rowsApi } from "./useOpenPdfs";
import { hostPath, placeParams } from "./policy";
import type { ReaderSession } from "./session";
import type { PageScrollerHandle } from "./view/PageScroller";
import {
  MAX_MORE_PLACES, OpenedFrom, UNDO_PLACE, addMorePlace, forgetMorePlace, loadPlaces, morePlaceStates, pinnable, placeIdOk, placeStateOf,
  resolveSpot, restoreMorePlace, sameSpot, sidebarEntries, spotAt, spotNote, undoPin, updatePlaces, withoutPin, withoutSpot, withPin,
  type MorePlaceState, type PinStatus, type Places, type PdfSpot,
} from "./place";
import { gravityLab, lightPlace, placeLights } from "./placeLight";
import { marksTeller, pdfMarks, type MarksTeller, type Stamp } from "./placeMarks";

/** How long going back waits for a changed document's text to be read, to find the kept page by its words. */
const WORDS_WAIT_MS = 3000;
/** How long going back waits for the page view to be on screen after opening the PDF. */
const VIEW_WAIT_MS = 3000;

export interface PlacesDeps {
  session: ReaderSession;
  /** The page view's scroller, while it is mounted. */
  pages: { current: PageScrollerHandle | null };
  /** The document generation the page view last opened at its remembered page: a jump made before that would be undone by it. */
  openedAt(): number;
  /** The view on screen now: the page view or the reading view. */
  view(): "page" | "reflow";
  /** How the pages are turned now (the light on going back draws only on a page turned as it was). */
  rotation(): Rotation;
  /** The page view's fit and zoom now, and a way to set them (saved as the reading preference). */
  sizing(): { fit: Fit; zoom: number };
  setSizing(s: { fit: Fit; zoom: number }): void;
  /** A quiet note to the person (a toast). */
  tell(text: string): void;
  /** Say it to a screen reader too. */
  say(text: string): void;
  /** A problem with a press, shown where the Reader shows its notices. */
  problem(text: string): void;
}

const frame = () => new Promise<void>((ok) => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(() => ok()) : setTimeout(ok, 16)));
const sleep = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
const workspaceNow = (): string | undefined => { try { return mini.context?.workspace || undefined; } catch { return undefined; } };
const sidebarApi = () => { try { return mini.sidebar; } catch { return undefined; } };
const kvApi = () => { try { return mini.kv; } catch { return undefined; } };
/** Refuse a press with `conflict` (the shell says why); the kept places are left as they are. */
const refuse = (message: string): never => { throw Object.assign(new Error(message), { code: "conflict" }); };
/** What the More menu needs to know of a pinned PDF: whether it keeps a first spot, and how many more places. */
export interface PinInfo { spot: boolean; more: number }
const infoOf = (places: Places): ReadonlyMap<string, PinInfo> => new Map(places.pins.map((p) => [p.path, { spot: !!p.spot, more: p.more?.length ?? 0 }]));
type PinRead = { workspace?: string; state: "checking" | "unavailable" | "ready"; pins: ReadonlyMap<string, PinInfo> };
const NO_PINS: ReadonlyMap<string, PinInfo> = new Map();

export function usePlaces(d: PlacesDeps) {
  const deps = useRef(d); deps.current = d;
  /** The PDFs pinned in this workspace, for the More menu's Pin and Keep another place items. */
  const [pinRead, paintPinRead] = useState<PinRead>({ state: "checking", pins: NO_PINS });
  const pinReadNow = useRef(pinRead);
  const pinReadSeq = useRef(0);
  const setPinRead = (read: PinRead) => { pinReadNow.current = read; paintPinRead(read); };
  // Keep same-workspace sidebar actions working from their last confirmed list, never another workspace's list.
  const currentPins = () => pinReadNow.current.workspace === workspaceNow() ? pinReadNow.current.pins : NO_PINS;
  /** Place changes run one at a time, so two presses never read and write the kept places over each other. */
  const turn = useRef<Promise<unknown>>(Promise.resolve());
  const pinChanges = useRef(new Set<string>());
  /** Only the newest sidebar publish is sent: an older one that finishes late is dropped. */
  const publishSeq = useRef(0);
  /** A newer explicit sidebar return takes over from an older one still waiting. */
  const returnVisit = useRef(0);
  /** Gravity (placeMarks.ts): tells the shell how far through each pinned PDF its kept spots are, while the lab is on. */
  const spotMarks = useRef<MarksTeller | null>(null);
  useEffect(() => {
    const teller = marksTeller(gravityLab);
    spotMarks.current = teller;
    return () => { teller.stop(); if (spotMarks.current === teller) spotMarks.current = null; };
  }, []);
  /** Kin: the other apps' rows PDFs were opened from this session, for the workspace they were opened in. */
  const kin = useRef<{ ws: string | undefined; from: OpenedFrom }>({ ws: undefined, from: new OpenedFrom() });

  const inTurn = <T,>(fn: () => Promise<T>): Promise<T> => { const run = turn.current.then(fn, fn); turn.current = run.catch(() => {}); return run; };

  /**
   * What it can touch (accessTaken.ts, round one hundred and twenty-four): what each pinned file was found to be when it was
   * last checked in this workspace, so a row keeps it while the person has the folder taken back and nothing is asked.
   */
  const lastSeen = useRef<{ ws: string | undefined; stamps: Map<string, Stamp> }>({ ws: undefined, stamps: new Map() });

  /**
   * The file as it is in the folder (size and modified time), never opened: `missing`, or null when it could not be read just
   * now. `refused` when the host refused for want of a grant: the folder's gate closes as a refused slice closes it.
   */
  const stampOf = async (path: string, seq: number): Promise<{ size: number; mtime: number } | "missing" | "refused" | null> => {
    try {
      const st = await mini.fs.stat(hostPath(path)) as { exists?: boolean; kind?: string; size: number; mtime: number };
      if (st.exists === false || st.kind === "dir") return "missing";
      return { size: st.size, mtime: Number.isFinite(st.mtime) ? Math.max(0, Math.floor(st.mtime)) : 0 };
    } catch (e) {
      if (refusedAccess(e)) { deps.current.session.folder.refused(seq); return "refused"; }
      return (e as { code?: unknown })?.code === "not_found" ? "missing" : null;
    }
  };

  /** Publish every pinned PDF to Mini's sidebar. Never fails: the sidebar is a view. */
  const publish = async (places: Places, ws: string) => {
    const mine = ++publishSeq.current, sb = sidebarApi();
    if (!sb) return;
    const status = new Map<string, PinStatus>();
    const more = new Map<string, MorePlaceState[]>();
    const stamps = new Map<string, Stamp>();
    const { folder } = deps.current.session, seq = folder.seq;
    if (lastSeen.current.ws !== ws) lastSeen.current = { ws, stamps: new Map() };
    const seen = lastSeen.current.stamps;
    // While the folder is taken back, nothing is asked of it: each row keeps what its file was last found to be.
    const taken = folder.taken;
    await Promise.all(places.pins.map(async (p) => {
      const asked = taken ? "refused" : await stampOf(p.path, seq);
      const now = asked === "refused" ? seen.get(p.path) ?? null : asked;
      if (asked !== "refused" && asked !== null) seen.set(p.path, asked);
      stamps.set(p.path, now);
      status.set(p.path, now === "missing" ? "missing" : placeStateOf(p.spot, now));
      more.set(p.path, morePlaceStates(p, now === "missing" ? null : now));
    }));
    if (mine !== publishSeq.current || workspaceNow() !== ws) return;
    // The folder was taken back or put back while it checked: the refresh that change starts publishes in its place.
    if (!taken !== !folder.taken) return;
    const held = taken ? pinsHeldLine(taken.by) : undefined;
    spotMarks.current?.set(pdfMarks(places, (path) => stamps.get(path)));
    const from = kin.current.ws === ws ? kin.current.from.of : undefined;
    const pins = sidebarEntries(places, (p) => status.get(p.path) ?? null, from, (p) => more.get(p.path) ?? morePlaceStates(p, null), held);
    try {
      const api = rowsApi();
      if (!api) { await sb.set(pins); return; }
      // The rows of the open PDFs (useOpenPdfs.ts) stay; a pinned PDF has its pin's row only.
      const now = await api.list();
      if (mine !== publishSeq.current || workspaceNow() !== ws) return;
      const { entries, drop, open } = pinRows(pins, now, shownNow(), instanceNow());
      await setRest(api, OPEN_PREFIX, entries);
      if (drop.length) await api.remove(drop);
      if (open.length) await api.upsert(open);
    } catch { /* the next change publishes again */ }
  };

  /** The workspace PDF this view shows now, or "". */
  const shownNow = () => { const { session } = deps.current; return shownPath(session.state, session.inThisWorkspace()); };
  /** A pinned PDF's row says which view shows it: say it again once this view shows another. Nothing else of the row changes. */
  const markShown = () => {
    const ws = workspaceNow(), api = rowsApi();
    if (!api) return;
    void inTurn(async () => {
      try {
        const moved = movedPins(await api.list(), shownNow(), instanceNow());
        if (moved.length && workspaceNow() === ws) await api.upsert(moved);
      } catch { /* the next change says it again */ }
    });
  };

  /** Read this workspace's places, show which PDFs are pinned, and publish them (only once something was ever pinned here). */
  const refresh = (showInSidebar = true) => {
    const ws = workspaceNow(), kv = kvApi();
    const seq = ++pinReadSeq.current;
    const current = () => pinReadSeq.current === seq && workspaceNow() === ws;
    if (pinReadNow.current.workspace !== ws) publishSeq.current++;
    const pins = currentPins();
    if (!ws || !kv) {
      setPinRead({ workspace: ws, state: "unavailable", pins: NO_PINS });
      if (showInSidebar) spotMarks.current?.set([]);
      return Promise.resolve();
    }
    setPinRead({ workspace: ws, state: "checking", pins });
    return inTurn(async () => {
      if (!current()) return;
      let r: Awaited<ReturnType<typeof loadPlaces>>;
      try { r = await loadPlaces(kv, ws); }
      catch {
        if (current()) setPinRead({ ...pinReadNow.current, state: "unavailable" });
        return;
      }
      if (!current()) return;
      setPinRead({ workspace: ws, state: "ready", pins: infoOf(r.places) });
      if (!showInSidebar) return; // The More menu's retry reads only the saved list.
      if (r.stored) await publish(r.places, ws);
      else spotMarks.current?.set([]);
    });
  };

  /** Change this workspace's places (a press: pin, unpin, keep or forget a spot), keep them, and publish them. */
  const changePlaces = (change: (p: Places) => Places) => {
    const ws = workspaceNow(), kv = kvApi();
    return inTurn(async () => {
      if (!kv || !ws) throw new Error("The Reader can't keep places here.");
      const next = await updatePlaces(kv, ws, () => workspaceNow() === ws, change);
      if (workspaceNow() !== ws) return next;
      if (pinReadNow.current.workspace === ws) setPinRead({ ...pinReadNow.current, pins: infoOf(next) });
      await publish(next, ws);
      return next;
    });
  };

  /** The open PDF as a place: its path and title, when it is a workspace file that can be a sidebar row. */
  const openPdf = (): { path: string; title: string } | null => {
    const { session } = deps.current, s = session.state;
    return s.status === "ready" && s.path && session.fileStamp() && pinnable(s.path) ? { path: s.path, title: s.title } : null;
  };

  /** Where the person is in the open PDF `path` now: the page view's point, or the reading view's page. */
  const spotHere = (path: string): PdfSpot | null => {
    const { session, pages, view, sizing } = deps.current, s = session.state, stamp = session.fileStamp();
    if (s.status !== "ready" || s.path !== path || !stamp) return null;
    const v = view();
    const at = v === "page" ? pages.current?.where?.() ?? null : null;
    const page = at?.page ?? s.page;
    const text = (s.model ?? s.preview)?.pages[page - 1]?.text;
    // Words selected on a page in view are what the person points at: going back lights them (placeLight.ts).
    const lit = at ? pages.current?.selected?.() ?? null : null;
    return spotAt(at ? { ...at, view: "page" } : { page, y: 0, view: v }, sizing(), { ...stamp, pages: s.pages }, text, Date.now(), lit);
  };

  /** More › Pin: pinning keeps where the person is in the PDF, quietly, before the sidebar row is published. */
  const togglePin = async () => {
    const pdf = openPdf();
    if (!pdf) return;
    const ws = workspaceNow(), { session } = deps.current, generation = session.state.generation;
    const current = () => workspaceNow() === ws && deps.current.session === session && session.state.generation === generation;
    const key = JSON.stringify([ws, pdf.path]);
    if (pinChanges.current.has(key)) return;
    const was = currentPins().has(pdf.path);
    const spot = was ? null : spotHere(pdf.path);
    pinChanges.current.add(key);
    try {
      await changePlaces((p) => (was ? withoutPin(p, pdf.path) : withPin(p, pdf, spot)));
      if (current()) deps.current.tell(was ? `Unpinned ${pdf.title}` : `Pinned ${pdf.title} to the sidebar`);
    } catch (e) {
      if (current()) deps.current.problem(`Could not ${was ? "unpin" : "pin"} ${pdf.title}: ${explain(e)}`);
    } finally {
      pinChanges.current.delete(key);
    }
  };

  /** Keep where the person is in the open pinned PDF `path` (More › Remember this spot, or the row's menu). */
  const keepSpot = async (path: string) => {
    const pdf = openPdf();
    if (!pdf || pdf.path !== path) throw new Error("Open this PDF first, then remember a spot in it.");
    if (!currentPins().has(path)) throw new Error("Pin this PDF first: a pin is a place.");
    const spot = spotHere(path);
    if (!spot) throw new Error("Couldn't keep a spot in this PDF. Try again.");
    const workspace = workspaceNow();
    await changePlaces((places) => {
      if (places.pins.some((pin) => pin.path === path)) return withPin(places, pdf, spot);
      // The last confirmed menu can outlive a peer pane's Unpin. Use the fresh read, not a no-op write.
      const read = pinReadNow.current;
      if (read.workspace === workspace && read.state === "ready") setPinRead({ ...read, pins: infoOf(places) });
      return refuse("This PDF is no longer pinned. Pin it again to remember a spot.");
    });
    deps.current.tell(`Mini will bring you back to page ${spot.page} of ${pdf.title}`);
  };
  const rememberSpot = async () => {
    const pdf = openPdf();
    if (!pdf) return;
    try { await keepSpot(pdf.path); } catch (e) { deps.current.problem(explain(e)); }
  };

  /** `sidebar.activate` on a pinned PDF: open it (at the page where the person last stopped, as Continue reading does). */
  const openPlace = async (id: string): Promise<boolean> => {
    const { session } = deps.current;
    const s = session.state;
    if (s.path === id && s.status === "ready") return true;
    try { await session.openPath(id); } catch { return false; }
    return session.state.path === id && session.state.status === "ready";
  };

  /** The page view on screen for the open document, or null after a short wait (the reading view, or it never came). */
  const pageView = async (generation: number): Promise<PageScrollerHandle | null> => {
    const { session, pages, view, openedAt } = deps.current;
    for (let waited = 0; waited < VIEW_WAIT_MS; waited += 50) {
      if (session.state.generation !== generation || view() !== "page") return null;
      if (pages.current && openedAt() === generation) return pages.current;
      await sleep(50);
    }
    return null;
  };

  /** This view shows another PDF than `id`, which stays here: `id` is for a view of its own. */
  const elsewhere = (id: string): boolean => {
    const { session } = deps.current;
    return occupied(session.state) && !(session.inThisWorkspace() && session.state.path === id);
  };

  /**
   * Back to where you were in `id` (or to its more place `moreId`): open it if need be, then put the view on the kept spot, or its
   * page in a changed PDF. While this view shows another PDF, that one stays where it is, and Mini goes back in a view of its own.
   */
  const goBack = async (id: string, moreId?: string, inThisView = false): Promise<unknown> => {
    const ws = workspaceNow(), kv = kvApi();
    const { session } = deps.current;
    const visit = ++returnVisit.current;
    const before = session.state.generation, beforeJump = session.gotoSeq;
    const current = (gen: number, jump?: number) => returnVisit.current === visit && workspaceNow() === ws &&
      deps.current.session === session && session.state.generation === gen && (jump === undefined || session.gotoSeq === jump);
    let spot: PdfSpot | undefined;
    try {
      if (!kv || !ws) throw new Error("Saved places are unavailable.");
      const pin = (await inTurn(() => loadPlaces(kv, ws))).places.pins.find(p => p.path === id);
      spot = moreId ? pin?.more?.find(m => m.id === moreId)?.spot : pin?.spot;
    } catch {
      if (current(before, beforeJump)) deps.current.problem("Could not read the saved spot. Try again.");
      return { done: false };
    }
    if (!current(before, beforeJump)) return { done: false };
    if (moreId && !spot) {
      deps.current.tell("This place is no longer kept in this PDF.");
      return { done: false };
    }
    if (!inThisView && elsewhere(id)) return { another: placeParams(id, moreId) };
    const opening = openPlace(id);
    const generation = session.state.generation;
    // Opening another PDF makes its own first jump; only a later jump can replace this return.
    if (!await opening || !current(generation, generation === before ? beforeJump : undefined)) return { done: false };
    const openedJump = session.gotoSeq;
    const stillHere = () => current(generation, openedJump);
    const stamp = session.fileStamp();
    if (!stamp) return { done: false };
    if (!spot) return { done: true, found: "none" };
    const pages = session.state.pages;
    let model = session.state.model;
    const changed = resolveSpot(spot, { ...stamp, pages }).found !== "exact";
    // A changed document is looked through for the kept page's words, once its text is read (a long one is not waited for).
    if (changed && !model && !session.state.textless && spot.words) {
      model = await Promise.race([session.ensureModel(), sleep(WORDS_WAIT_MS).then(() => null)]);
      if (!stillHere()) return { done: false };
    }
    const at = resolveSpot(spot, { ...stamp, pages }, model ? (n) => model?.pages[n - 1]?.text : null);
    const { view, sizing, setSizing } = deps.current;
    if (view() === "page") {
      // The kept zoom comes back with the exact spot; a changed document keeps it too, since the page is what moved.
      if (spot.view === "page") {
        const now = sizing();
        if (now.fit !== spot.fit || now.zoom !== spot.zoom) { setSizing({ fit: spot.fit, zoom: spot.zoom }); await frame(); await frame(); }
      }
      if (!stillHere()) return { done: false };
      const h = await pageView(generation);
      if (!h || !stillHere()) return { done: false };
      h.scrollToPage(at.page, at.pos ?? { y: 0 });
      session.observe(at.page); // a jump's own scroll is not reported, as with a link
      // Gravity: the words pointed at as the spot was kept are lit for a moment, in the document as it was. It only shows.
      const lit = gravityLab.on ? placeLights(at, spot, deps.current.rotation()) : null;
      if (lit && h.light) {
        const draw = h.light;
        lightPlace(lit, draw); // the scroller keeps it to this document's generation and drops it when it goes
      }
    } else session.goto(at.page);
    const note = spotNote(at, spot);
    if (note) deps.current.tell(note);
    deps.current.say(note || `Back to page ${at.page}`);
    if (at.found !== "exact") void refresh();
    return { done: true, found: at.found };
  };

  /**
   * Keep another place where the person is in the open pinned PDF `path` (the row's "Keep another place in this PDF", or More › More… ›
   * the same words). Refused, with why, when the PDF is not open or pinned, has no first spot, already keeps four
   * places, or already keeps one here.
   */
  const keepMore = async (path: string): Promise<string> => {
    const pdf = openPdf();
    if (!pdf || pdf.path !== path) throw new Error("Open this PDF first, then keep another place in it.");
    if (!currentPins().has(path)) throw new Error("Pin this PDF first: a pin is a place.");
    const spot = spotHere(path);
    if (!spot) throw new Error("Couldn't keep a place in this PDF. Try again.");
    const placeId = Math.random().toString(36).slice(2, 10) || "p";
    const next = await changePlaces((p) => {
      const pin = p.pins.find((x) => x.path === path);
      if (!pin) return refuse("Pin this PDF first: a pin is a place.");
      if (!pin.spot) return refuse("Remember a spot in this PDF first, then keep another place.");
      if ((pin.more?.length ?? 0) >= MAX_MORE_PLACES) return refuse(`This PDF already keeps ${MAX_MORE_PLACES + 1} places. Forget one to keep another.`);
      if (sameSpot(pin.spot, spot) || pin.more?.some((m) => sameSpot(m.spot, spot))) return refuse("This PDF already keeps a place here.");
      return addMorePlace(p, path, placeId, spot) ?? refuse("Couldn't keep another place in this PDF. Try again.");
    });
    const pin = next.pins.find((x) => x.path === path);
    const named = pin ? morePlaceStates(pin, null).find((m) => m.id === placeId)?.name : undefined;
    deps.current.tell(`Mini will bring you back here too, as ${named ?? `page ${spot.page}`}`);
    return placeId;
  };
  const addPlace = async () => {
    const pdf = openPdf();
    if (!pdf) return;
    try { await keepMore(pdf.path); } catch (e) { deps.current.problem(explain(e)); }
  };

  /** The place actions on a pinned PDF's row (CONTRACT § 3.4), each the person's press in the sidebar. */
  const placeAction = async (id: string, action: string): Promise<unknown> => {
    if (action === "place") return goBack(id);
    const moreId = /^place:([a-z0-9]{1,40})$/i.exec(action)?.[1];
    if (moreId) return goBack(id, moreId);
    if (action === "addPlace") return { done: true, placeId: await keepMore(id) };
    const forgetId = /^(?:movedPlace|forgetPlace):([a-z0-9]{1,40})$/i.exec(action)?.[1];
    if (forgetId && placeIdOk(forgetId)) {
      await changePlaces((p) => forgetMorePlace(p, id, forgetId) ?? refuse("This place is no longer kept in this PDF."));
      return { done: true };
    }
    const restoreId = /^restorePlace:([a-z0-9]{1,40})$/i.exec(action)?.[1];
    if (restoreId) {
      await changePlaces((p) => restoreMorePlace(p, id, restoreId) ?? refuse("That place can't be brought back now."));
      return { done: true };
    }
    if (action === UNDO_PLACE) {
      let title = "";
      await changePlaces((p) => { title = p.given?.pin.path === id ? p.given.pin.title : ""; return undoPin(p, id) ?? refuse("That place can't be brought back now."); });
      deps.current.tell(`Pinned ${title.trim() || "this PDF"} to the sidebar again`);
      return { done: true };
    }
    if (action === "spot") { await keepSpot(id); return { done: true }; }
    if (action === "forgetSpot") { await changePlaces((p) => withoutSpot(p, id)); return { done: true }; }
    if (action === "unpin") {
      // A pin is a place: unpinning gives it up, with its spot and more places, kept a minute so Mini's Undo can bring it back.
      let had = false;
      await changePlaces((p) => { had = p.pins.some((x) => x.path === id); return withoutPin(p, id); });
      return had ? { done: true, undo: UNDO_PLACE } : { done: true };
    }
    return { done: false };
  };

  /**
   * Kin: `path` was just opened from another app's row (a hand-off that named it, its sender stamped by Mini). Remembered for
   * this session; a pinned PDF's row carries it at once.
   */
  const openedFrom = (path: string, link: { rel: string; id: string; appId?: string }) => {
    const ws = workspaceNow();
    if (!ws) return;
    if (kin.current.ws !== ws) kin.current = { ws, from: new OpenedFrom() };
    if (kin.current.from.note(path, link) && currentPins().has(path)) void refresh();
  };

  /** A press on a pinned PDF's row. While this view shows another PDF, that one stays: Mini opens the pinned one in a view of its own. */
  const pressPin = async (id: string): Promise<unknown> => {
    if (isOpenRow(id)) return undefined; // useOpenPdfs.ts answers it
    return elsewhere(id) ? { another: { path: id } } : { opened: await openPlace(id) };
  };

  /** This view was opened to go back to a place in `path` (policy.ts `placeParams`). The PDF opens even when its place can't be read. */
  const arrive = async (path: string, moreId?: string): Promise<void> => {
    const { session } = deps.current, before = session.state.generation;
    await goBack(path, moreId, true);
    if (deps.current.session === session && session.state.generation === before) await openPlace(path);
  };

  const acts = useRef({ refresh, pressPin, placeAction });
  acts.current = { refresh, pressPin, placeAction };
  useEffect(() => {
    void acts.current.refresh();
    const sb = sidebarApi();
    // What it can touch: the rows are published again when the folder is taken back (they say why they are not checked) and
    // when it comes back (checked again), only when that changes in the workspace in view: a change of workspace is
    // refreshed once, by its own word.
    const { folder } = deps.current.session;
    let seen = { ws: workspaceNow(), closed: folder.closed };
    const offs = [
      folder.subscribe(() => {
        const now = { ws: workspaceNow(), closed: folder.closed };
        if (now.closed === seen.closed && now.ws === seen.ws) return;
        const here = now.ws === seen.ws;
        seen = now;
        if (here) void acts.current.refresh();
      }),
      mini.on("context", () => { seen = { ws: workspaceNow(), closed: folder.closed }; void acts.current.refresh(); }),
      ...(sb ? [
        sb.on("activate", ({ id }) => acts.current.pressPin(id)),
        sb.on("action", ({ id, action }) => acts.current.placeAction(id, action ?? "")),
      ] : []),
    ];
    return () => { pinReadSeq.current++; for (const off of offs) off(); };
  }, []);

  const shown = shownNow();
  useEffect(() => { markShown(); }, [shown]);

  const pdf = openPdf();
  const workspace = workspaceNow(), generation = d.session.state.generation;
  const pinStatus = pdf && workspace ? pinRead.workspace === workspace ? pinRead.state : "checking" : undefined;
  const info = pdf && pinStatus === "ready" ? pinRead.pins.get(pdf.path) : undefined;
  const currentMenu = () => pinReadNow.current === pinRead && workspaceNow() === workspace &&
    deps.current.session.state.generation === generation && !!openPdf();
  const mayChangeFromMenu = () => pinStatus === "ready" && currentMenu();
  return {
    pinStatus,
    retryPins: () => pinStatus === "unavailable" && currentMenu() ? refresh(false) : undefined,
    /** The open PDF can be pinned (its workspace list was read). */
    canPin: pinStatus === "ready",
    /** The open PDF is pinned. */
    pinned: !!info,
    /** Another place can be kept in the open PDF: it is pinned, keeps a first spot, and has room for one more. */
    canAddPlace: !!info?.spot && info.more < MAX_MORE_PLACES,
    addPlace: () => mayChangeFromMenu() ? addPlace() : undefined,
    /** Kin: the sidebar row id of the PDF open now, read at the moment of asking, only while it is pinned (a row). */
    rowNow: (): string | undefined => { const p = openPdf(); return p && currentPins().has(p.path) ? p.path : undefined; },
    togglePin: () => mayChangeFromMenu() ? togglePin() : undefined,
    rememberSpot: () => mayChangeFromMenu() ? rememberSpot() : undefined,
    openedFrom,
    arrive,
    /** Is `path` pinned in this workspace? Undefined until its pins were read; when they can't be read, as far as is known. */
    isPinned: (path: string): boolean | undefined => {
      const read = pinReadNow.current;
      const known = currentPins().has(path);
      return known || (read.workspace === workspaceNow() && read.state !== "checking") ? known : undefined;
    },
    readPins: () => refresh(false),
    /** The pins were changed in storage (a renamed PDF's pin went along with it): read them and show them again. */
    reread: () => refresh(),
  };
}
