// The board's side of "Open its board" on an event in Schedule (meetingFrames.ts), in one hook: it hears the press, opens the frame
// this meeting has or makes it, and shows on each such frame when the meeting is. The mark opens the event in Schedule, and beside
// it, while the frame of a repeating meeting or something in it is selected, "Last time" leads to the frame of the time before.
//
// It is there with "Time on the board" (Labs) on, and only on the place's own board: a copy board and a chat's board have no
// meetings. With it off no room is opened, nothing is asked and what Schedule sent is left alone.
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, type CollabRoom, type Kv, type MiniCollab } from "@mini/sdk";
import { Icon, useCollabRoom } from "@mini/kit";
import { contextNow, offered, samePlace, taskPlace, type TaskPlace } from "./boardTasks";
import type { CanvasRoom } from "./collab";
import { commands, type CommandContext } from "./commands";
import { isKept, SENT_LATER, type EditConfirmation } from "./edits";
import { addSeen, HANDOFF_SEEN_KEY, readSeen } from "./handoff";
import {
  busySaid, eventParams, framesOf, freshTimes, lastTime, LIST_EVENTS, madeSaid, meetingLab, meetingMiddle, meetingOps, meetingProblem, MEETINGS_ROOM, meetingSize, NONE_HERE, onlyMine, openMeeting,
  readMeetingAsk, SCHEDULE_APP, spanFor, whenSaid, type MeetingAsk, type MeetingFrame, type MeetingRoom, type MeetingValue,
} from "./meetingFrames";
import { isBox, removeOps, type Doc, type DocOp, type ShapeId } from "./model";
import { FRAME_NAME_ZOOM } from "./frameLabel";
import type { Layout } from "./spatial";
import { around, meets, useSize } from "./TaskMark";
import type { Viewport } from "./tools";
import "./madeMark.css";
import "./meetingMark.css";

type Room = CollabRoom<MeetingValue, never>;

/** The room of meetings beside the open board. A board without it is a board without marks. */
function useMeetingRoom(collab: MiniCollab | undefined, canvas: CanvasRoom | null): Room | null {
  const [state, setState] = useState<{ canvas: CanvasRoom; room: Room } | null>(null);
  useEffect(() => {
    if (!collab || !canvas) return;
    let live = true, opened: Room | null = null;
    collab.room<MeetingValue, never>(MEETINGS_ROOM, { validate: meetingProblem, presenceMs: 0, notifySetConfirmation: true }).then((r) => {
      if (live && r.scope.key === canvas.scope.key) { opened = r; setState({ canvas, room: r }); } else r.close();
    }, () => { /* the board works without its meetings */ });
    return () => { live = false; opened?.close(); };
  }, [collab, canvas]);
  return state?.canvas === canvas ? state.room : null;
}

const onScreen = (): boolean => { try { return (mini as { visible?: boolean }).visible !== false && !document.hidden; } catch { return true; } };
/** Coming back to the board twice in this time asks once. */
const AGAIN_MS = 3000;
type Times = ReturnType<typeof freshTimes>;
const NO_TIMES: Times = new Map();

/** Whether Schedule is installed here. Told once a board with the lab on is open, never before. */
function useSchedule(on: boolean): boolean {
  const [here, setHere] = useState(false);
  useEffect(() => {
    if (!on) { setHere(false); return; }
    let live = true;
    const ask = () => { void offered().then((ids) => { if (live && ids) setHere(ids.has(LIST_EVENTS)); }); };
    ask();
    window.addEventListener("focus", ask);
    return () => { live = false; window.removeEventListener("focus", ask); };
  }, [on]);
  return here;
}

/**
 * The time these meetings have in Schedule now: asked once when the board has marks to show, and again when the person comes back
 * to it, never on a timer. Only on a team's board: what is on a person's own Schedule comes without the ids to match it by.
 */
function useFreshTimes(place: TaskPlace | undefined, meetings: readonly MeetingFrame[]): Times {
  const here = place && meetings.length ? JSON.stringify([place.account, place.org, place.workspace, place.project]) : "";
  const [state, setState] = useState<{ here: string; times: Times }>({ here: "", times: NO_TIMES });
  const now = useRef({ here, place, meetings });
  now.current = { here, place, meetings };
  useEffect(() => {
    if (!here) return;
    let live = true, at = 0;
    const load = async () => {
      const { place: where, meetings: all } = now.current, span = spanFor(all, Date.now());
      if (!where || !span || !onScreen() || Date.now() - at < AGAIN_MS) return;
      at = Date.now();
      try {
        const answer = await mini.call<unknown>(LIST_EVENTS, { ...span, limit: 100 }, { context: { ...where }, timeoutMs: 15_000 });
        if (live && now.current.here === here) setState({ here, times: freshTimes(answer, now.current.meetings) });
      } catch { /* the time it had when its board was last opened stays */ }
    };
    void load();
    const back = () => { void load(); };
    let first = true, off = () => {};
    try { off = (mini as Partial<typeof mini>).onActive?.((active) => { if (active && !first) back(); first = false; }) ?? off; } catch { /* not hosted yet */ }
    window.addEventListener("focus", back);
    return () => { live = false; off(); window.removeEventListener("focus", back); };
  }, [here]);
  return state.here === here ? state.times : NO_TIMES;
}

export interface MeetingBoardHost {
  collab: MiniCollab | undefined; kv: Kv | undefined;
  /** The place's own board, once its shapes are read; null while it opens and on any other board. */
  room: CanvasRoom | null;
  /** Set to what hears the view params that come while Canvas is open. */
  asked: { current: (params: unknown) => void };
  /** A copy board or a chat's board is up; `home` goes to the place's own. */
  elsewhere: boolean; home(): void;
  layout(): Layout; doc: Doc; selection: readonly ShapeId[]; readOnly: boolean;
  /** Presenting, or an earlier version is up. */
  hidden: boolean;
  layer: RefObject<HTMLDivElement>; stage: RefObject<HTMLElement>; vp: Viewport; place(): void;
  say(text: string, ok: boolean): void;
  /** For screen readers alone. */
  announce(text: string): void;
  /** Why nothing can be put on the board or gone to right now, up to where the sentence goes on; null when it can. */
  blocked(): string | null;
  /** Room for this many shapes more; says so itself when there is none. */
  fits(more: number): boolean;
  middle(): { x: number; y: number }; nextId(): ShapeId;
  commit(ops: DocOp[]): Promise<EditConfirmation>;
  /** Brings the frame into view, selected; one just made with `start` open to type into. */
  show(frame: ShapeId, start?: ShapeId): void;
  /** The notice with Undo. */
  landed(text: string, sub: string): void;
}

const NOT_OPEN = "The board for this meeting could not be opened. Press Open its board again in Schedule.";
/** How long a press waits for the board and its meetings to be read. */
const OPENS_MS = 15_000;

/** `frames`: the frames made for a meeting. Such a frame has its event already. */
export interface MeetingBoard { marks: ComponentChildren; frames: ReadonlySet<ShapeId> }

export function useMeetingBoard(host: MeetingBoardHost): MeetingBoard {
  const h = useRef(host);
  h.current = host;
  const { collab, layer } = host;
  const [on, setOn] = useState(() => { try { return meetingLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => mini.on("settings", (s) => setOn(meetingLab(s))), []);

  // ---- the press in Schedule
  const [ask, setAsk] = useState<MeetingAsk | null>(null);
  const heard = useRef(new Set<string>());
  host.asked.current = (params) => {
    const m = on ? readMeetingAsk(params, Date.now()) : null;
    // One press, once: also after a reload that brings the same view params back.
    const id = m && `meeting${m.at}`;
    if (!m || !id || heard.current.has(id)) return;
    heard.current.add(id);
    const { kv } = h.current;
    void (async () => {
      let seen: string[] = [];
      try { seen = readSeen(await kv?.get(HANDOFF_SEEN_KEY)); } catch { /* not kept: this pane's own memory still holds it */ }
      if (seen.includes(id)) return;
      void kv?.set(HANDOFF_SEEN_KEY, addSeen(seen, id)).catch(() => { /* this pane still remembers it */ });
      setAsk(m);
    })();
  };
  useEffect(() => { try { host.asked.current(mini.view.params); } catch { /* not hosted yet */ } }, []);

  const canvas = on ? host.room : null;
  const room = useMeetingRoom(collab, canvas), state = useCollabRoom<MeetingValue, never>(room);
  const ready = !!room && state.room === room && (state.status === "live" || state.status === "offline");
  const here = useRef({ canvas, room });
  here.current = { canvas, room };

  useEffect(() => { if (ask && on && host.elsewhere) host.home(); }, [ask, on, host.elsewhere]);
  useEffect(() => {
    if (!ask || !on) return;
    const t = setTimeout(() => { setAsk(null); h.current.say(NOT_OPEN, false); }, OPENS_MS);
    return () => clearTimeout(t);
  }, [ask, on]);
  const busy = useRef(false);
  useEffect(() => {
    if (!ask || !ready || !room || !canvas || busy.current) return;
    setAsk(null);
    // Its words are that person's alone: they never go where others look.
    if (canvas.scope.kind !== "personal" && onlyMine(ask)) return;
    const stop = h.current.blocked();
    if (stop) { h.current.say(`${stop}, then press Open its board again in Schedule.`, false); return; }
    busy.current = true;
    let start: ShapeId | undefined, later = false;
    void openMeeting({
      room: room as MeetingRoom, ask, me: canvas.scope.self?.id ?? "me", name: canvas.scope.self?.name ?? "", canEdit: !h.current.readOnly && !room.readOnly,
      has: (id) => h.current.layout().doc.has(id),
      current: () => here.current.canvas === canvas && here.current.room === room,
      make: async () => {
        const { layout, fits, middle, nextId, commit } = h.current, l = layout(), size = meetingSize(ask.agenda);
        if (h.current.blocked() || !fits(size.shapes)) return { why: "No frame was made for this meeting. Press Open its board again in Schedule when the board has room for it." };
        const taken = [...l.doc.keys()].flatMap((id) => { const b = isBox(l.doc.get(id)) ? l.bounds(id) : undefined; return b ? [b] : []; });
        const { ops, frame, start: first } = meetingOps(ask, { doc: l.doc, tree: l.tree, middle: meetingMiddle(middle(), size, taken), nextId });
        start = first;
        // The connection can go while the frame is made: it waits here then, and what leads the event to it waits behind it.
        const kept = await commit(ops);
        later = kept === "waiting";
        return isKept(kept) ? { frame } : { why: "The board did not take the frame for this meeting. Look at the board before you try again." };
      },
      unmake: (frame) => { const { doc, tree } = h.current.layout(); if (doc.has(frame)) void h.current.commit(removeOps(doc, tree, [frame])); },
      // A name that a person gave the frame stays, and so does the one they put back with Undo.
      renamed: (frame, was) => { const s = h.current.layout().doc.get(frame); if (isBox(s) && s.text === was && !h.current.blocked()) void h.current.commit([{ op: "update", id: frame, patch: { text: ask.title } }]); },
    }).then((out) => {
      if (here.current.canvas !== canvas || out.is === "gone") return;
      const said = `${madeSaid(ask)}${later ? ` ${SENT_LATER}` : ""}`;
      if (out.is === "there") h.current.show(out.frame);
      else if (out.is === "made") h.current.show(out.frame, start);
      if (out.is === "made") h.current.landed(`Made a frame for “${ask.title}”`, said);
      if (out.is === "made") h.current.announce(`Made a frame for ${ask.title}. ${said}`);
      else if (out.is === "there") h.current.announce(`The board for ${ask.title}.`);
      else h.current.say(out.is === "none" ? NONE_HERE : out.is === "busy" ? busySaid(out.name) : out.why, false);
    }, () => { if (here.current.canvas === canvas) h.current.say(NOT_OPEN, false); }).finally(() => { busy.current = false; });
  }, [ask, ready, room, canvas]);

  // ---- the marks
  const entries = ready ? state.entries : [], { doc } = host;
  const frames = useMemo(() => framesOf(entries, (id) => doc.has(id)), [entries, doc, ready]);
  const scope = canvas?.scope, place = useMemo(() => taskPlace(scope), [scope?.key, scope?.account]);
  const schedule = useSchedule(on && frames.length > 0);
  const times = useFreshTimes(schedule ? place : undefined, frames);
  const meetings = useMemo(() => frames.map((m) => { const t = times.get(m.key); return t && t.was === m.start ? { ...m, start: t.start, end: t.end, ...(t.opens ? { opens: t.opens } : {}) } : m; }), [frames, times]);
  const open = (m: MeetingFrame & { opens?: string }) => {
    try { mini.ui.openView({ app: SCHEDULE_APP, view: "main", params: { ...eventParams(m) }, ...(!place || samePlace(place, contextNow()) ? {} : { context: { ...place } }) }); }
    catch { h.current.say("Schedule could not be opened. Try again in a moment.", false); }
  };
  // The meeting in hand: its frame is selected, or something in it is.
  const inHand = (id: ShapeId | undefined): (MeetingFrame & { opens?: string }) | undefined => {
    for (let at: string | undefined = id, n = 0; at && at !== "root" && n < 50; at = doc.get(at as ShapeId)?.parent.id, n++) { const m = meetings.find((x) => x.frame === at); if (m) return m; }
    return undefined;
  };
  const picked = host.selection.length === 1 ? inHand(host.selection[0]) : undefined, before = picked && lastTime(meetings, picked);
  const act = useRef({ picked, before, open, schedule });
  act.current = { picked, before, open, schedule };
  useEffect(() => {
    const undo = [
      commands.register({ id: "meeting.open", label: "Open this meeting in Schedule", keywords: ["event", "calendar", "time"], enabled: (c: CommandContext) => !c.presenting && !!act.current.picked && act.current.schedule,
        run: () => { const m = act.current.picked; if (m) act.current.open(m); } }),
      commands.register({ id: "meeting.last", label: "Go to last time's frame", keywords: ["meeting", "previous", "before", "series"], enabled: (c: CommandContext) => !c.presenting && !!act.current.before,
        run: () => { const m = act.current.before; if (m) h.current.show(m.frame); } }),
    ];
    return () => { for (const u of undo) u(); };
  }, []);

  const own = useMemo(() => new Set(frames.map((m) => m.frame)), [frames]);
  if (!schedule || host.hidden || !meetings.length) return { marks: null, frames: own };
  return { frames: own, marks: <MeetingMarks meetings={meetings} picked={picked} before={before} layer={layer} place={host.place} stage={host.stage} vp={host.vp} layout={host.layout} open={open} go={(m) => host.show(m.frame)} /> };
}

/** A frame narrower than this on screen has another just above it: words there would cover that one, so the mark is its icon. */
const WORDS_WIDTH = 320;

function MeetingMarks({ meetings, picked, before, layer, place, stage, vp, layout, open, go }: {
  meetings: readonly MeetingFrame[]; picked: MeetingFrame | undefined; before: MeetingFrame | undefined;
  layout(): Layout; open(m: MeetingFrame): void; go(m: MeetingFrame): void;
} & Pick<MeetingBoardHost, "layer" | "place" | "stage" | "vp">) {
  const size = useSize(stage), view = size && around(vp, size), now = Date.now(), far = vp.zoom < FRAME_NAME_ZOOM;
  // Where the board leaves the frames' names out, a mark would stand on the frame above.
  const shown = far ? [] : meetings.flatMap((m) => { const l = layout(), b = l.hidden.has(m.frame) ? undefined : l.bounds(m.frame); return b && (!view || meets(b, view)) ? [{ m, small: b.w * vp.zoom < WORDS_WIDTH }] : []; });
  const key = shown.map(({ m, small }) => `${m.frame}${small ? "-" : ""}`).join("|");
  useLayoutEffect(() => { place(); }, [key]);
  if (!shown.length) return null;
  return (
    <div ref={layer} class="fb-pins made-pins meeting-pins">
      {shown.map(({ m, small }) => {
        const when = whenSaid(m, now);
        return (
          <div key={m.frame} class="pin-at" data-shape={m.frame}>
            <div class="meeting-way" data-small={small ? "" : undefined}>
              <button type="button" class="made-mark meeting-mark" title="Open this meeting in Schedule" aria-label={`${m.title}, ${when}. Open it in Schedule`} onClick={() => open(m)}>
                <Icon name="cal" size={12} /><span>{when}</span>
              </button>
              {before && picked?.frame === m.frame && (
                <button type="button" class="made-mark meeting-mark" title="Go to last time's frame" aria-label={`Last time, ${whenSaid(before, now)}. Go to its frame`} onClick={() => go(before)}>
                  <Icon name="history" size={12} /><span>Last time</span>
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
