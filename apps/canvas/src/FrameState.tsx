// Where a frame stands (frameStands.ts): the board's side of it in one hook, `useFrameStates`: the shared room, the mark beside a
// frame's name, the menus that set it, and the list of all of them, which is in Comments, where the board's review queue is.
//
// The mark is the quiet pill of the "Made in Builder" mark (madeMark.css), on the line of the frame's name and after it, so nothing
// that stands above the frame (a meeting's time) or below it (its task, what it was made into) moves. The board ends a long name a
// little earlier for it (render.ts `marked`). On a frame drawn small it is its icon, and on a smaller one it is left out, as the names
// are; the list has every one. Someone who may only view the board sees the marks, and pressing one opens the list.
//
// There is one for the workspace's or project's own board, for each other board of the team's, and for the board of a person alone.
// A copy board and a chat's board, which are only on this device, have none.
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CollabConflictError, type CollabRoom, type MiniCollab } from "@mini/sdk";
import { ago, Avatar, Button, frameHidden, Icon, MenuItem, MenuSep, motionLevel, Popover, useCollabRoom } from "@mini/kit";
import type { ContextRow } from "./BoardContextMenu";
import type { CanvasRoom } from "./collab";
import { commands, type CommandContext } from "./commands";
import { COMMENT_GLIDE_MS } from "./commentMotion";
import { FRAME_NAME_ZOOM } from "./frameLabel";
import {
  changedSince, didWords, FRAME_STATES, framePrint, groupStates, markFits, markSpot, nameLimit, shownFaces, shownIcon, shownWords, STATE_ICON, STATE_WORDS, STATES_ROOM, stateProblem, stateSentence, STILL_WORDS,
  type FrameState, type FrameStateValue, type ShownState,
} from "./frameStands";
import { pillWords, SAYS, stillOpen, summaryWords, tallyOf, waitsForMe } from "./frameLooks";
import { isBox, type Doc, type ShapeId } from "./model";
import { nameWithin } from "./render";
import type { Layout } from "./spatial";
import { around, meets, useSize } from "./TaskMark";
import { besideBoard } from "./teamBoards";
import { FRAME_LABEL } from "./textLayout";
import type { Viewport } from "./tools";
import { useFrameLooks, type LooksHost } from "./useFrameLooks";
import "./madeMark.css";
import "./frameState.css";

/** The same words in the right-click menu, in More, in Comments and in the command menu. */
export const STANDS_ROW = "Where this frame stands…", STANDS_LIST = "Where frames stand", REMOVE_MARK = "Remove this mark", ASK_ROW = "Ask for a look…";
const NOT_SAVED = "This could not be saved. Try again in a moment.";
const TOO_LATE = "Someone changed this frame’s mark at the same moment. Look at what it says now.";
const NOT_UNDONE = "Someone changed this frame’s mark since, so it was left as it is.";

type Room = CollabRoom<FrameStateValue, never>;
/** The room beside the open board. A board without it is a board without marks. */
function useStatesRoom(collab: MiniCollab | undefined, canvas: CanvasRoom | null): Room | null {
  const [state, setState] = useState<{ canvas: CanvasRoom; room: Room } | null>(null);
  useEffect(() => {
    if (!collab || !canvas) return;
    let live = true, opened: Room | null = null;
    collab.room<FrameStateValue, never>(besideBoard(STATES_ROOM, canvas.name), { validate: stateProblem, presenceMs: 0, notifySetConfirmation: true }).then((r) => {
      if (live && r.scope.key === canvas.scope.key) { opened = r; setState({ canvas, room: r }); } else r.close();
    }, () => { /* the board works without its marks */ });
    return () => { live = false; opened?.close(); };
  }, [collab, canvas]);
  return state?.canvas === canvas ? state.room : null;
}

/** How long a frame is something else before its mark says so: an edit and the mark set after it come by two rooms, in either order. */
export const SETTLE_MS = 1200;
/** `now`, but a frame joins it only once it has been in it for a moment. What was there when `of` was first read is there at once. */
function useSettled(now: ReadonlySet<ShapeId>, of: unknown): ReadonlySet<ShapeId> {
  const [held, setHeld] = useState<{ of: unknown; ids: ReadonlySet<ShapeId> }>({ of: undefined, ids: now });
  const fresh = held.of !== of, key = [...now].sort().join(" ");
  useEffect(() => {
    if (fresh) { setHeld({ of, ids: now }); return; }
    const t = setTimeout(() => setHeld({ of, ids: now }), SETTLE_MS);
    return () => clearTimeout(t);
  }, [of, key]);
  return fresh ? now : new Set([...held.ids].filter((id) => now.has(id)));
}

export interface FrameStatesHost {
  collab: MiniCollab | undefined;
  /** The board, once its shapes are read; null on a board of this device alone, and while it opens. */
  room: CanvasRoom | null;
  layout(): Layout; doc: Doc; selection: readonly ShapeId[]; readOnly: boolean;
  /** Presenting, or an earlier version is up. */
  hidden: boolean;
  /** The frame whose name is being typed: the field is where its mark is. */
  naming: ShapeId | null;
  layer: RefObject<HTMLDivElement>; stage: RefObject<HTMLElement>; vp: Viewport; place(): void;
  /** Set to the frames with a mark, for the names on the board; `repaint` draws them again. */
  marked: { current: ReadonlySet<ShapeId> }; repaint(): void;
  /** How wide words are at the size of a frame's name, and what is drawn after the name (a tally), in screen pixels. */
  width(text: string): number; after(id: ShapeId): number;
  /** What a frame is called: its name, or "Frame 2". */
  nameOf(id: ShapeId): string;
  /** Something did not work. */
  say(text: string): void;
  /** The notice with Undo, and one more button when there is something to go on with. What it answers adds one later, while the notice is still up. */
  landed(text: string, icon: string, undo: () => void, more?: LandedMore): (more: LandedMore) => void;
  /** Asking teammates to look at a frame (useFrameLooks.tsx); left out where there is no team. */
  looks?: LooksHost;
  /** The step a frame's task can take on the Board now that the frame is agreed, for one press; null when there is none. */
  taskStep?(frame: ShapeId): Promise<LandedMore | null>;
  /** Tells the team, after this person's name. */
  did(words: string): void;
  /** Brings a frame into view. */
  go(id: ShapeId): void;
  /** Opens Comments on the whole board, where the list is. */
  openList(): void;
  /** Gives the keyboard back to the board. */
  focus(): void;
}

export interface LandedMore { sub?: string; open?: { label: string; act(): void } }

export interface FrameStates {
  /** Every frame with a mark, for the list of what came of the board (useOutcomes.tsx). */
  shown: readonly ShownState[];
  /** The row of a frame's menu; null when it does not apply. */
  row: ContextRow | null;
  marks: ComponentChildren;
  /** The menu a mark opens. */
  menu: ComponentChildren;
  /** The list for Comments, and what opens it from More; null while no frame has a mark. */
  list: ComponentChildren;
  open: (() => void) | null;
  /** What a line of the board's chat opens, when it told someone about a look at a frame. */
  opener(clientId: string | undefined): (() => void) | null;
}

export function useFrameStates(o: FrameStatesHost): FrameStates {
  const h = useRef(o);
  h.current = o;
  const { room: canvas, doc, vp } = o;
  const room = useStatesRoom(o.collab, canvas), state = useCollabRoom<FrameStateValue, never>(room);
  const ready = !!room && state.room === room && (state.status === "live" || state.status === "offline"), entries = ready ? state.entries : [];
  const me = canvas?.scope.self?.id ?? "me", canEdit = ready && !o.readOnly && !state.readOnly;

  // ---- what shows
  const here = useMemo(() => entries.filter((e) => doc.get(e.id as ShapeId)?.kind === "frame"), [entries, doc, ready]);
  const differs = useMemo(() => {
    const children = o.layout().tree.children;
    return new Set(here.flatMap((e) => (changedSince(e.value, framePrint(doc, children, e.id as ShapeId)) ? [e.id as ShapeId] : [])));
  }, [here, doc]);
  const changed = useSettled(differs, ready ? room : null);
  const printNow = (frame: ShapeId) => { const l = h.current.layout(); return framePrint(l.doc, l.tree.children, frame); };
  const setter = useRef<(frame: ShapeId, to: FrameState | null, quiet?: boolean) => Promise<boolean>>(async () => false);
  const [arriving, setArriving] = useState<{ frame: ShapeId; n: number } | null>(null);
  // Teammates who were asked to look, and what they said.
  const looks = useFrameLooks({
    collab: o.collab, room: canvas, host: o.looks, canEdit, stateOf: (frame) => here.find((e) => e.id === frame)?.value.state, print: printNow, doc,
    ready: (frame) => setter.current(frame, "ready", true), nameOf: o.nameOf, say: o.say, did: o.did, arrive: (frame) => { h.current.go(frame); setArriving((a) => ({ frame, n: (a?.n ?? 0) + 1 })); },
  });
  const shown = here.map((e): ShownState => {
    const frame = e.id as ShapeId, r = looks?.rounds.get(frame), t = r && tallyOf(r), waits = !!r && canEdit && waitsForMe(r, me);
    return {
      frame, name: o.nameOf(frame), state: e.value.state, changed: changed.has(frame),
      who: e.value.by.id === me ? "You" : e.value.by.name.trim() || "Someone", at: e.value.at,
      ...(r && t ? { look: { words: pillWords(r, canEdit ? me : ""), says: summaryWords(r, me), icon: waits ? "eye" : t.changes ? "edit" : t.allGood ? "check" : t.looked ? "users" : "clock", faces: r.people.filter((p) => p.look && !p.look.earlier).map((p) => p.name), mine: waits } } : {}),
    };
  });
  const at = (id: ShapeId | undefined) => shown.find((s) => s.frame === id);
  /** What is still open about a frame, for whoever is about to call it agreed. */
  const openOn = (frame: ShapeId): string => (o.looks ? stillOpen(o.looks.comments(frame), looks?.rounds.get(frame)) : "");

  // ---- setting one
  /** What this person said that the team is told once the Portal has it: a mark set offline waits until then. */
  const owed = useRef(new Map<ShapeId, FrameStateValue>()), now = useRef({ canvas, room });
  now.current = { canvas, room };
  const tellTeam = () => {
    for (const [frame, value] of [...owed.current]) {
      const e = now.current.room?.get(frame);
      if (e?.pending && e.value.at === value.at) continue;
      owed.current.delete(frame);
      const words = e && e.value.at === value.at && e.value.by.id === value.by.id && e.value.state === value.state ? didWords(value.state, h.current.nameOf(frame)) : null;
      if (words) h.current.did(words);
    }
  };
  useEffect(() => { owed.current.clear(); }, [room]);
  useEffect(tellTeam, [entries]);

  /** `quiet`: asking for a look says it, so there is no notice of its own. False when it could not be kept. */
  const set = async (frame: ShapeId, to: FrameState | null, quiet = false): Promise<boolean> => {
    if (!room || !canEdit || doc.get(frame)?.kind !== "frame") return false;
    const was = room.get(frame), name = h.current.nameOf(frame), still = () => now.current.room === room, open = to === "agreed" ? openOn(frame) : "";
    if (to === null ? !was : was?.value.state === to && !differs.has(frame)) return true;
    // Read as the board is on the press and not as it was last drawn.
    const l = h.current.layout(), print = to && to !== "working" ? framePrint(l.doc, l.tree.children, frame) : null;
    const value: FrameStateValue | null = to && { kind: "frame-state", state: to, by: { id: me, name: (canvas?.scope.self?.name ?? "").slice(0, 120) }, at: Date.now(), ...(print ? { print } : {}) };
    // A write that has not left this device has no number of its own yet, so the next one goes on top of it.
    const over = was?.pending ? {} : { ifSeq: was?.seq ?? 0 };
    try {
      if (value) await room.update(frame, value, over); else await room.remove(frame, over);
    } catch (e) { if (still()) h.current.say(e instanceof CollabConflictError ? TOO_LATE : NOT_SAVED); return false; }
    if (!still()) return false;
    if (value) { owed.current.set(frame, value); tellTeam(); }
    const text = to === null ? `Mark removed from “${name}”` : to === "agreed" ? `“${name}” is agreed` : to === "ready" ? `“${name}” is ready to look at` : `“${name}” is being worked on`;
    if (quiet) return true;
    const more = to === "ready" && looks?.canAsk && !looks.rounds.has(frame) ? { open: { label: ASK_ROW, act: () => looks.ask(frame) } } : open ? { sub: `${open}.` } : undefined;
    const add = h.current.landed(text, to ? STATE_ICON[to] : "x", () => { void undo(frame, value, was?.value); }, more);
    // Its task on the Board may be ready to move on too. That is offered here once, and is this person's to press.
    if (to === "agreed") void h.current.taskStep?.(frame).then((step) => { if (step && still() && now.current.room?.get(frame)?.value.at === value?.at) add({ ...step, sub: [more?.sub, step.sub].filter(Boolean).join(" ") }); }, () => { /* the Board did not say */ });
    return true;
  };
  setter.current = set;
  const undo = async (frame: ShapeId, mine: FrameStateValue | null, was: FrameStateValue | undefined) => {
    const e = now.current.room === room ? room?.get(frame) : undefined;
    if (!room || now.current.room !== room) return;
    if (mine ? e?.value.at !== mine.at || e.value.by.id !== mine.by.id : !!e) { h.current.say(NOT_UNDONE); return; }
    owed.current.delete(frame);
    const over = e?.pending ? {} : { ifSeq: e?.seq ?? 0 };
    try { if (was) await room.update(frame, was, over); else if (e) await room.remove(frame, over); }
    catch (x) { h.current.say(x instanceof CollabConflictError ? NOT_UNDONE : NOT_SAVED); }
  };

  /** The rows of one frame's menu. A frame that changed since is confirmed as it is now by the first of them. */
  const choices = (frame: ShapeId): ContextRow[] => {
    const s = at(frame), open = s?.state === "agreed" ? "" : openOn(frame);
    return [
      ...(s?.changed ? [{ label: STILL_WORDS[s.state], icon: STATE_ICON[s.state], run: () => void set(frame, s.state) }] : []),
      ...FRAME_STATES.filter((x) => !(s?.changed && x === s.state)).map((x) => ({ label: STATE_WORDS[x], icon: STATE_ICON[x], now: s?.state === x, ...(x === "agreed" && open ? { sub: open } : {}), run: () => void set(frame, x) })),
      ...(looks?.canAsk ? [{ label: ASK_ROW, icon: "users", run: () => looks.ask(frame) }] : []),
      ...(s ? [{ label: REMOVE_MARK, icon: "x", run: () => void set(frame, null) }] : []),
    ];
  };
  const only = o.selection.length === 1 && !o.hidden ? o.selection[0] : undefined, frame = canEdit && only !== undefined && doc.get(only)?.kind === "frame" ? only : undefined;

  // ---- the list
  const [listed, setListed] = useState(false), wanted = useRef(false);
  const openList = () => { wanted.current = true; setListed(true); h.current.openList(); };

  const now_ = { frame, set, any: shown.length > 0, has: !!at(frame), openList, ask: looks?.canAsk ? looks.ask : null }, act = useRef(now_);
  act.current = now_;
  useEffect(() => {
    const can = (c: CommandContext) => !c.presenting && !!act.current.frame, pick = (to: FrameState | null) => () => { const f = act.current.frame; if (f) void act.current.set(f, to); };
    const keywords = ["status", "state", "review", "approve", "done", "progress"];
    const undoAll = [
      ...FRAME_STATES.map((x) => commands.register({ id: `frame.state.${x}`, label: `Mark this frame: ${STATE_WORDS[x]}`, keywords, enabled: can, run: pick(x) })),
      commands.register({ id: "frame.state.none", label: "Remove this frame’s mark", keywords, enabled: (c) => can(c) && act.current.has, run: pick(null) }),
      commands.register({ id: "frame.look.ask", label: "Ask for a look at this frame", keywords: [...keywords, "feedback", "sign off", "teammate"], enabled: (c) => can(c) && !!act.current.ask, run: () => { const f = act.current.frame; if (f) act.current.ask?.(f); } }),
      commands.register({ id: "frame.state.list", label: STANDS_LIST, keywords, enabled: (c) => !c.presenting && act.current.any, run: () => act.current.openList() }),
    ];
    return () => { for (const u of undoAll) u(); };
  }, []);

  // ---- the names on the board make room
  const layout = o.layout(), marks = o.hidden || !ready ? [] : shown.filter((s) => !layout.hidden.has(s.frame)), key = marks.map((m) => m.frame).join(" ");
  useLayoutEffect(() => { h.current.marked.current = new Set(marks.map((m) => m.frame)); h.current.repaint(); }, [key]);

  const [asking, setAsking] = useState<{ frame: ShapeId; x: number; y: number } | null>(null);
  const menuFor = asking && canEdit && !o.hidden && marks.some((m) => m.frame === asking.frame) ? asking : null;
  const pick = (run: () => void) => () => { setAsking(null); run(); };
  /** While teammates were asked to look, a mark opens who said what, for everyone; the menu that changes it is one press further. */
  const [card, setCard] = useState<{ frame: ShapeId; x: number; y: number } | null>(null);
  const cardFor = card && !o.hidden && looks?.rounds.has(card.frame) ? card : null;
  const under = (frame: ShapeId): { x: number; y: number } | null => {
    const el = o.layer.current?.querySelector(`[data-shape="${CSS.escape(frame)}"] .state-mark`), r = el?.getBoundingClientRect();
    return r ? { x: r.left, y: r.bottom + 4 } : null;
  };
  // Brought here by the notice: the card opens once the frame stands still. A frame too small for a mark has its card in the middle.
  useEffect(() => {
    if (!arriving) return;
    const timer = setTimeout(() => {
      const s = h.current.stage.current?.getBoundingClientRect(), spot = under(arriving.frame) ?? (s ? { x: s.left + s.width / 2 - 152, y: s.top + s.height / 4 } : { x: 0, y: 0 });
      setArriving(null); setAsking(null); setCard({ frame: arriving.frame, ...spot });
    }, COMMENT_GLIDE_MS + 60);
    return () => clearTimeout(timer);
  }, [arriving?.n, arriving?.frame]);
  return {
    shown,
    row: frame === undefined ? null : { label: STANDS_ROW, icon: "flag", run: () => {}, choices: choices(frame) },
    marks: <StateMarks marks={ready ? marks : null} canEdit={canEdit} open={menuFor?.frame ?? cardFor?.frame} naming={o.naming} layer={o.layer} stage={o.stage} vp={vp} place={o.place} layout={o.layout} width={o.width} after={o.after} focus={o.focus}
      press={(m, el) => {
        const r = el.getBoundingClientRect();
        if (looks?.rounds.has(m.frame)) { setAsking(null); setCard(card?.frame === m.frame ? null : { frame: m.frame, x: r.left, y: r.bottom + 4 }); return; }
        if (!canEdit) { openList(); return; }
        setAsking(asking?.frame === m.frame ? null : { frame: m.frame, x: r.left, y: r.bottom + 4 });
      }} />,
    menu: <>{menuFor && (
      <Popover x={menuFor.x} y={menuFor.y} width={230} label={`Where “${o.nameOf(menuFor.frame)}” stands`} onClose={() => setAsking(null)}>
        {choices(menuFor.frame).map((c) => <MenuItem key={c.label} icon={c.icon} sub={c.sub} check={c.now} onClick={pick(c.run)}>{c.label}</MenuItem>)}
        <MenuSep />
        <MenuItem icon="list" onClick={pick(openList)}>{STANDS_LIST}</MenuItem>
      </Popover>
    )}{cardFor && looks?.card({ ...cardFor, onClose: () => setCard(null), agree: () => { setCard(null); void set(cardFor.frame, "agreed"); }, change: () => { setCard(null); setAsking(cardFor); } })}{looks?.dialog}</>,
    list: shown.length > 0 && !o.hidden ? <StatesList shown={shown} open={listed} wanted={wanted} toggle={() => setListed(!listed)} go={o.go} /> : null,
    open: shown.length > 0 ? openList : null,
    opener: (clientId) => { const f = looks?.frameOf(clientId); return f && doc.get(f)?.kind === "frame" ? () => { h.current.go(f); setArriving((a) => ({ frame: f, n: (a?.n ?? 0) + 1 })); } : null; },
  };
}

/** "Just now" in the middle of a sentence. */
export const when = (at: number): string => { const t = ago(at); return /^(Just|Yesterday)/.test(t) ? `${t.charAt(0).toLowerCase()}${t.slice(1)}` : t; };
/** The icon, the gap after it and the pill's own sides, beside its words. */
const PILL = 32;
/** One of the small faces of those who looked, overlapping the one before it; three at the most. */
const FACE = 12, FACES = 3;

function StateMarks({ marks, canEdit, open, naming, layer, stage, vp, place, layout, width, after, focus, press }: {
  /** Null while they are being read. */
  marks: readonly ShownState[] | null;
  canEdit: boolean; open: ShapeId | undefined; press(m: ShownState, el: HTMLElement): void;
} & Pick<FrameStatesHost, "naming" | "layer" | "stage" | "vp" | "place" | "layout" | "width" | "after" | "focus">) {
  const size = useSize(stage), focused = useRef<ShapeId | null>(null);
  // Marks that are there when the board opens do not move: one arrives only when its frame had none.
  const had = useRef<ReadonlySet<ShapeId> | null>(null);
  const still = had.current === null || motionLevel() !== "full" || frameHidden();
  const arriving = new Set(still ? [] : (marks ?? []).filter((m) => !had.current?.has(m.frame)).map((m) => m.frame));
  if (marks) had.current = new Set(marks.map((m) => m.frame));
  const view = size && around(vp, size), l = layout();
  // Where the board leaves the frames' names out, a mark would stand on the frame above.
  const seen = vp.zoom < FRAME_NAME_ZOOM ? [] : (marks ?? []).flatMap((m) => {
    const s = l.doc.get(m.frame), b = l.bounds(m.frame);
    if (!isBox(s) || !b || m.frame === naming || (view && !meets(b, view) && focused.current !== m.frame)) return [];
    const wide = s.w * vp.zoom, extra = after(m.frame);
    if (!markFits(wide, extra)) return [];
    // A turned frame has its name turned with it, off the corner of the box round it: the mark stands on that corner.
    const turned = s.rot % 360 !== 0, words = width(shownWords(m)) + PILL + Math.min(FACES, shownFaces(m).length) * FACE;
    const used = turned ? -6 : width(nameWithin(s.text || FRAME_LABEL.fallback, nameLimit(wide, extra), width)) + extra;
    return [{ m, turned, ...markSpot(turned ? b.w * vp.zoom : wide, used, words) }];
  });
  const key = seen.map(({ m, small }) => `${m.frame}${small ? "-" : ""}`).join("|");
  useLayoutEffect(() => { place(); }, [key]);
  // The mark under the keyboard went (it was removed, here or by a teammate): the board has the keyboard then, not nothing.
  useLayoutEffect(() => {
    const id = focused.current;
    if (!id || seen.some(({ m }) => m.frame === id)) return;
    focused.current = null;
    if (typeof document !== "undefined" && document.activeElement === document.body) focus();
  });
  if (!seen.length) return null;
  return (
    <div ref={layer} class="fb-pins made-pins state-pins">
      {seen.map(({ m, turned, left, small }) => {
        const says = stateSentence(m, when(m.at));
        return (
          <div key={m.frame} class="pin-at" data-shape={m.frame}>
            <button type="button" class="made-mark state-mark" style={{ marginInlineStart: `${Math.round(left)}px` }} data-state={m.state} data-changed={m.changed ? "" : undefined} data-small={small ? "" : undefined} data-turned={turned ? "" : undefined}
              data-arriving={arriving.has(m.frame) ? "" : undefined} title={says} aria-label={`${m.name}: ${says} ${m.look ? "See who looked" : canEdit ? "Change it" : `Open ${STANDS_LIST}`}`}
              {...(m.look || canEdit ? { "aria-haspopup": m.look ? "dialog" as const : "menu" as const, "aria-expanded": open === m.frame } : {})} data-look={m.look?.mine ? "mine" : m.look && !m.changed && m.look.words === SAYS.changes ? "changes" : undefined}
              onAnimationEnd={(e) => { if (e.target === e.currentTarget) e.currentTarget.removeAttribute("data-arriving"); }}
              onFocus={() => { focused.current = m.frame; }} onBlur={() => { focused.current = null; }}
              onClick={(e) => press(m, e.currentTarget)}>
              <Icon name={shownIcon(m)} size={12} /><span>{shownWords(m)}</span>{!small && shownFaces(m).length > 0 && <i class="state-faces" aria-hidden="true">{shownFaces(m).slice(0, FACES).map((name) => <Avatar key={name} name={name} size={14} />)}</i>}
            </button>
          </div>
        );
      })}
    </div>
  );
}

/** Every frame that has a mark, under what it says. A press brings the frame into view and leaves the list where it is. */
function StatesList({ shown, open, wanted, toggle, go }: { shown: readonly ShownState[]; open: boolean; /** The person asked for it: the keyboard goes to it, once. */ wanted: { current: boolean }; toggle(): void; go(id: ShapeId): void }) {
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!wanted.current || !box.current) return;
    wanted.current = false;
    box.current.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  });
  return (
    <section ref={box} class="chat-note fb-queue state-list" aria-label={STANDS_LIST} data-mini-region="frame-states" data-mini-region-label={STANDS_LIST}>
      <Button size="sm" kind="ghost" class="flush" icon={open ? "down" : "right"} expanded={open} onClick={toggle}>{STANDS_LIST}</Button>
      {open && groupStates(shown).map(({ state, frames }) => (
        <div key={state} class="state-group">
          <h3 id={`state-${state}`}><Icon name={STATE_ICON[state]} size={12} /><span>{STATE_WORDS[state]}</span></h3>
          <ul aria-labelledby={`state-${state}`}>
            {frames.map((s) => (
              <li key={s.frame} data-state-frame={s.frame}>
                <Button size="sm" kind="ghost" class="flush" label={`Go to ${s.name}. ${s.who}, ${when(s.at)}.${s.changed ? " Changed since then." : ""}${s.look ? ` ${s.look.says}.` : ""}`} onClick={() => go(s.frame)}><span class="state-name" title={s.name}>{s.name}</span></Button>
                <span class="state-by" aria-hidden="true">{s.look && (!s.changed || s.look.mine) ? s.look.words : s.changed ? "Changed since" : `${s.who}, ${when(s.at)}`}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
