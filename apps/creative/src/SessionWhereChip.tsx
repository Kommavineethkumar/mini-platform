// Where this session is (Trail, Labs; sessionWhere.ts, docs/design/trail.md "Where this session is"). The session's own chip at the
// end of its Trail path ("… › Creative · Spring launch") becomes a button once this device knows a place the session connects
// to: the board it came from, the Builder app it reviews or followed into, the frame a talk is about. A session with no path but
// such a place shows that one chip on its own, as Builder does for an app that came from no hand-off. Pressing it opens one small
// panel under the chip, the kit's Popover as a dialog named "Where Spring launch is": the focus moves to the first row's Open and
// goes back to the chip when it closes; Escape or a press outside closes it. One row per place, in order, each the place's app
// mark and name, its state in a short phrase, and Open, through the way back this device kept. Nothing else: the session's
// header keeps its own actions, and no row does what one of them does.
//
// The board knows the session: the boards the session was put on are Canvas's to know. With the lab on, Creative asks Canvas
// (`boards`, `work.feedback.canvas` 1.7) when the session opens, so a board can make the chip a button on its own, and again each
// time the panel opens, so what it says is current. Nothing waits for the answer; an answer for an earlier ask or another session is
// dropped. Say only what was confirmed: no answer (Canvas not there, older, its lab off, late) keeps a board Canvas named before
// as a row with its Open, saying "Canvas board not confirmed" rather than what Canvas said then (`boardsAfter`); with none named
// before, nothing shows, as before. A board Canvas says shows an older version offers Update (sessionWhere.ts): the same open, with
// Canvas's in-step hint on its link.
//
// The talk finds its board everywhere (talkBoard.ts): a talk's session is listed with the talk's key, but the frame it is about is a
// stop of the path only on the device that started the talk. When the listing carries a key and the path does not know the board,
// Creative asks Canvas (`talk-board`, 1.9) with the key alone, at the same two moments it asks `boards` (when the session opens, so
// the talk can make the chip a button on its own, and each time the panel opens) and never otherwise. The answer to an earlier ask,
// or for another session or key, is dropped; no answer keeps a board Canvas named before, not confirmed (`talkBoardAfter`).
//
// Motion: the panel fades and scales in as every kit pop-up does, and not with reduced motion; the rows do not move. Kit tokens
// only (SessionWhereChip.css). Off, or with nothing known: no button and no panel.
//
// Leave as one motion (docs/design/trail.md): a row's Open or Update gives the kit's send-off where the row's button was (the panel
// has closed by then), and its way back carries `from` (Creative and the session's title, as the chip shows it), so the board or
// the app it opens can say "From Creative · Spring launch".
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { Icon, linkButtonClass, Popover, TRAIL_APP_ICON, trailSendOff, withTrailFrom, type TrailHereOpen, type TrailStop } from "@mini/kit";
import { mini, workFeedbackSource, type MiniLink, type WorkBoards } from "@mini/sdk";
import { readBack } from "./handoff";
import type { Kind } from "./model";
import { readSketchReviews, SKETCH_REVIEWS_KEY } from "./reviewFollows";
import { boardsAfter, sessionFacts, sessionWhere, talkStopOf, whereLabel, type KnownBoards, type SessionBoard, type SessionPlace } from "./sessionWhere";
import { readTalks, TALKS_KEY } from "./talkAgain";
import { listedTalkKey, talkBoardAfter, talkBoardOf, type KnownTalkBoard, type TalkBoard } from "./talkBoard";
import { trailLab } from "./trail";
import "./SessionWhereChip.css";

/** The panel's width: 300, narrower on a narrow window so it never runs off the side. */
const POP_WIDTH = 300;
const popWidth = (): number => Math.max(200, Math.min(POP_WIDTH, (typeof window === "undefined" ? POP_WIDTH : window.innerWidth) - 16));

export interface SessionWhereProps {
  /** The session's title, as its chip shows it. */
  title: string;
  places: readonly SessionPlace[];
  x: number;
  y: number;
  width: number;
  /** Open a place there, through its way back; the panel has already closed. */
  onOpen: (to: SessionPlace["app"], params: Record<string, unknown>) => void;
  onClose: () => void;
}

/** The panel itself. */
export function SessionWhere(p: SessionWhereProps) {
  const label = whereLabel(p.title);
  const box = useRef<HTMLDivElement>(null);
  // The focus moves in, to the first Open (or the panel itself when no row has one).
  useEffect(() => { const el = box.current; if (el) (el.querySelector<HTMLElement>(".session-where-act") ?? el).focus({ preventScroll: true }); }, []);
  return (
    <Popover x={p.x} y={p.y} width={p.width} label={label} role="dialog" onClose={p.onClose}>
      <div ref={box} class="session-where" tabIndex={-1}>
        <p class="session-where-head" aria-hidden="true">{label}</p>
        <ul class="session-where-list" aria-label={label}>
          {p.places.map((place, i) => (
            <li key={`${place.kind}:${i}`} class="session-where-row" data-place={place.kind}>
              <span class="session-where-mark" aria-hidden="true"><Icon name={TRAIL_APP_ICON[place.app]} size={14} /></span>
              <span class="session-where-words">
                <span class="session-where-name ell" title={place.name}>{place.name}</span>
                <span class="session-where-state">{place.state}</span>
              </span>
              {place.open && (
                <button type="button" class={linkButtonClass("accent", "inline", "hover", "session-where-act")} aria-label={place.open.name ?? place.open.title} title={place.open.title}
                  onClick={() => { const o = place.open; if (!o) return; p.onClose(); p.onOpen(o.to, o.params); }}>{place.open.label}</button>
              )}
            </li>
          ))}
        </ul>
      </div>
    </Popover>
  );
}

/** What this device keeps about a session outside its room: the app its sketch's review followed into, and whether it is a talk. */
interface Kept { made: { project: string; name: string } | null; talk: boolean }

const kvApi = () => { try { return mini.kv; } catch { return undefined; } };
const linkApi = (): MiniLink | undefined => { try { return (mini as { link?: MiniLink }).link; } catch { return undefined; } };

/** The boards of a `boards` answer that Creative would open: each way back read again by Creative's own rule for a Canvas link. */
export function boardsOf(answer: WorkBoards): SessionBoard[] | null {
  if (answer.state !== "known") return null;
  return answer.boards.flatMap((b) => {
    const back = readBack("canvas", b.back)?.params;
    return back ? [{ name: b.name, ...(b.older === undefined ? {} : { older: b.older }), back }] : [];
  });
}
const labNow = (): boolean => { try { return trailLab(mini.settings); } catch { return false; /* not hosted yet */ } };

/** Read this device's records about one session; nothing when they cannot be read. */
async function keptFor(session: string): Promise<Kept> {
  const kv = kvApi();
  if (!kv) return { made: null, talk: false };
  const [reviews, talks] = await Promise.all([kv.get(SKETCH_REVIEWS_KEY).catch(() => undefined), kv.get(TALKS_KEY).catch(() => undefined)]);
  const made = readSketchReviews(reviews).find((r) => r.session === session)?.made;
  return { made: made ? { project: made.project, name: made.name } : null, talk: readTalks(talks).some((t) => t.session === session) };
}

export interface UseSessionWhere {
  session: string;
  title: string;
  kind: Kind;
  /** The session's Trail path, as Session shows it (only with the lab on). */
  trail: readonly TrailStop[] | undefined;
  /** The session's room as read. */
  entries: readonly { id: string; value: unknown }[];
  onOpen: (to: SessionPlace["app"], params: Record<string, unknown>) => void;
}

/**
 * The chip's button (the kit Trail's `here.open`) and the panel it opens. No button while the lab is off or this device knows no
 * place: the last chip then stays plain words.
 */
export function useSessionWhere(o: UseSessionWhere): { chip: TrailHereOpen | undefined; sheet: JSX.Element | null } {
  const [on, setOn] = useState(labNow);
  useEffect(() => { try { return mini.on("settings", (s) => setOn(trailLab(s))); } catch { return undefined; } }, []);
  const [kept, setKept] = useState<Kept>({ made: null, talk: false });
  const facts = useMemo(() => sessionFacts(o.kind, o.entries), [o.kind, o.entries]);
  // Read again when the app the session follows changes: Builder's `made` writes the record and the room together.
  const appName = facts.appName;
  const [asked, setAsked] = useState(0);
  // The talk travels with the board: the key the list of sessions carries for this session, read again each time the panel opens.
  const talkKey = useMemo(() => (on ? listedTalkKey(o.session) : null), [on, o.session, asked]);
  useEffect(() => {
    if (!on) { setKept({ made: null, talk: false }); return; }
    let live = true;
    void keptFor(o.session).then((k) => { if (live) setKept(k); }, () => undefined);
    return () => { live = false; };
  }, [on, o.session, appName, asked]);
  // The board knows the session: asked of Canvas when the session opens and each time the panel opens; late answers are dropped.
  const source = useMemo(() => { const link = linkApi(); return on && link ? workFeedbackSource(link) : null; }, [on]);
  useEffect(() => () => source?.rest(), [source]);
  // The link rests once nothing asked of it is still waiting: `boards` and `talk-board` may be out at once.
  const waiting = useRef(0);
  const ask = <T,>(call: (s: NonNullable<typeof source>) => Promise<T>): Promise<T> | null => {
    if (!source) return null;
    waiting.current++;
    return call(source).finally(() => { if (--waiting.current === 0) source.rest(); });
  };
  const [boards, setBoards] = useState<KnownBoards | null>(null);
  const boardAsk = useRef(0);
  useEffect(() => {
    if (!source) return;
    const n = ++boardAsk.current, session = o.session;
    // Canvas's answer, or none: a board named before then says it is not confirmed now.
    const heard = (list: SessionBoard[] | null) => { if (n === boardAsk.current) setBoards((b) => boardsAfter(b, session, list)); };
    void ask((s) => s.boards(session))?.then((a) => heard(boardsOf(a)), () => heard(null));
  }, [source, o.session, asked]);
  const known = boards && boards.session === o.session ? boards : null;
  // The talk finds its board everywhere: only for a talk whose board the path does not know, at the same moments as `boards`.
  const covered = useMemo(() => talkStopOf(o.trail, true) !== null, [o.trail]);
  const [talkBoard, setTalkBoard] = useState<KnownTalkBoard | null>(null);
  const talkAsk = useRef(0);
  useEffect(() => {
    const n = ++talkAsk.current, session = o.session, key = talkKey;
    if (!source || !key || covered) return;
    const heard = (b: TalkBoard | null | undefined) => { if (n === talkAsk.current) setTalkBoard((was) => talkBoardAfter(was, session, key, b)); };
    void ask((s) => s.talkBoard(key))?.then((a) => heard(talkBoardOf(a)), () => heard(undefined));
  }, [source, o.session, asked, talkKey, covered]);
  const talkHere = talkBoard && talkKey && !covered && talkBoard.session === o.session && talkBoard.key === talkKey ? talkBoard : null;
  const places = useMemo(() => (on ? sessionWhere({
    session: o.session, trail: o.trail, ...facts, ...kept, talk: kept.talk || !!talkKey,
    boards: known?.list ?? null, boardsConfirmed: known?.confirmed ?? true, talkBoard: talkHere,
  }) : []), [on, o.session, o.trail, facts, kept, talkKey, known, talkHere]);
  const [at, setAt] = useState<{ x: number; y: number; w: number; chip: HTMLButtonElement } | null>(null);
  const has = places.length > 0;
  useEffect(() => { if (!has) setAt(null); }, [has]);
  const close = () => {
    const chip = at?.chip;
    setAt(null);
    // The kit's popover does not hand the focus back itself: when it went nowhere (Escape, a row's Open), the chip takes it.
    requestAnimationFrame(() => { if (chip?.isConnected && (!document.activeElement || document.activeElement === document.body)) chip.focus({ preventScroll: true }); });
  };
  const chip: TrailHereOpen | undefined = has ? {
    label: whereLabel(o.title),
    expanded: !!at,
    onPress: (el) => {
      if (at) { close(); return; }
      const r = el.getBoundingClientRect();
      setAt({ x: Math.round(r.left), y: Math.round(r.bottom) + 4, w: popWidth(), chip: el });
      setAsked((n) => n + 1);
    },
  } : undefined;
  // Leave as one motion: the send-off on the row pressed, and the session's title for the arrival there.
  const leave = (to: SessionPlace["app"], params: Record<string, unknown>) => { trailSendOff(to); o.onOpen(to, withTrailFrom(params, "creative", o.title)); };
  const sheet = has && at ? <SessionWhere title={o.title} places={places} x={at.x} y={at.y} width={at.w} onOpen={leave} onClose={close} /> : null;
  return { chip, sheet };
}
