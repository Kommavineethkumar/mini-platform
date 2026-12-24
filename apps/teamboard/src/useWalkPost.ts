// The check-in a walk leads to, kept per board and outside any component: what was typed stays when the walk goes back to a
// person or is left, and so does a post Mini could not confirm, so nothing here offers to send that one again as if it were
// new. A post goes out only from a press, under one retry key, so asking Mini about it again never posts it twice.
import { useEffect, useState } from "preact/hooks";
import { actionsHere } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { Ctx } from "./core";
import { CHECKIN_LAB, WALK_LAB, boardLab } from "./labs";
import { LATEST_ACTION, POST_ACTION, isEmpty, postedWords, readFailure, readPosted, sendable, shownIn, tooLong } from "./walkPost";
import type { Health, Part, Place, Posted, Words } from "./walkPost";

/** How long a press waits for the person's own answer when a rule of theirs asks first. */
const ASK_MS = 10 * 60_000;

/** `asking`: a rule asks the person first. `unsure`: nobody can say whether it was posted. */
export type Phase = "idle" | "sending" | "asking" | "unsure" | "posted";
export interface WalkPost {
  /** The walk these words were filled in from (when it began). */
  walk: number;
  open: boolean; words: Words; health: Health | "";
  /** Parts the person changed: a refresh never touches those. */
  edited: ReadonlySet<Part>;
  /** The changed words are from an earlier walk. */
  carried: boolean;
  phase: Phase;
  /** With `unsure`: that attempt has ended, so the only way on is to look, or to post again on purpose. */
  over: boolean;
  problem: string;
  postedAt: number;
}
interface Sent {
  key: string; input: Words & { health: Health }; since: number;
  /** An earlier attempt that may have been posted too. This one being turned down does not settle it. */
  before: Sent | null;
}
export interface PostTo { ctx: Ctx; place: Place; /** The person's own name on the board. */ me?: string }

const fresh = (walk: number): WalkPost => ({ walk, open: false, words: { done: "", next: "", blockers: "" }, health: "", edited: new Set(), carried: false, phase: "idle", over: false, problem: "", postedAt: 0 });

class Kept {
  state = fresh(0);
  sent: Sent | null = null;
  readonly heard = new Set<() => void>();
  set(patch: Partial<WalkPost>) { this.state = { ...this.state, ...patch }; for (const f of [...this.heard]) f(); }
}
const boards = new Map<string, Kept>();
const keptFor = (c: Ctx): Kept => {
  const key = JSON.stringify([c.account ?? "", c.workspace, c.project ?? ""]);
  const had = boards.get(key) ?? new Kept();
  boards.set(key, had);
  return had;
};

/** Whether Check-ins is here and turned on. Null when Mini does not say. */
export async function checkinsHere(): Promise<boolean | null> {
  const r = await actionsHere<{ actions?: { id?: unknown }[] }>(mini).catch(() => null);
  return Array.isArray(r?.actions) ? r.actions.some((a) => a?.id === POST_ACTION) : null;
}

/** The switches are on and the board that was walked is still the one in front: what is sent goes to its check-ins. */
const still = ({ ctx }: PostTo): boolean => {
  const c = mini.context as Ctx | undefined, on = mini.settings;
  return boardLab(on, CHECKIN_LAB) && boardLab(on, WALK_LAB) && (!c || (c.account === ctx.account && c.workspace === ctx.workspace && c.project === ctx.project));
};

const NOT_HERE = "Check-ins is not installed here, or it is turned off.";
const STOPPED = "Mini stopped, because you left this board or turned the Labs switch off.";

/**
 * One attempt under its key, with the wait for the person's own answer when a rule asks first. Mini asks before it looks at what
 * the key has done, so a no, or none, says nothing about an earlier try under the same key.
 */
async function attempt(k: Kept, to: PostTo, sent: Sent): Promise<Posted> {
  const until = Date.now() + ASK_MS;
  // A yes covers one call, so this ends: it goes round again only after one was given.
  for (;;) {
    if (!still(to)) return { is: "refused", message: STOPPED, early: true };
    const got = await mini.cap("actions.invoke", "invoke", { action: POST_ACTION, input: sent.input, waitMs: 0, idempotencyKey: sent.key }).then(readPosted, readFailure);
    if (got.is !== "ask") return got;
    k.set({ phase: "asking" });
    let answer: unknown = "pending";
    while (answer === "pending" && still(to) && Date.now() < until) {
      answer = (await mini.cap<{ status?: unknown }>("actions.invoke", "wait", { request: got.request, timeoutMs: 25_000 }).catch(() => undefined))?.status;
    }
    if (answer === "denied") return { is: "refused", message: "You did not allow it.", early: true };
    if (answer !== "allowed") return { is: "refused", message: still(to) ? "It was not allowed in time." : STOPPED, early: true };
    k.set({ phase: "sending" });
  }
}

const seen = async (to: PostTo, sent: Sent): Promise<boolean> => {
  const latest = await mini.cap("actions.invoke", "invoke", { action: LATEST_ACTION, input: {}, waitMs: 0 }).catch(() => null) as { status?: unknown; output?: unknown } | null;
  return latest?.status === "ok" && shownIn(latest.output, { ...sent, me: to.me }, to.place.kind === "project");
};

function finish(k: Kept, to: PostTo, end: Posted) {
  // Nobody may be looking at the form by now: then it is said once, where they are.
  const away = !k.heard.size || (end.is !== "posted" && !k.state.open);
  if (end.is === "posted") {
    k.sent = null;
    k.set({ phase: "posted", over: false, problem: "", edited: new Set(), carried: false, open: false, postedAt: Date.now() });
    if (away) mini.ui.toast(postedWords(to.place));
  } else if (end.is === "refused") {
    const problem = `The check-in was not posted. ${end.message}`;
    const before = k.sent?.before ?? null;
    k.sent = before;
    k.set({ phase: before ? "unsure" : "idle", over: !!before, problem });
    if (away) mini.ui.toastError(problem);
  } else {
    k.set({ phase: "unsure", over: end.is === "unsure" && end.over, problem: "" });
    if (away) mini.ui.toastError("Mini could not confirm your check-in. It may already be posted: look in Check-ins.");
  }
}

async function run(k: Kept, to: PostTo, sent: Sent) {
  k.set({ phase: "sending", problem: "" });
  let end = await attempt(k, to, sent);
  // Its answer was lost on the way back: Check-ins' own list may show it.
  if (end.is === "unsure" && end.over && await seen(to, sent)) end = { is: "posted" };
  finish(k, to, end);
}

const busy = (s: WalkPost): boolean => s.phase === "sending" || s.phase === "asking";

/** The press on Post, or on Post again. Says why not when it cannot go out, and sends nothing then. */
async function send(k: Kept, to: PostTo): Promise<void> {
  const s = k.state;
  if (busy(s) || s.phase === "posted" || (s.phase === "unsure" && !s.over)) return;
  const words = sendable(s.words);
  const problem = tooLong(words, to.place.kind === "project") || (isEmpty(words) ? "There is nothing to post yet. Write a line in one of the three." : s.health ? "" : "Choose how it is going first.");
  if (problem || !s.health) { k.set({ problem }); return; }
  const sent: Sent = { key: `teamboard.walk:${crypto.randomUUID()}`, input: { ...words, health: s.health }, since: Date.now(), before: s.phase === "unsure" ? k.sent : null };
  k.set({ phase: "sending", problem: "" });
  if (await checkinsHere() === false) {
    // One that may be posted stays that way: what is missing now says nothing about it.
    k.set({ phase: s.phase, problem: `Nothing was sent. ${NOT_HERE}` });
    return;
  }
  k.sent = sent;
  await run(k, to, sent);
}

/** The press on Check again: asks about the same attempt, or looks for it in Check-ins once that attempt has ended. */
async function check(k: Kept, to: PostTo): Promise<void> {
  const { sent, state } = k;
  if (state.phase !== "unsure" || !sent) return;
  k.set({ phase: "sending", problem: "" });
  if (!state.over) {
    const end: Posted = await checkinsHere() === false ? { is: "refused", message: NOT_HERE, early: true } : still(to) ? await attempt(k, to, sent) : { is: "refused", message: STOPPED, early: true };
    if (end.is === "refused" && end.early) k.set({ phase: "unsure", problem: `Mini could not check. ${end.message}` });
    else finish(k, to, end.is === "unsure" && end.over && await seen(to, sent) ? { is: "posted" } : end);
    return;
  }
  if (await seen(to, sent)) finish(k, to, { is: "posted" });
  else k.set({ phase: "unsure", problem: "The newest check-ins do not show it. It may still turn up there." });
}

export interface WalkPostUse extends WalkPost {
  show: (open: boolean) => void;
  type: (part: Part, text: string) => void;
  choose: (health: Health) => void;
  /** Leaves an earlier walk's words behind. */
  restart: () => void;
  send: () => void; check: () => void;
}

export function useWalkPost(to: PostTo, walk: number, fill: () => Words): WalkPostUse {
  const { account, workspace, project } = to.ctx;
  const [k] = useState(() => {
    const kept = keptFor({ account, workspace, project }), s = kept.state;
    if (s.phase === "posted" && s.walk !== walk) kept.state = fresh(walk);
    // Another walk: how it is going is asked again, and only words the person wrote stay.
    else if (s.phase === "idle" && s.walk !== walk) kept.state = { ...fresh(walk), words: s.words, edited: s.edited, carried: s.edited.size > 0 };
    // One still on its way, or that may be posted, is this walk's to settle first.
    else if (s.walk !== walk) kept.state = { ...s, walk, open: false };
    if (kept.state.open) kept.state = { ...kept.state, ...filled(kept.state, fill) };
    return kept;
  });
  const [, draw] = useState(0);
  useEffect(() => {
    const f = () => draw((n) => n + 1);
    k.heard.add(f);
    f(); // what changed between the first draw and now
    return () => { k.heard.delete(f); };
  }, [k]);
  const s = k.state, held = busy(s) || (s.phase === "unsure" && !s.over);
  return {
    ...s,
    show: (open) => k.set(open ? { open, problem: "", ...filled(k.state, fill) } : { open }),
    type: (part, text) => { if (!held) k.set({ words: { ...k.state.words, [part]: text }, edited: new Set(k.state.edited).add(part), problem: "" }); },
    choose: (health) => { if (!held) k.set({ health, problem: "" }); },
    restart: () => { if (k.state.phase === "idle") k.set({ words: fill(), edited: new Set(), carried: false, problem: "" }); },
    send: () => void send(k, to),
    check: () => void check(k, to),
  };
}
/** The parts nobody changed, as the walk has them now. Nothing moves while a post is on its way or may have gone out. */
const filled = (s: WalkPost, fill: () => Words): Pick<WalkPost, "words"> => {
  if (s.phase !== "idle") return { words: s.words };
  const now = fill(), keep = (part: Part) => (s.edited.has(part) ? s.words[part] : now[part]);
  return { words: { done: keep("done"), next: keep("next"), blockers: keep("blockers") } };
};
