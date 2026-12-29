// Asking teammates to look at a frame (frameLooks.ts), on the board: the shared room, writing an ask or an answer, telling the people
// in it, and the two things to press: the card a frame's mark opens while somebody was asked (LookCard.tsx) and the list of people to ask.
//
// Telling goes through the board's own chat, as a question in a comment does (useAsks.ts), and only once the room has the ask or the
// answer: everyone asked finds one row in their inbox, and whoever asked finds one for each answer. Nobody hears of what they did
// themselves. A line that did not go is said on the card, with a button that sends it.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { isCollabPermissionError, type MiniCollab } from "@mini/sdk";
import { useCollabRoom } from "@mini/kit";
import type { CanvasRoom } from "./collab";
import {
  answerId, answerNotice, answerValue, askId, askNotice, askPlan, asksOf, askValue, backId, differs, framesByNote, LIMITS, lookProblem, LOOKS_ROOM, names, roundCounts, roundsOf, summaryWords, tallyOf, tellsOf,
  type LookEntry, type LookValue, type Person, type Round, type Says,
} from "./frameLooks";
import type { FrameState } from "./frameStands";
import { AskForLook, LookCard } from "./LookCard";
import type { ShapeId } from "./model";
import type { CanvasChat } from "./panelHooks";
import { useBesideRoom } from "./useBesideRoom";
import type { Asks } from "./useAsks";

/** The clocks of two people may differ by this much before a line that is not in the chat counts as not sent. */
const CLOCK_MS = 5 * 60_000;
const GONE = "This frame is no longer on the board, so nobody was asked.";
const NOT_SAVED = "This could not be saved. Try again in a moment.";

/** What asking needs of the board beside the marks. */
export interface LooksHost {
  chat: CanvasChat;
  /** Who can be asked, as in a comment; null where there is nobody to ask. */
  asks: Pick<Asks, "people" | "load" | "online"> | null;
  /** The board, as a person calls it, and who is on it: "Launch". */
  board: string; where: string;
  /** Comments of this frame that nobody has resolved, and the way to them. */
  comments(frame: ShapeId): number;
  openComments(frame: ShapeId): void;
  /** The message of the notice this view was opened from, if any. */
  arrival: { message: string; n: number } | null;
  /** Something worked. */
  tell(text: string): void;
}
export interface FrameLooks {
  me: string;
  /** The round of each frame that is ready to look at. */
  rounds: ReadonlyMap<ShapeId, Round>;
  canAsk: boolean;
  /** Opens the list of people. */
  ask(frame: ShapeId): void;
  dialog: ComponentChildren;
  card(o: { frame: ShapeId; x: number; y: number; onClose(): void; agree(): void; change(): void }): ComponentChildren;
  /** The frame a line of the chat is about. */
  frameOf(clientId: string | undefined): ShapeId | undefined;
}


export function useFrameLooks(o: {
  collab: MiniCollab | undefined; room: CanvasRoom | null; host: LooksHost | undefined; canEdit: boolean;
  stateOf(frame: ShapeId): FrameState | undefined;
  /** What is in a frame now. `doc`: what that depends on. */
  print(frame: ShapeId): string | null; doc: unknown;
  /** Says that it is ready to look at, as it is now. False when that could not be kept. */
  ready(frame: ShapeId): Promise<boolean>;
  nameOf(frame: ShapeId): string; say(text: string): void; did(words: string): void;
  arrive(frame: ShapeId): void;
}): FrameLooks | null {
  const { host, room: canvas } = o, team = !!host && !!canvas && canvas.scope.kind !== "personal";
  const h = useRef(o);
  h.current = o;
  const room = useBesideRoom<LookValue>(team ? o.collab : undefined, canvas, LOOKS_ROOM, lookProblem), state = useCollabRoom<LookValue, never>(room);
  const live = !!room && state.room === room && (state.status === "live" || state.status === "offline");
  const entries = (live ? state.entries : []) as unknown as readonly LookEntry[], chat = host?.chat, items = chat?.items;
  const self: Person = { id: canvas?.scope.self?.id ?? "me", name: canvas?.scope.self?.name ?? "" };
  const all = useMemo(() => roundsOf(entries, items ?? [], o.print), [entries, items, o.doc]);
  const rounds = new Map([...all].filter(([frame]) => roundCounts(o.stateOf(frame))));
  const byNote = useMemo(() => framesByNote(entries), [entries]);

  // An answer from the inbox is a line of the chat, which may be further back than what was read when the board opened.
  const since = Math.min(...[...rounds.values()].filter((r) => !tallyOf(r).done).map((r) => r.at));
  useEffect(() => { if (chat?.status === "ready" && Number.isFinite(since)) chat.reach?.(since - CLOCK_MS); }, [chat?.status, since]);

  // Opened from the notice in the inbox: once the chat has that line and the board its frame, go straight to it.
  const arrived = useRef(0);
  useEffect(() => {
    const a = host?.arrival, line = a && arrived.current !== a.n && chat?.status === "ready" ? items?.find((m) => !m.pending && m.id === a.message) : undefined;
    const frame = line?.clientId ? byNote.get(line.clientId) : undefined;
    if (!a || !frame) return;
    arrived.current = a.n;
    h.current.arrive(frame);
  }, [host?.arrival, chat?.status, items, byNote]);

  // ---- telling
  /** What this window sends and has sent, by the id of the line. */
  const sent = useRef(new Map<string, "sending" | "told" | "not">()), [, repaint] = useState(0);
  /** Whom each of them tells: one that did not go is sent again to the same. */
  const meant = useRef(new Map<string, readonly Person[]>());
  const settle = (note: string, is: "sending" | "told" | "not") => { sent.current.set(note, is); repaint((n) => n + 1); };
  const send = async (note: string, body: string | null): Promise<boolean> => {
    if (!body) { settle(note, "not"); return false; }
    settle(note, "sending");
    const out = await h.current.host?.chat.send(body, note).catch(() => undefined);
    settle(note, out === "confirmed" ? "told" : "not");
    return out === "confirmed";
  };
  const canTell = chat?.status === "ready" && chat.canWrite, online = !!live && state.status === "live" && !!host?.asks?.online;
  const untold = (r: Round): boolean => {
    if ((r.sender?.id ?? r.by) !== self.id || r.pending || !chat || items?.some((m) => m.clientId === r.note)) return false;
    const is = sent.current.get(r.note);
    if (is) return is === "not";
    // Not in what was read of the chat says nothing, unless that goes back to before they were asked.
    const read = (items ?? []).filter((m) => !m.pending);
    return chat.status === "ready" && (!read.length || read.some((m) => !m.pending && (m.seq === 1 || m.at < r.at - CLOCK_MS)));
  };

  // ---- asking
  const refusal = (e: unknown): string => (isCollabPermissionError(e) ? "Your access to this board is view only, so nobody was asked." : NOT_SAVED);
  const ask = async (frame: ShapeId, people: readonly Person[]): Promise<string | null> => {
    const at = h.current, all = room ? room.entries() as unknown as LookEntry[] : [], was = asksOf(all).get(frame), again = !!was && differs(was.print, at.print(frame));
    if (!room) return NOT_SAVED;
    // As it is on the press and not as it was last drawn. A round that nobody waits for any more is not gone on with.
    const plan = askPlan(self, people, roundCounts(at.stateOf(frame)) ? roundsOf(all, at.host?.chat.items ?? [], at.print).get(frame) : undefined);
    // The mark is only touched once there is somebody to ask, and something to ask about.
    if (!at.print(frame)) return GONE;
    if (!plan.tell.length) return "Everyone here was asked about it as it is now.";
    if (plan.people.length > LIMITS.people) return `${LIMITS.people} people can be asked at most. Choose fewer.`;
    if (!(await at.ready(frame))) return NOT_SAVED;
    const print = h.current.print(frame), note = crypto.randomUUID();
    if (!print) return GONE;
    meant.current.set(note, plan.tell);
    try {
      const saved = await room.update(askId(self.id, frame), askValue(self, plan.people, print, note, was, plan.began));
      if (saved.pending) throw new Error("offline");
    } catch (e) { return refusal(e); }
    at.did("asked for a look");
    const told = await send(note, askNotice({ people: plan.tell, frame: at.nameOf(frame), board: at.host?.board ?? "team", again }));
    // Said here and not on the card, which may be closed by now.
    if (told) h.current.host?.tell(`${names(plan.tell)} ${plan.tell.length === 1 ? "was" : "were"} asked to look at “${at.nameOf(frame)}”.`);
    else h.current.say(`${names(plan.tell)} ${plan.tell.length === 1 ? "has" : "have"} not been told yet. Press the frame’s mark to tell them.`);
    return null;
  };
  /** The line did not go: a new one, under an id of its own that the room has first, as an id is sent once. */
  const tell = async (r: Round) => {
    if (!room || !canTell) return;
    settle(r.note, "sending");
    const now = asksOf(room.entries() as unknown as LookEntry[]).get(r.frame), note = crypto.randomUUID();
    if (now?.note !== r.note) { settle(r.note, "not"); return; }
    const others = now.people.filter((p) => p.id !== self.id), silent = others.filter((p) => !r.people.some((x) => x.id === p.id && x.look && !x.look.earlier)), to = meant.current.get(r.note) ?? (silent.length ? silent : others);
    meant.current.set(note, to);
    try { await room.update(askId(self.id, r.frame), askValue(self, now.people, now.print, note, now, now.sender && { id: now.by, name: now.name })); }
    catch (e) { settle(r.note, "not"); h.current.say(refusal(e)); return; }
    if (!(await send(note, askNotice({ people: to, frame: h.current.nameOf(r.frame), board: h.current.host?.board ?? "team", again: false })))) h.current.say("They could not be told. Try again in a moment.");
  };

  // ---- answering
  const tellAnswer = async (r: Round, note: string, says: Says, line: string): Promise<Person | null> => {
    const to = tellsOf(r, self.id);
    return to && (await send(note, answerNotice({ to: to.id, frame: h.current.nameOf(r.frame), board: h.current.host?.board ?? "team", says, line }))) ? to : null;
  };
  /** What this person answered without a connection: whoever asked is told once the room has it. */
  const kept = useRef(new Map<string, { frame: ShapeId; note: string; says: Says; line: string }>());
  useEffect(() => {
    if (!canTell || state.status !== "live") return;
    for (const [id, k] of [...kept.current]) {
      const e = entries.find((x) => x.id === id), r = all.get(k.frame);
      if (e?.pending) continue;
      kept.current.delete(id);
      if (r && (e?.value as { note?: unknown } | undefined)?.note === k.note) void tellAnswer(r, k.note, k.says, k.line).then((to) => { if (to) h.current.host?.tell(`Your answer went out, and ${to.name} was told.`); });
    }
  }, [entries, all, canTell, state.status]);
  const answer = async (r: Round, says: Says | null, line: string): Promise<boolean> => {
    if (!room) return false;
    const at = h.current, id = answerId(self.id, r.frame), print = at.print(r.frame), note = crypto.randomUUID();
    if (says && !print) return false;
    kept.current.delete(id);
    try {
      if (says && print) {
        const saved = await room.update(id, answerValue(self, says, line, print, note));
        if (saved.pending) { kept.current.set(id, { frame: r.frame, note, says, line }); h.current.host?.tell("Your answer is kept, and goes out when you are back online."); return true; }
      } else {
        // Said once more from the inbox before, that does not come back in its place: it was all taken back.
        const had = room.get(id), told = (had?.value as { note?: unknown } | undefined)?.note;
        await room.batch([...(had ? [{ op: "del" as const, id }] : []), { op: "set" as const, id: backId(self.id, r.frame), value: { v: 1 as const, ...(typeof told === "string" ? { note: told } : {}) } }]);
      }
    } catch (e) { at.say(isCollabPermissionError(e) ? "Your access to this board is view only, so your answer was not kept." : NOT_SAVED); return false; }
    // Taking an answer back calls nobody.
    if (!says) return true;
    at.did(says === "good" ? "said a frame looks good" : "said a frame needs changes");
    if (!tellsOf(r, self.id)) return true;
    const told = await tellAnswer(r, note, says, line);
    h.current.host?.tell(told ? `${told.name} was told.` : "Your answer is on the board.");
    return true;
  };

  const [asking, setAsking] = useState<{ frame: ShapeId; canvas: CanvasRoom | null } | null>(null);
  /** What is being typed about a frame, kept while its card is closed. */
  const drafts = useRef(new Map<ShapeId, string>());
  useEffect(() => { drafts.current.clear(); sent.current.clear(); meant.current.clear(); kept.current.clear(); }, [room]);
  const canAsk = !!live && o.canEdit && !state.readOnly && !!host?.asks && !!canTell;
  if (!team || !host || !live) return null;
  return {
    me: self.id, rounds, canAsk,
    ask: (frame) => setAsking({ frame, canvas }),
    frameOf: (clientId) => (clientId ? byNote.get(clientId) : undefined),
    dialog: asking && asking.canvas === canvas && canAsk && host.asks && (
      <AskForLook key={asking.frame} name={o.nameOf(asking.frame)} where={host.where} people={host.asks.people} load={host.asks.load} online={online} was={all.get(asking.frame)?.people ?? []}
        stays={(rounds.get(asking.frame)?.by ?? self.id) !== self.id} tells={(people) => askPlan(self, people, rounds.get(asking.frame)).tell}
        ask={(people) => ask(asking.frame, people)} onClose={() => setAsking(null)} />
    ),
    card({ frame, x, y, onClose, agree, change }) {
      const r = rounds.get(frame);
      return r && (
        <LookCard key={frame} x={x} y={y} round={r} name={o.nameOf(frame)} says={summaryWords(r, self.id)} me={self.id} canEdit={o.canEdit && !state.readOnly} online={online} comments={host.comments(frame)} untold={untold(r)} drafts={drafts.current}
          answer={(says, line) => answer(r, says, line)} again={canAsk ? () => ask(frame, r.people) : null} tell={() => tell(r)} openComments={() => { onClose(); host.openComments(frame); }} agree={agree} change={change} onClose={onClose} />
      );
    },
  };
}
