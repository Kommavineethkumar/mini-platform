// Talk and point (Labs, docs/superpowers/specs/2026-12-09-talk-and-point-design.md), the shell's runtime: follows Voice's published
// session (`voice.session`, through the link broker) to know when it listens, keeps the marks the person makes meanwhile, asks the frame
// under a loop for a picture through Lasso's capture path (`lasso.capture`), and tells Voice the current marks (`voice.marks`) so the
// words it sends to the Agent carry them. With the `labs.talkpoint` switch off nothing here marks, captures or tells Voice anything.
// The pure model is talkPoint.ts; the layer the person draws on is frame/TalkPointOverlay.tsx.
import { effect, signal, untracked } from "@preact/signals";
import { TALK_MARKS_COMMAND, type TalkBox } from "@mini/types/talkPoint";
import { BROWSER_APP } from "./labs";
import { labTalkpoint } from "./labSignals";
import { VOICE_ID } from "./island";
import { base64Size, bigEnough, captureDeps, checkCapture, frameUnder, toFrameRect, type CaptureDeps } from "./lassoCapture";
import { toolbarStates } from "./toolbar";
import {
  addMark, describeApp, describePart, gestureOf, markLabel, noPictureNote, pictureRoom, toWire, undoMark, updateMark, VOICE_OFF, voiceLiveOf,
  type PageInfo, type Pt, type ShellMark, type VoiceLive,
} from "./talkPoint";
import { announce } from "./announce";
import { frameById, post } from "../frame/bridge";
import { SESSION_ITEM_ID } from "../frame/voice/hostState";
import { partName, targetAt } from "../frame/layoutEdit/point";

/** What Voice's session says now (only the Voice app's own session counts). */
export const voiceLive = signal<VoiceLive>(VOICE_OFF);
/** The marks of the sentence being spoken. */
export const talkMarks = signal<ShellMark[]>([]);
/** When listening started, epoch ms, as the shell saw it. */
let since = 0;
/** How many marks Voice was last told about: an empty list is only sent to take marks back (undo to none, the lab turned off). */
let told = 0;

export interface TalkDeps {
  now(): number;
  /** The frames showing now and the capture call (Lasso's own, state/lassoCapture.ts). */
  capture: Pick<CaptureDeps, "frames" | "ask">;
  /** What the Browser told the band about the page in a frame (url, private), when it did. */
  page(frameId: string): PageInfo | undefined;
  /** The name of Mini's own part under a point ("Sidebar", "Pane header · Notes"), from the part registry. */
  part(x: number, y: number): string | undefined;
  /** Tell Voice the marks. */
  tell(args: unknown): void;
  announce(text: string): void;
}

export const realTalkDeps: TalkDeps = {
  now: () => Date.now(),
  capture: captureDeps,
  page: (frameId) => {
    const s = toolbarStates.peek()[frameId];
    return s ? { url: s.url, text: s.text, private: s.private } : undefined;
  },
  part: (x, y) => { const el = targetAt(x, y); return el ? partName(el) : undefined; },
  tell: (args) => {
    // Only Voice's own session frame: the retired Voice Island app never learned this command.
    const ctx = frameById(SESSION_ITEM_ID);
    if (ctx?.ready && ctx.appId === VOICE_ID) post(ctx, { type: "command", name: TALK_MARKS_COMMAND, args });
  },
  announce: (text) => announce(text),
};
let deps: TalkDeps = realTalkDeps;
/** Test hook: swap the side effects. */
export function setTalkDeps(d: Partial<TalkDeps> | null): void { deps = d ? { ...realTalkDeps, ...d } : realTalkDeps; }

/** Marking works now: the lab is on and Voice is listening. */
export const canMark = (): boolean => labTalkpoint.peek() && voiceLive.peek().listening;

function setMarks(next: ShellMark[], tell: boolean): void {
  talkMarks.value = next;
  if (!tell || (!next.length && !told)) return;
  told = next.length;
  deps.tell(toWire(since, next));
}

/** The sentence is over (Voice stopped listening, the session ended, the lab went off): the marks go. Voice keeps what it was told. */
function clear(tellVoice = false): void {
  if (talkMarks.peek().length || told) setMarks([], tellVoice);
  told = 0;
}

/** The link broker saw a `voice.session` state (or the provider left: `undefined`). Wired in islandWire.ts. */
export function followVoiceSession(link: string, appId: string, data: unknown): void {
  if (link !== "voice.session" || appId !== VOICE_ID) return;
  const next = data === undefined ? VOICE_OFF : voiceLiveOf(data);
  const prev = voiceLive.peek();
  if (next.listening && (!prev.listening || next.n !== prev.n)) { clear(); since = deps.now(); }
  else if (!next.listening && prev.listening) clear();
  if (next.listening !== prev.listening || next.open !== prev.open || next.n !== prev.n) voiceLive.value = next;
}

/** The switch went off: marks made so far go, and Voice is told so it does not send them. */
export function labWentOff(): void { clear(true); }

// ---------------------------------------------------------------- making marks

interface Where { on: string; app?: string; appName?: string; frameId?: string; page?: PageInfo }

function whereIs(box: TalkBox): Where {
  const frames = deps.capture.frames();
  const hit = frameUnder(box, frames.map((f) => ({ id: f.id, box: f.box })));
  const frame = hit && frames.find((f) => f.id === hit.id);
  if (frame) {
    const page = frame.app === BROWSER_APP ? deps.page(frame.id) : undefined;
    return { on: describeApp(frame.appName, page), app: frame.app, appName: frame.appName, frameId: frame.id, page };
  }
  return { on: describePart(deps.part(box.x + box.w / 2, box.y + box.h / 2)) };
}

/**
 * The person pressed and let go on the layer: a pin, or a region whose picture is then asked of the frame under it. Returns the new
 * mark's number, or null when nothing was made (marking is not on, or the list is full).
 */
export function markFrom(path: readonly Pt[], vp: { w: number; h: number }): number | null {
  if (!canMark() || !path.length) return null;
  const g = gestureOf(path, vp);
  const box: TalkBox = g.kind === "pin" ? { x: g.at.x, y: g.at.y, w: 0, h: 0 } : g.box;
  const w = whereIs(box);
  const at = deps.now();
  const before = talkMarks.peek();
  const next = addMark(before, {
    kind: g.kind, at, ms: Math.max(0, at - since), box, on: w.on, ...(w.app ? { app: w.app } : {}),
    ...(g.kind === "region" ? { path: [...path], capturing: true } : {}),
  });
  const mark = next.at(-1);
  if (next === before || !mark) { deps.announce("That is as many marks as one sentence can carry."); return null; }
  setMarks(next, true);
  deps.announce(markLabel(mark));
  if (g.kind === "region") void capture(mark.n, box, w);
  return mark.n;
}

/** Ask the frame under the loop for a picture. Whatever goes wrong stays a quiet note on the mark: no toasts while the person talks. */
async function capture(n: number, box: TalkBox, w: Where): Promise<void> {
  const settle = (patch: Partial<ShellMark>) => {
    const cur = talkMarks.peek();
    const next = updateMark(cur, n, { ...patch, capturing: false });
    if (next !== cur && canMark()) setMarks(next, true);
  };
  const frame = w.frameId ? deps.capture.frames().find((f) => f.id === w.frameId) : undefined;
  if (!frame) { settle({ note: noPictureNote(undefined, "noapp") }); return; }
  if (w.page?.private) { settle({ note: "a private tab: no picture leaves it" }); return; }
  const local = toFrameRect({ left: frame.box.x, top: frame.box.y, width: frame.box.w, height: frame.box.h }, frame.layout, box);
  if (!bigEnough(local, 1)) { settle({ note: noPictureNote(frame.appName, "unsupported") }); return; }
  let ans: Awaited<ReturnType<CaptureDeps["ask"]>>;
  try { ans = await deps.capture.ask(frame.id, local); } catch { ans = { error: { code: "failed" } }; }
  if (ans.error) {
    const code = ans.error.code;
    settle({ note: noPictureNote(frame.appName, code === "not_found" || code === "unsupported" ? "unsupported" : code === "timeout" ? "timeout" : "failed") });
    return;
  }
  const c = checkCapture(ans.output);
  if (!c.ok) { settle({ note: noPictureNote(frame.appName, c.reason === "none" ? "unsupported" : c.reason === "toolarge" ? "toolarge" : "failed") }); return; }
  const room = pictureRoom(talkMarks.peek().filter((m) => m.n !== n), base64Size(c.image.data));
  if (room) { settle({ note: room }); return; }
  settle({ picture: c.image });
}

/** Esc: the last mark goes. True when one did. */
export function undoLastMark(): boolean {
  const gone = talkMarks.peek().at(-1);
  if (!canMark() || !gone) return false;
  setMarks(undoMark(talkMarks.peek()), true);
  deps.announce(`Mark ${gone.n} removed.`);
  return true;
}

const escaped = new WeakSet<Event>();
/**
 * Escape while marking: undo the last mark and say the key was used. Idempotent per key event, so the island's own Escape handling
 * (frame/voice/IslandHost.tsx, which would end the session) and the layer's can both ask and only one mark goes.
 */
export function escapeTalkMark(e: KeyboardEvent): boolean {
  if (escaped.has(e)) return true;
  if (e.key !== "Escape" || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false;
  if (!undoLastMark()) return false;
  escaped.add(e);
  return true;
}

/** Test hook. */
export function resetTalkPointForTests(): void {
  talkMarks.value = [];
  voiceLive.value = VOICE_OFF;
  since = 0;
  told = 0;
  deps = realTalkDeps;
}

let wired = false;
/** Follow Voice's session through the link broker and the lab's switch. Idempotent; called by state/islandWire.ts `wireIsland`. */
export function wireTalkPoint(broker: { onState: (link: string, appId: string, data: unknown) => void }): void {
  if (wired) return;
  wired = true;
  const prev = broker.onState;
  broker.onState = (link, appId, data) => { prev(link, appId, data); followVoiceSession(link, appId, data); };
  effect(() => { if (!labTalkpoint.value) untracked(labWentOff); });
}
