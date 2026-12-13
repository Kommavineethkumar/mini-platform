// Passing paper (Labs, `labs.paper`; state/passingPaper.ts): "Pass this pane…" and "What crossed" in a pane's View options menu,
// the dialog that lends, gives or copies a pane to someone, and the panel that lists what crossed with "End lend". Passing to a
// person is a preview: nothing is sent, and both surfaces say so. Passing to another Room on this device is real
// (state/paperRoomsStore.ts), and a lent pane there wears `LentBand` with "Give it back". Round three: the owner's pane wears a
// dashed "Lent to" strip while it is lent, with "Ask for it back" and End lend; an ask shows on the holder's band, answered only by
// their press; and the dialog lists other windows that are in no room. Round four: a give or a copy can go to such a window too,
// and What crossed says when one is still on its way there, with "Call it off". With the lab off the dialog and the
// panel do not draw; a lend already made keeps its band and stays view only. The dialog wears the Share layout dialog's look
// (frame/shareLayout.css) and finds people the same way (state/sharedLayouts.ts `findPeople`).
// Round fourteen: a Copy to a room or a window first asks the app behind the pane for a duplicate (frame/paperDuplicate.ts), only
// on the press of Hand across; the Copy pane opens what the app made ("Copy of Queue notes"), with Undo on its notice. An app that
// makes none keeps today's Copy, and its notice says that it opens the same item.
// Round twenty-five, drag it over: a pane dropped on another Room's row in the Rooms sidebar opens this dialog with that Room
// picked (frame/paperDrop.ts); nothing crosses until Hand across is pressed.
// Round eighteen: a Give with "Keep a copy for me" to a room or a window asks the app the same way, on the same press; the holder
// gets the pane as it was, and the giver's pane turns to the duplicate. With none, the kept copy opens the same item, as before.
// Round twenty-eight, "put it beside my Sheet": with a Room picked, "Where in Client Birch" lists the spots the pane can land
// (state/paperRooms.ts `landingSpots`), each named after the pane it sits beside; the first is picked, which is where a pass
// went before. A spot is always empty or new: nothing of the room's is covered.
// Round thirty, "open it where I am reading": with a Room or window picked, Hand across first asks the pane where it is being
// read (frame/paperPosition.ts), unless the person turned that off; the pass carries that place, and the first time a window
// shows the passed pane it opens there. Only the scroll position goes with it.
// Round thirty-three, a lend that follows its owner's scroll: the holder's band has "Follow along", and the owner's strip then says
// "follows your scroll" (frame/paperFollow.ts). Only the holder's press starts it; their own scrolling stops it.
import { useEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, Icon, MenuItem, MenuSep, Segmented, Toggle, useFocusScope, useOverlayHold, Checkbox, Radio } from "@mini/kit";
import "./layoutPicker.css";
import "./shareLayout.css";
import "./passingPaper.css";
import { labPaper } from "../state/labs";
import type { ViewItem } from "../state/layout";
import { apps, itemTitle, toast } from "../state/store";
import { landingSpots, spotKey, type LandingSpot } from "../state/paperRooms";
import type { Person } from "../state/sharedLayouts";
import {
  MODE_WORDS, askPending, canAskBack, crossedOpen, endLend, entryText, giverKeeps, holderMayEdit, holderRoomId, holderWindowId, isActiveLend, isRoomHolder, isWindowHolder, lendEnd,
  onDevice, onItsWay, paneStanding, paper, paperNow, paperView, passDialogFor, recordPass, roomHolder, windowHolder, type CrossedEntry, type Holder, type PanePass, type PassMode,
} from "../state/passingPaper";
import { currentRoomId, rooms } from "../state/roomsStore";
import { peerWindows } from "../state/store";
import { askBackHere, askedHere, borrowed, callOffHere, giveBackHere, keepHere, lentOut, looseWindows, passProblem, passToRoom, passToWindow, reconcilePaper, windowName } from "../state/paperRoomsStore";
import { askDuplicate } from "./paperDuplicate";
import { askReading, canAskReading, watchReading } from "./paperPosition";
import { followHere, followedOut, following, stopFollowing, watchFollow } from "./paperFollow";

/** The Share layout dialog's people source, loaded when the dialog opens so the pane menu does not pull layout sharing in. */
const findPeople = (q: string): Promise<Person[]> => import("../state/sharedLayouts").then((m) => m.findPeople(q));

/** The line both surfaces carry while there is no network: passing to a person is a preview. */
export const PREVIEW_LINE = "Passing to a person is a preview: nothing is sent, and Mini keeps a record on this device only.";
/** The line over the Rooms a pane can be passed to: that pass is real, and stays on this device. */
export const DEVICE_LINE = "Passing to a room happens at once, on this device. Nothing leaves it.";
/** The line over the other windows a pane can be lent to. */
export const WINDOWS_LINE = "A pane opens in another window beside its panes, at once, while that window is in no room. Nothing leaves this device.";

/** An app's name, for the spots a pane can land beside. */
const appName = (appId: string) => apps.peek().find((a) => a.id === appId)?.manifest.name ?? "a pane";

/** A pane's name as the log shows it: the view's own title, else the app's name. */
export function paneName(item: ViewItem): string {
  const t = itemTitle(item);
  return t.title ? `${t.app}: ${t.title}` : t.app;
}

/** How many rows the items below add to the menu, so the menu can keep inside its budget (frame/ViewActions.tsx). */
export const paperMenuRows = (item: ViewItem): number => (!labPaper.value ? 0 : borrowed.value.has(item.id) ? 1 : 2);

/** The two menu items, for the pane's View options menu (frame/ViewActions.tsx). Nothing while the lab is off. */
export function PaperMenuItems({ item, onClose }: { item: ViewItem; onClose: () => void }) {
  if (!labPaper.value) return null;
  // A pane lent into this room is not this room's to pass on: only "What crossed".
  if (borrowed.value.has(item.id)) return <><MenuSep /><MenuItem icon="history" onClick={() => { onClose(); crossedOpen.value = true; }}>What crossed</MenuItem></>;
  return (
    <>
      <MenuSep />
      <MenuItem icon="users" onClick={() => { onClose(); passDialogFor.value = { pane: { key: item.id, appId: item.appId, viewId: item.viewId, title: paneName(item) }, params: item.params }; }}>Pass this pane…</MenuItem>
      <MenuItem icon="history" onClick={() => { onClose(); crossedOpen.value = true; }}>What crossed</MenuItem>
    </>
  );
}

/** Mounted with the other overlays (frame/FrameOverlays.tsx). */
export function PassingPaperMount() {
  if (!labPaper.value) return null;
  const d = passDialogFor.value;
  return (
    <>
      <ReadingWatch />
      {d && <PassDialog key={d.pane.key} />}
      {crossedOpen.value && <CrossedPanel />}
    </>
  );
}

/** While the lab is on: a pane passed to this window, or into the room it is in, opens where its giver was reading. */
function ReadingWatch() {
  useEffect(() => watchReading(), []);
  // Round thirty-three: a lend whose holder pressed "Follow along" scrolls with its owner's pane (frame/paperFollow.ts).
  useEffect(() => watchFollow(), []);
  return null;
}

/** The checkbox's words: what goes with the pane when it is left on. */
export const READING_SUB = "It opens scrolled to the same place as your pane. Only that place goes with it, nothing you typed or selected.";

/** A press on the dim backdrop (not the dialog) closes it, as the Share layout dialog does. */
function useBackdrop(close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const down = (e: PointerEvent) => { if (e.target === el) latest.current(); };
    el.addEventListener("pointerdown", down);
    return () => el.removeEventListener("pointerdown", down);
  }, []);
  return ref;
}

type Ends = "never" | "hour" | "today";
const LOCAL_PREFIX = "local:";

/** When a lend ends: never, in an hour, or at midnight tonight. */
export function endTime(ends: Ends, now: number): number | undefined {
  if (ends === "hour") return now + 60 * 60 * 1000;
  if (ends === "today") { const d = new Date(now); d.setHours(24, 0, 0, 0); return d.getTime(); }
  return undefined;
}

function PassDialog() {
  const d = passDialogFor.value as NonNullable<typeof passDialogFor.value>;
  const [mode, setMode] = useState<PassMode>("lend");
  const [canEdit, setCanEdit] = useState(false);
  const [ends, setEnds] = useState<Ends>("never");
  const [keepCopy, setKeepCopy] = useState(false);
  /** Round thirty: open it over there where the person is reading now (a room or a window on this device only). */
  const [atReading, setAtReading] = useState(true);
  const [q, setQ] = useState("");
  const [people, setPeople] = useState<Person[]>([]);
  // A pane dropped on a Room's row (frame/paperDrop.ts) opens with that Room picked; the person still picks how and presses.
  const [who, setWho] = useState<Holder | null>(() => {
    const r = d.to ? rooms.peek().find((x) => x.id === d.to?.roomId && x.id !== currentRoomId.peek()) : undefined;
    return r ? roomHolder(r) : null;
  });
  const [msg, setMsg] = useState<string | null>(null);
  /** The picked spot in the picked room, by `spotKey`; null: the room's first spot. */
  const [spotPick, setSpotPick] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  /** While the app makes its copy the dialog stays: a Copy the person pressed either lands or says why not. */
  const busy = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  const close = () => { if (!busy.current) passDialogFor.value = null; };
  const backdrop = useBackdrop(close);
  useOverlayHold("passing-paper");

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => { findPeople(q).then((p) => { if (live) setPeople(p); }, () => { if (live) setPeople([]); }); }, 200);
    return () => { live = false; clearTimeout(t); };
  }, [q]);
  useFocusScope(box, { trap: true, autofocus: false });
  useEffect(() => { box.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus(); }, []);

  const here = currentRoomId.value;
  const others = rooms.value.filter((r) => r.id !== here);
  void peerWindows.value;
  const windows = looseWindows();
  const typed = q.trim();
  const offerName = typed.length > 0 && !people.some((p) => p.name.toLowerCase() === typed.toLowerCase());
  const standing = paneStanding(paperView.value, d.pane.key, Date.now());
  const roomPicked = who ? holderRoomId(who) : null;
  const target = roomPicked ? others.find((r) => r.id === roomPicked) : undefined;
  const spots = target ? landingSpots(target, appName) : [];
  const spot: LandingSpot | undefined = spots.find((x) => spotKey(x.spot) === spotPick) ?? spots[0];
  // The notice names the spot only when the person picked one other than where a pass goes by itself.
  const at = spot ? { spot: spot.spot, ...(spot !== spots[0] ? { where: spot.label } : {}) } : {};
  const pickWho = (h: Holder) => { setWho(h); setMsg(null); setSpotPick(null); };
  const blocked = standing.given ? `You gave this pane to ${standing.given.holder.name}. It is theirs now.`
    : standing.lend && mode !== "copy" ? `Lent to ${standing.lend.holder.name} now. End the lend in What crossed first, or send a copy.` : null;

  const go = () => {
    if (!who || busy.current) return;
    const windowId = holderWindowId(who), roomTo = holderRoomId(who);
    const ask = !!(windowId || roomTo) && atReading;
    // A Copy (or a Give that keeps one) asks where the pane is being read while the app makes its copy.
    if (mode === "copy" && (windowId || roomTo)) { void copyAcross(windowId, roomTo, "copy", ask); return; }
    if (mode === "give" && keepCopy && (windowId || roomTo)) { void copyAcross(windowId, roomTo, "give", ask); return; }
    // Where the pane is being read is asked only of a frame that is there to answer; otherwise the pass goes at once, as before.
    if (ask && canAskReading(d.pane.key, d.pane.appId)) {
      busy.current = true; setMsg(null);
      void askReading(d.pane.key, d.pane.appId).catch(() => null).then((reading) => { busy.current = false; send(who, reading); });
      return;
    }
    send(who, null);
  };

  const send = (who: Holder, reading: unknown) => {
    const now = Date.now();
    const windowId = holderWindowId(who);
    const carry = reading ? { reading } : {};
    if (windowId) {
      const rw = passToWindow({ itemId: d.pane.key, title: d.pane.title, windowId, mode, canEdit, until: mode === "lend" ? endTime(ends, now) : undefined, keepCopy: mode === "give" && keepCopy, ...carry }, now);
      if (!rw.ok) { setMsg(rw.message); return; }
      close();
      return;
    }
    const roomId = holderRoomId(who);
    if (roomId) {
      const rr = passToRoom({ itemId: d.pane.key, title: d.pane.title, mode, roomId, canEdit, until: mode === "lend" ? endTime(ends, now) : undefined, keepCopy: mode === "give" && keepCopy, ...at, ...carry }, now);
      if (!rr.ok) { setMsg(rr.message); return; }
      close();
      return;
    }
    const r = recordPass({ pane: d.pane, mode, holder: who, canEdit, until: mode === "lend" ? endTime(ends, now) : undefined, keepCopy: mode === "give" && keepCopy, params: d.params }, now);
    if (!r.ok) { setMsg(r.message); return; }
    close();
    toast(`${MODE_WORDS[mode].verb} ${r.pass.pane.title} to ${who.name}. Nothing was sent: this is a preview.`, { icon: "users", private: true, action: "What crossed", onAction: () => { crossedOpen.value = true; } });
  };

  /**
   * A Copy, or a Give that keeps a copy, to a room or a window on this device: checked first, so nothing is made for a pass that
   * would be refused; then the app behind the pane is asked for a duplicate; then the pass. A Copy sends the duplicate; a Give
   * sends the pane as it was and leaves the duplicate here. A copy the app made stays if the pass is refused after all.
   */
  const copyAcross = async (windowId: string | null, roomTo: string | null, how: "copy" | "give" = "copy", withReading = false) => {
    const base = { itemId: d.pane.key, title: d.pane.title, mode: how };
    const problem = passProblem(windowId ? { ...base, windowId } : { ...base, roomId: roomTo as string, ...at });
    if (problem) { setMsg(problem); return; }
    busy.current = true; setCopying(true); setMsg(null);
    // Where the pane is being read is read from the pane as it is, before the app's copy changes anything.
    const [copy, reading] = await Promise.all([
      askDuplicate(d.pane.key, d.pane.appId, d.params).catch(() => null),
      withReading ? askReading(d.pane.key, d.pane.appId).catch(() => null) : Promise.resolve(null),
    ]);
    const carry = reading ? { reading } : {};
    busy.current = false; setCopying(false);
    const made = copy ? (how === "copy" ? { copy } : { kept: copy }) : {};
    const extra = how === "give" ? { keepCopy: true, ...made, ...carry } : { ...made, ...carry };
    const r = windowId ? passToWindow({ ...base, windowId, ...extra }) : passToRoom({ ...base, roomId: roomTo as string, ...extra, ...at });
    if (!r.ok) { setMsg(copy ? `${r.message} “${copy.title}” was already made and stays in the app.` : r.message); return; }
    close();
  };

  return (
    <div ref={backdrop} class="sl-modal" data-mle-ui="">
      <div ref={box} class="sl-dialog" role="dialog" aria-modal="true" onKeyDown={(e) => { if (e.key === "Escape") close(); }} aria-labelledby="pp-t" aria-describedby={others.length ? "pp-device pp-preview" : "pp-preview"}>
        <h2 id="pp-t">Pass “{d.pane.title}”</h2>

        <div class="sl-h">How</div>
        <Segmented<PassMode> label="How to pass it" value={mode} onChange={(m) => { setMode(m); setMsg(null); }}
          items={(["lend", "give", "copy"] as const).map((m) => ({ value: m, label: MODE_WORDS[m].label }))} />
        <div class="sl-sub" aria-live="polite" data-pp-means="">{MODE_WORDS[mode].means}</div>

        {mode === "lend" && (
          <>
            <div class="pp-row"><span id="pp-edit-l" class="grow">Can edit</span><Toggle on={canEdit} onChange={setCanEdit} label="Can edit" /></div>
            <div class="sl-h">Ends</div>
            <div class="sl-people" role="radiogroup" aria-label="When the lend ends">
              {([["never", "When I end it"], ["hour", "In one hour"], ["today", "At the end of today"]] as const).map(([v, l]) => (
                <Radio key={v} name="pp-ends" checked={ends === v} onChange={() => setEnds(v)} label={l} />
              ))}
            </div>
          </>
        )}
        {mode === "give" && (
          <Checkbox checked={keepCopy} onChange={() => setKeepCopy(!keepCopy)} label="Keep a copy for me"
            sub="In a room or window here, an app that can makes a duplicate for you to keep. Others keep the same item." />
        )}

        <div class="sl-h">Rooms on this device</div>
        {others.length ? (
          <>
            <div id="pp-device" class="pp-device">{DEVICE_LINE}</div>
            <div class="sl-people" role="radiogroup" aria-label="Rooms">
              {others.map((r) => {
                const h = roomHolder(r);
                return <label key={r.id} class="sl-opt"><input type="radio" name="pp-who" checked={who?.userId === h.userId} onChange={() => pickWho(h)} />{r.name}</label>;
              })}
            </div>
            {target && spots.length > 1 && (
              <>
                <div class="sl-h" id="pp-where-h">Where in {target.name}</div>
                <div class="sl-people" role="radiogroup" aria-labelledby="pp-where-h" data-pp-where="">
                  {spots.map((x) => {
                    const k = spotKey(x.spot);
                    return <Radio key={k} name="pp-where" checked={spot ? spotKey(spot.spot) === k : false} onChange={() => { setSpotPick(k); setMsg(null); }} label={x.label} />;
                  })}
                </div>
              </>
            )}
          </>
        ) : (
          <div class="lp-empty">No other rooms yet. Save another arrangement as a room to pass panes between rooms.</div>
        )}

        {windows.length > 0 && (
          <>
            <div class="sl-h">Windows on this device</div>
            <div id="pp-windows" class="pp-device">{WINDOWS_LINE}</div>
            <div class="sl-people" role="radiogroup" aria-label="Windows">
              {windows.map((w) => {
                const h = windowHolder({ windowId: w.windowId, name: windowName(w) });
                return <label key={w.windowId} class="sl-opt"><input type="radio" name="pp-who" checked={who?.userId === h.userId} onChange={() => pickWho(h)} />{h.name}</label>;
              })}
            </div>
          </>
        )}

        <div class="sl-h">People</div>
        <div id="pp-preview" class="pp-preview">{PREVIEW_LINE}</div>
        <input class="lp-input" type="search" aria-label="Find a person" placeholder="Name or email" value={q} onInput={(e) => setQ((e.currentTarget as HTMLInputElement).value)} />
        <div class="sl-people" role="radiogroup" aria-label="People">
          {people.map((p) => (
            <Radio key={p.userId} name="pp-who" checked={who?.userId === p.userId} onChange={() => pickWho(p)} label={p.name} />
          ))}
          {offerName && (
            <Radio name="pp-who" checked={who?.userId === LOCAL_PREFIX + typed} onChange={() => setWho({ userId: LOCAL_PREFIX + typed, name: typed })} label={typed} sub="just a name, for this preview" />
          )}
          {!people.length && !offerName && <div class="lp-empty">No one found. Type a name to try it out.</div>}
        </div>

        {/* Round thirty: only for a room or a window here; a pass to a person carries nothing. */}
        {who && (isRoomHolder(who) || isWindowHolder(who)) && (
          <Checkbox checked={atReading} onChange={() => setAtReading(!atReading)} label="Open it where I am reading" sub={READING_SUB} />
        )}
        {blocked && <Banner tone="warn">{blocked}</Banner>}
        {msg && <Banner tone="danger" role="status">{msg}</Banner>}
        <div class="sl-ft">
          <span class="grow" />
          <button type="button" class="sl-btn" disabled={copying} onClick={close}>Cancel</button>
          <button type="button" class="sl-btn primary" disabled={!who || !!blocked || copying} aria-busy={copying ? "true" : undefined} onClick={go}>{copying ? "Making a copy…" : "Hand across"}</button>
        </div>
      </div>
    </div>
  );
}

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
function when(t: number, now: number): string {
  const a = new Date(t), b = new Date(now);
  return a.toDateString() === b.toDateString() ? clock(t) : `${a.toLocaleDateString([], { day: "numeric", month: "short" })}, ${clock(t)}`;
}

/** Where a log line stands now, in a few words. */
export function standingText(e: CrossedEntry, p: PanePass | undefined, now: number): string {
  const room = p ? isRoomHolder(p.holder) || isWindowHolder(p.holder) : false;
  const undone = p?.undoneAt ?? (e.ended === "undone" ? e.endedAt : undefined);
  if (e.mode !== "lend" && p && onItsWay(p, now)) return `On its way · ${p.holder.name} has not opened it yet`;
  if (e.mode === "copy") return undone !== undefined ? `Called off, ${when(undone, now)}` : room ? "A separate pane there" : "Their own copy";
  if (e.mode === "give") {
    if (undone !== undefined) return p?.window && p.window.landedAt === undefined ? `Called off, ${when(undone, now)}` : `Undone, ${when(undone, now)}`;
    if (p?.givenBackAt !== undefined) return `Given back, ${when(p.givenBackAt, now)}`;
    const kept = p && giverKeeps(p) === "copy" ? (p.keptAs ? ` · you kept “${p.keptAs}”` : " · you kept a copy") : "";
    return `${room ? "Moved there" : "Theirs now"}${kept}${p ? askLine(p, now) : ""}`;
  }
  const end = p ? lendEnd(p, now) : e.endedAt !== undefined ? { at: e.endedAt, why: e.ended ?? "ended" } : undefined;
  const ask = p && !end ? askLine(p, now) : "";
  if (end) return end.why === "expired" ? `Ended at its end time, ${when(end.at, now)}` : end.why === "returned" ? `Given back, ${when(end.at, now)}` : `You ended it, ${when(end.at, now)}`;
  return (p?.until !== undefined ? `Lent now · until ${when(p.until, now)}` : "Lent now · until you end it") + ask;
}

/** An ask for it back, as the passing side sees it: waiting, or kept for now. Empty when there is none. */
function askLine(p: PanePass, now: number): string {
  if (askPending(p, now)) return " · you asked for it back";
  if (p.askedAt !== undefined && p.keptAt !== undefined && p.keptAt >= p.askedAt) return ` · ${p.holder.name} kept it for now`;
  return "";
}

function CrossedPanel() {
  const box = useRef<HTMLDivElement>(null);
  const close = () => { crossedOpen.value = false; };
  const backdrop = useBackdrop(close);
  useOverlayHold("what-crossed");
  useFocusScope(box, { trap: true, autofocus: false });
  useEffect(() => {
    paperNow.value = Date.now();
    const t = setInterval(() => { paperNow.value = Date.now(); }, 30_000);
    box.current?.querySelector<HTMLElement>(".sl-ft .primary")?.focus();
    return () => clearInterval(t);
  }, []);
  const view = paperView.value;
  const now = paperNow.value;
  const byId = new Map(view.passes.map((p) => [p.id, p]));
  const end = (p: PanePass) => {
    const r = endLend(p.id);
    paperNow.value = Date.now();
    toast(r.changed ? `Ended the lend of ${p.pane.title} to ${p.holder.name}.` : r.message, { private: true, icon: r.changed ? "check" : "info" });
  };

  return (
    <div ref={backdrop} class="sl-modal" data-mle-ui="">
      <div ref={box} class="sl-dialog" role="dialog" aria-modal="true" onKeyDown={(e) => { if (e.key === "Escape") close(); }} aria-labelledby="pp-x-t" aria-describedby="pp-x-preview">
        <h2 id="pp-x-t">What crossed</h2>
        <div id="pp-x-preview" class="pp-preview">{PREVIEW_LINE}</div>
        {view.log.length ? (
          <ol class="pp-log" aria-label="What crossed">
            {view.log.map((e) => {
              const p = byId.get(e.passId);
              const lend = p && isActiveLend(p, now) ? p : undefined;
              return (
                <li key={e.id} class={`pp-entry${lend ? " live" : ""}`}>
                  <div class="grow">
                    <div class="pp-what">{entryText(e)}</div>
                    <div class="pp-meta">{when(e.at, now)} · {standingText(e, p, now)}</div>
                  </div>
                  {p && onItsWay(p, now) && <button type="button" class="sl-btn" aria-label={`Call off ${e.what} to ${e.to}`} onClick={() => { callOffHere(p.id); paperNow.value = Date.now(); }}>Call it off</button>}
                  {p && canAskBack(p, now) && <button type="button" class="sl-btn" aria-label={`Ask ${e.to} for ${e.what} back`} onClick={() => { askBackHere(p.id); paperNow.value = Date.now(); }}>Ask for it back</button>}
                  {lend && <button type="button" class="sl-btn" aria-label={`End lend of ${e.what} to ${e.to}`} onClick={() => end(lend)}>End lend</button>}
                </li>
              );
            })}
          </ol>
        ) : (
          <div class="lp-empty">Nothing yet. Pass a pane from its View options menu.</div>
        )}
        <div class="sl-ft">
          <span class="grow" />
          <button type="button" class="sl-btn primary" onClick={close}>Done</button>
        </div>
      </div>
    </div>
  );
}

/**
 * The band under a pane's header (frame/Panes.tsx), for Passing paper on this device. On a pane lent into this window: whose it is,
 * whether it can be edited, and "Give it back"; when the owner asked for it back, the ask with "Give it back" and "Keep it for
 * now". On a given pane whose giver asked for it back: the same two answers. On the owner's pane while it is lent: the dashed
 * "Lent to" strip. Each is drawn only where the record says so; nothing here moves a pane but the person's press.
 */
export function LentBand({ item }: { item: ViewItem }) {
  if (!labPaper.value) return null;
  const passId = borrowed.value.get(item.id) ?? askedHere.value.get(item.id);
  if (!passId) return <LentToStrip item={item} />;
  const p = paper.value.passes.find((x) => x.id === passId);
  if (!p) return null;
  const now = Date.now();
  const from = p.from?.name ?? "another room";
  // Who asks: the room it came from, or (from no room) its owner.
  const asker = p.from?.roomId ? from : "Its owner";
  const asked = askPending(p, now);
  if (p.mode !== "lend") {
    if (!asked) return null;
    return (
      <div class="pp-band" role="note" data-pp-band="" data-pp-ask="" aria-label={`${asker} asks for ${p.pane.title} back`}>
        <Icon name="users" size={14} />
        <span class="grow">{asker} asks for it back. It is yours, so it is your choice.</span>
        <Button size="sm" onClick={() => keepHere(passId)}>Keep it</Button>
        <Button size="sm" onClick={() => giveBackHere(passId)}>Give it back</Button>
      </div>
    );
  }
  const edit = holderMayEdit(p, now);
  const follows = following.value.has(passId);
  const tail = `${edit ? "you can edit it" : "view only"}${follows ? " · following its scroll" : ""}`;
  return (
    <div class="pp-band" role="note" data-pp-band="" data-pp-ask={asked ? "" : undefined} aria-label={asked ? `${asker} asks for ${p.pane.title} back` : `Lent from ${from}`}>
      <Icon name="users" size={14} />
      <span class="grow">{asked ? `${asker} asks for it back · ${tail}` : `Lent from ${from} · ${tail}`}</span>
      {asked && <Button size="sm" onClick={() => keepHere(passId)}>Keep it for now</Button>}
      <Button size="sm" pressed={follows} title={`Scroll with ${from}'s pane. Your own scrolling stops it.`} onClick={() => { if (follows) stopFollowing(passId); else followHere(passId); }}>Follow along</Button>
      <Button size="sm" onClick={() => giveBackHere(passId)}>Give it back</Button>
    </div>
  );
}

/** Where a lend is, for the owner's strip: the holder, then view only or editable, then its end time or its ask. */
export function lentToText(p: PanePass, now: number): string {
  const parts = [`Lent to ${p.holder.name}`, p.canEdit ? "can edit" : "view only"];
  if (p.until !== undefined) parts.push(`until ${when(p.until, now)}`);
  if (!onDevice(p)) parts.push("a preview");
  const ask = askLine(p, now).replace(/^ · /, "");
  if (ask) parts.push(ask);
  return parts.join(" · ");
}

/** The owner's dashed strip on a pane that is lent now: who or which room or window has it, and End lend. */
function LentToStrip({ item }: { item: ViewItem }) {
  const passId = lentOut.value.get(item.id);
  const p = passId ? paper.value.passes.find((x) => x.id === passId) : undefined;
  if (!passId || !p) return null;
  const now = Date.now();
  const end = () => {
    const r = endLend(passId);
    if (r.changed) reconcilePaper();
    toast(r.changed ? `Ended the lend of ${p.pane.title} to ${p.holder.name}.` : r.message, { private: true, icon: r.changed ? "check" : "info" });
  };
  return (
    <div class="pp-strip" role="note" data-pp-strip="" aria-label={`Lent to ${p.holder.name}`}>
      <Icon name="users" size={14} />
      <span class="grow">{lentToText(p, now)}{followedOut.value.has(passId) ? " · follows your scroll" : ""}</span>
      {canAskBack(p, now) && <Button size="sm" onClick={() => askBackHere(passId)}>Ask for it back</Button>}
      <Button size="sm" onClick={end}>End lend</Button>
    </div>
  );
}
