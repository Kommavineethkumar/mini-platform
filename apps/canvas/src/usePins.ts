// Pins as places (place.ts): the open board pinned to Mini's sidebar, where the person was on it kept on this device, and
// the sidebar's presses answered for the board open here. Nothing here writes to the board.
import { useEffect, useRef, useState } from "preact/hooks";
import { CANVAS_ROOM, type CanvasRoom } from "./collab";
import type { ShapeId } from "./model";
import { type BoardRef, type BoardSpot, type Places, type PlaceState, type PlacesKv, loadPlaces, pinnable, placeStateOf, resolveSpot, sidebarEntries, spotAt, spotNote, updatePlaces, withPin, withoutPin, withoutSpot } from "./place";
import type { Layout } from "./spatial";
import type { Mode, Viewport } from "./tools";
import type { ViewportApi } from "./useViewport";

/** The open board as a place: its scope's key, its name, and whose board it is. */
export const boardOf = (r: CanvasRoom): BoardRef => ({ key: r.scope.key, title: r.scope.label.project ?? r.scope.label.workspace, kind: r.scope.kind });
/** Only the scope's own board is a place: a board in another room (a copy on this device) is not pinned or published. */
export const placeBoard = (r: CanvasRoom | null | undefined): r is CanvasRoom => !!r && r.name === CANVAS_ROOM;
const placeBoardIn = (r: CanvasRoom | null, ws: string): r is CanvasRoom =>
  placeBoard(r) && !!ws && r.scope.workspaceId === ws && (r.status === "live" || r.status === "offline");
// Missing anchors in an explicitly offline shared replica are not proof of a deletion.
const canJudgeMissingSpot = (r: CanvasRoom) =>
  r.status === "live" || (r.scope.kind === "personal" && r.status === "offline");


type Sidebar = { set(entries: unknown[]): Promise<unknown>; on(command: string, fn: (args: { id: string; action?: string }) => unknown): () => void };

export interface PinsHost {
  /** The open board, and its entries: a change in them is when a kept spot may have come or gone. */
  room: CanvasRoom | null;
  entries: unknown;
  roomRef: { current: CanvasRoom | null };
  store: { current: Layout };
  mode: { current: Mode };
  vpRef: { current: Viewport };
  selRef: { current: ShapeId[] };
  canvasRef: { current: HTMLCanvasElement | null };
  stageRef: { current: HTMLDivElement | null };
  /** The host's storage, workspace and sidebar, each absent on a host that has none. */
  kvApi(): PlacesKv | undefined;
  workspaceNow(): string;
  sidebarApi(): Sidebar | undefined;
  fit: ViewportApi["fit"];
  setViewport: ViewportApi["setViewport"];
  setSelection(ids: ShapeId[]): void;
  setToast(text: string | null): void;
  tell(text: string): void;
  explain(e: unknown): string;
}

export interface PinsApi {
  stageSize(): { w: number; h: number };
  boundsNow(id: string): ReturnType<Layout["bounds"]>;
  /** The open board, once it has loaded; null when it never does. */
  boardReady(): Promise<CanvasRoom | null>;
  togglePin(): Promise<void>;
  elsewhere(id: string): void;
  openPlace(id: string): Promise<boolean>;
  placeAction(id: string, action: string): Promise<unknown>;
  /** Whether the open board is pinned in this workspace. */
  pinnedNow: boolean;
}

export function usePins(host: PinsHost): PinsApi {
  const { room, roomRef, store, mode, vpRef, selRef, canvasRef, stageRef, kvApi, workspaceNow, sidebarApi, fit, setViewport, setSelection, setToast, tell, explain } = host;
  const rs = { entries: host.entries };
  // Pins as places (place.ts): the boards pinned in this workspace, for the toolbar's Pin button.
  const [pinnedKeys, setPinnedKeys] = useState<ReadonlySet<string>>(() => new Set());
  /** Place changes run one at a time, so two presses never read and write the kept places over each other. */
  const placeTurn = useRef<Promise<unknown>>(Promise.resolve());
  const pinFlight = useRef(new Set<string>());
  /** Only the newest sidebar publish is sent. */
  const publishSeq = useRef(0);
  /** The places last published, and how each pinned board stood then (to publish again only when the open board's changes). */
  const placesRef = useRef<Places | null>(null);
  const placesWorkspace = useRef("");
  const placeStates = useRef<ReadonlyMap<string, PlaceState>>(new Map());
  const placeActs = useRef<{
    refreshPlaces: () => Promise<unknown>; openPlace: (id: string) => Promise<boolean>; placeAction: (id: string, action: string) => Promise<unknown>;
    publishPlaces: (p: Places, workspace: string) => Promise<void>; stateOf: (key: string, spot: unknown) => PlaceState;
  } | null>(null);

  // Pinned boards in Mini's sidebar (Pins as places): a press shows the board, the menu goes back to the spot, keeps or forgets one, or unpins.
  useEffect(() => {
    const sb = sidebarApi();
    if (!sb) return;
    const offs = [
      sb.on("activate", async ({ id }) => ({ opened: (await placeActs.current?.openPlace(id)) ?? false })),
      sb.on("action", ({ id, action }) => placeActs.current?.placeAction(id, action ?? "") ?? { done: false }),
    ];
    return () => { for (const off of offs) off(); };
  }, []);
  // A board opened (or another one): read which boards are pinned here and publish them.
  useEffect(() => { if (placeBoard(room)) void placeActs.current?.refreshPlaces(); }, [room]);
  // The open pinned board changed: publish again only when its kept spot came or went (a teammate deleted what it was on).
  useEffect(() => {
    const key = placeBoard(room) ? room.scope.key : undefined;
    const ws = placesWorkspace.current;
    if (!key || !ws || workspaceNow() !== ws || !placesRef.current?.pins.some((p) => p.key === key && p.spot)) return;
    const t = setTimeout(() => {
      if (workspaceNow() !== ws || placesWorkspace.current !== ws) return;
      const acts = placeActs.current, places = placesRef.current;
      const pin = places?.pins.find((p) => p.key === key);
      if (!acts || !places || !pin) return;
      if (acts.stateOf(key, pin.spot) !== placeStates.current.get(key)) void acts.publishPlaces(places, ws);
    }, 500);
    return () => clearTimeout(t);
  }, [rs.entries, room, room?.status]);
  // A pinned board is a sidebar row with the place actions; its spot (view, zoom, selection) stays in Canvas's own storage
  // on this device and is written only here, on the person's press. Going back sets the view and the selection, never an
  // entry, so it never edits the board. No action reads or writes the spot, and nothing of it goes into the entry.
  const inTurn = <T,>(fn: () => Promise<T>): Promise<T> => { const run = placeTurn.current.then(fn, fn); placeTurn.current = run.catch(() => {}); return run; };
  const stageSize = () => ({ w: stageRef.current?.clientWidth ?? 0, h: stageRef.current?.clientHeight ?? 0 });
  const boundsNow = (id: string) => store.current.bounds(id as ShapeId);
  /** Zoom to fit, by another name (a bare `fit()` call reads to the linter as a focused test). */
  const fitBoard = fit;
  /** The open board, once it has loaded (a press from the sidebar can come while Canvas is still opening). */
  const boardReady = async (): Promise<CanvasRoom | null> => {
    for (let i = 0; i < 100; i++) {
      const r = roomRef.current;
      if (r && r.status !== "loading" && r.status !== "closed") return r;
      await new Promise((ok) => setTimeout(ok, 50));
    }
    return null;
  };
  /** How each pinned board stands: the open one is read from the board as it is now, the others say nothing new. */
  const stateOf = (key: string, spot: unknown): PlaceState => {
    const r = roomRef.current;
    return placeStateOf(spot, placeBoard(r) && r.scope.key === key && canJudgeMissingSpot(r) ? boundsNow : null);
  };
  /** Publish every pinned board to Mini's sidebar. Never fails: the sidebar is a view. */
  const publishPlaces = async (places: Places, ws: string) => {
    if (workspaceNow() !== ws) return;
    const mine = ++publishSeq.current, sb = sidebarApi();
    placesRef.current = places;
    placesWorkspace.current = ws;
    const states = new Map(places.pins.map((p) => [p.key, stateOf(p.key, p.spot)] as const));
    placeStates.current = states;
    if (!sb) return;
    try { if (mine === publishSeq.current) await sb.set(sidebarEntries(places, (p) => states.get(p.key) ?? null)); } catch { /* the next change publishes again */ }
  };
  /** Read this workspace's places, show whether the open board is pinned, and publish them (only once something was ever pinned here). */
  const refreshPlaces = () => {
    const ws = workspaceNow(), kv = kvApi();
    if (!kv || !ws) return Promise.resolve();
    return inTurn(async () => {
      let r: Awaited<ReturnType<typeof loadPlaces>>;
      try { r = await loadPlaces(kv, ws); } catch { return; }
      if (workspaceNow() !== ws) return;
      setPinnedKeys(new Set(r.places.pins.map((p) => p.key)));
      if (r.stored) await publishPlaces(r.places, ws);
    });
  };
  /** Change this workspace's places (a press: pin, unpin, keep or forget a spot), keep them, and publish them. */
  const changePlaces = (change: (p: Places) => Places) => {
    const ws = workspaceNow(), kv = kvApi();
    return inTurn(async () => {
      if (!kv || !ws) throw new Error("Canvas can't keep places here.");
      const next = await updatePlaces(kv, ws, () => workspaceNow() === ws, change);
      if (workspaceNow() !== ws) return false;
      setPinnedKeys(new Set(next.pins.map((p) => p.key)));
      await publishPlaces(next, ws);
      return workspaceNow() === ws;
    });
  };
  /** Where the person is on the open board now. */
  const spotHere = () => spotAt(vpRef.current, stageSize(), selRef.current, store.current.doc.keys(), boundsNow);
  /** The toolbar's Pin button: pinning keeps where the person is on the board, quietly, before the sidebar row is published. */
  const togglePin = async () => {
    const r = roomRef.current, ws = workspaceNow();
    if (!placeBoardIn(r, ws)) return;
    const board = boardOf(r);
    if (!pinnable(board.key)) { setToast("This board can't be pinned: its name is too long for the sidebar."); return; }
    const intent = JSON.stringify([ws, board.key]);
    if (pinFlight.current.has(intent)) return;
    pinFlight.current.add(intent);
    const was = pinnedKeys.has(board.key);
    const reviewed = was && placesWorkspace.current === ws ? placesRef.current?.pins.find(pin => pin.key === board.key) : undefined;
    try {
      const spot = was ? null : spotHere();
      let alreadyPinned = false, removed = false;
      const expected = reviewed && JSON.stringify(reviewed);
      if (!await changePlaces((p) => {
        if (was) {
          // A lost compare can expose a newer saved spot; do not delete that newer pin on retry.
          removed = !!expected && JSON.stringify(p.pins.find(pin => pin.key === board.key)) === expected;
          return removed ? withoutPin(p, board.key) : p;
        }
        // A pin made in another pane already has its own spot; changing that spot is a separate action.
        alreadyPinned = p.pins.some(pin => pin.key === board.key);
        return alreadyPinned ? p : withPin(p, board, spot);
      }) || roomRef.current !== r) return;
      if (was && !removed) {
        setToast("This board's pin changed in another pane. Check the pin before unpinning.");
        return;
      }
      tell(was ? `Unpinned ${board.title}` : alreadyPinned ? "This board was already pinned. Nothing was changed." : `Pinned ${board.title} to the sidebar`);
    } catch (e) {
      if (workspaceNow() === ws && roomRef.current === r) setToast(`Could not ${was ? "unpin" : "pin"} this board: ${explain(e)}`);
    } finally { pinFlight.current.delete(intent); }
  };
  /** A pinned board that is not the one open here: Canvas shows the board of where you are, and never switches by itself. */
  const elsewhere = (id: string) => {
    const places = placesWorkspace.current === workspaceNow() ? placesRef.current : null;
    const title = places?.pins.find((p) => p.key === id)?.title ?? "That board";
    tell(`${title} is not the board open here. Open Canvas there to go back to it.`);
  };
  /** `sidebar.activate` on a pinned board: it is the board open here, or nothing opens. */
  const openPlace = async (id: string): Promise<boolean> => {
    const ws = workspaceNow();
    const r = await boardReady();
    if (workspaceNow() !== ws || !placeBoardIn(r, ws)) return false;
    if (r.scope.key !== id) { elsewhere(id); return false; }
    return true;
  };
  /** The place actions on a pinned board's row (CONTRACT § 3.4), each the person's press in the sidebar. */
  const placeAction = async (id: string, action: string): Promise<unknown> => {
    if (action === "place") {
      const ws = workspaceNow();
      const startingMode = mode.current;
      const r = await boardReady();
      if (workspaceNow() !== ws || !placeBoardIn(r, ws)) return { done: false };
      if (r.scope.key !== id) { elsewhere(id); return { done: false }; }
      const viewport = vpRef.current, selection = selRef.current;
      const kv = kvApi();
      let spot: BoardSpot | undefined;
      try {
        if (!kv || !ws) throw new Error("Saved places are unavailable.");
        spot = (await inTurn(() => loadPlaces(kv, ws))).places.pins.find((p) => p.key === id)?.spot;
      } catch {
        if (workspaceNow() === ws && roomRef.current === r && placeBoardIn(r, ws)) setToast("Could not read the saved spot. Try again.");
        return { done: false };
      }
      // Do not blur (and implicitly save) an inline edit that started after this sidebar action.
      // Deliberately going back from the same existing edit retains the usual focus/blur behavior.
      const currentMode = mode.current;
      if (workspaceNow() !== ws || roomRef.current !== r || !placeBoardIn(r, ws) ||
          (currentMode.kind !== "idle" && !(currentMode.kind === "editingText" && currentMode === startingMode))) return { done: false };
      if (!spot) return { done: true, found: "none" };
      // The completed read does not get to undo a newer same-board view or steal focus.
      if (vpRef.current !== viewport || selRef.current !== selection) return { done: false };
      // A folded branch still has geometry, but returning to it would select an invisible shape.
      const hidden = store.current.hidden;
      if ((spot.anchor && hidden.has(spot.anchor.id as ShapeId)) || spot.sel.some(id => hidden.has(id as ShapeId))) {
        tell("Part of this saved spot is in a folded Mind Map branch. Unfold the branch to go back.");
        return { done: false };
      }
      const at = resolveSpot(spot, stageSize(), boundsNow);
      if (at.found !== "exact" && !canJudgeMissingSpot(r)) {
        tell("Reconnect before checking this saved spot. The saved spot was kept.");
        return { done: false };
      }
      setSelection(at.sel as ShapeId[]);
      if (at.vp) setViewport(at.vp, true); else fitBoard();
      canvasRef.current?.focus();
      const note = spotNote(at);
      if (note) tell(note);
      if (at.found === "moved") void refreshPlaces();
      return { done: true, found: at.found };
    }
    if (action === "spot") {
      const r = roomRef.current, ws = workspaceNow();
      if (!placeBoardIn(r, ws)) return { done: false };
      if (r.scope.key !== id) throw new Error("Open this board first, then remember a spot on it.");
      const reviewed = placesWorkspace.current === ws && placesRef.current?.pins.find((p) => p.key === id);
      if (!reviewed) throw new Error("Pin this board first: a pin is a place.");
      const spot = spotHere(), board = boardOf(r), expected = JSON.stringify(reviewed);
      let saved = false;
      const current = await changePlaces((p) => {
        // A lost compare can mean another pane removed or recreated this very pin.
        saved = JSON.stringify(p.pins.find((x) => x.key === id)) === expected;
        return saved ? withPin(p, board, spot) : p;
      });
      if (!current || roomRef.current !== r) return { done: false };
      if (!saved) {
        setToast("This board's pin changed in another pane. Check the pin before remembering this spot.");
        return { done: false };
      }
      tell(spot.sel.length ? `Mini will bring you back to this selection on ${board.title}` : `Mini will bring you back here on ${board.title}`);
      return { done: true };
    }
    if (action === "forgetSpot") {
      const ws = workspaceNow(), r = roomRef.current;
      const reviewed = placesWorkspace.current === ws && placesRef.current?.pins.find((p) => p.key === id);
      if (!r || !reviewed || !reviewed.spot || stateOf(id, reviewed.spot) !== "moved") return { done: false };
      const expected = JSON.stringify(reviewed);
      let forgotten = false;
      const current = await changePlaces((p) => {
        // A concurrent Remember must not be erased when the storage comparison is retried.
        forgotten = roomRef.current === r && stateOf(id, reviewed.spot) === "moved" &&
          JSON.stringify(p.pins.find(pin => pin.key === id)) === expected;
        return forgotten ? withoutSpot(p, id) : p;
      });
      if (!current) return { done: false };
      if (!forgotten && roomRef.current === r) setToast(canJudgeMissingSpot(r)
        ? "This board's saved spot changed in another pane. Check the pin again."
        : "Reconnect before checking this saved spot. The saved spot was kept.");
      return { done: forgotten };
    }
    if (action === "unpin") {
      const ws = workspaceNow();
      const reviewed = placesWorkspace.current === ws && placesRef.current?.pins.find(p => p.key === id);
      if (!reviewed) return { done: false };
      const expected = JSON.stringify(reviewed);
      let removed = false;
      const current = await changePlaces((p) => {
        // A lost compare can expose an updated spot; the sidebar's old Unpin must not delete it.
        removed = JSON.stringify(p.pins.find(pin => pin.key === id)) === expected;
        return removed ? withoutPin(p, id) : p;
      });
      if (!current) return { done: false };
      if (!removed) setToast("This board's pin changed in another pane. Check the pin before unpinning.");
      return { done: removed };
    }
    return { done: false };
  };
  placeActs.current = { refreshPlaces, openPlace, placeAction, publishPlaces, stateOf };
  const pinnedNow = placeBoard(room) && pinnedKeys.has(room.scope.key);
  return { stageSize, boundsNow, boardReady, togglePin, elsewhere, openPlace, placeAction, pinnedNow };
}
