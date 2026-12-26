// "From your team" on the paired phone (docs/design/collaboration-framework.md, "On the phone"), the shell's part: what a teammate
// handed to the person (state/handed.ts), who asks them to look at something now (state/joinMe.ts) and what in the inbox can be answered
// (state/phoneInbox.ts), and what a teammate is done with (state/theyFinished.ts), published in this shell's Remote state (state/remoteSync.ts). The phone's part is apps/remote/src/teamcard.ts and ui/TeamCards.tsx.
//
// A press does what the same press on the computer does, and only for an entry that waits now. What it writes is "I have this"
// or the reply the person wrote on the phone, where the entry came from and with the person's own rights there. While Mini is locked the phone learns only how many wait,
// and no press counts.
import { computed, signal } from "@preact/signals";
import { mentionToken } from "@mini/sdk/conversations";
import { TEAM_MAX, parseTeamWire, type TeamDigest, type TeamEntry, type TeamLast, type TeamPress } from "../../../../apps/remote/src/teamcard";
import { lockedNow } from "./audience";
import { handedToMe, openHanded, openWithDiscussion, putAway } from "./handed";
import { handedBy, handedRef, type Handed } from "./handedLogic";
import { activeTeamScope } from "./itemDiscussions";
import { answerThread } from "./itemThread";
import { acceptAsk, asksToMe, declineAsk } from "./joinMe";
import type { Ask } from "./joinMeLogic";
import { answerInbox, inboxWaiting, saidBefore, saidEntry, type Said } from "./phoneInbox";
import { appById } from "./store";
import { finishedForMe, seen as finishedSeen } from "./theyFinished";
import type { Finished } from "./theyFinishedLogic";

/** The words of the inbox's "I have this" (`haveBody` in inboxAnswerLogic.ts): naming who handed it over is what tells them. */
export const onIt = (h: Handed): string => `${mentionToken(`user:${h.with.by.id}`)} I have this.`;
/** Presses remembered, so a retried or doubled command from the phone acts once. */
const SEEN_MAX = 64;
const seen: string[] = [];
/** What came of the last press, and the workspace it was pressed in: its words name an item there, so they go when the person does. */
const pressed = signal<{ place: string; last: TeamLast } | null>(null);
const placeNow = computed(() => activeTeamScope.value?.key ?? "");
const last = computed(() => (pressed.value?.place === placeNow.value ? pressed.value.last : null));
const say = (place: string, l: TeamLast): void => { pressed.value = { place, last: l }; };

// An entry's id on the wire: made up here, so nothing of the item or the teammate is in it, and one from before a reload fits nothing.
const born = Math.random().toString(36).slice(2, 10);
const IDS_MAX = 200;
const ids = new Map<string, string>();
let made = 0;
const SAID = "said|";
/** What a reply was begun under, when more was said in the same place while it was written. */
const repliesTo = (id: string): Said | undefined => { const what = [...ids].find(([w, was]) => was === id && w.startsWith(SAID))?.[0]; return what ? saidBefore(what.slice(SAID.length)) : undefined; };
function idFor(what: string): string {
  const was = ids.get(what);
  if (was) return was;
  const id = `${born}-${++made}`;
  ids.set(what, id);
  if (ids.size > IDS_MAX) ids.delete(ids.keys().next().value ?? "");
  return id;
}

type Waiting = { entry: TeamEntry } & ({ handed: Handed } | { ask: Ask } | { said: Said } | { done: Finished });
/** An ask is over in a minute, so those stand first. What was handed over is one entry, not a second one from the inbox. What is done asks nothing, so it stands last. */
const waiting = computed<Waiting[]>(() => {
  const scope = activeTeamScope.value, place = scope?.key ?? "", nameOf = (id: string) => appById.value.get(id)?.manifest.name ?? "";
  const asks = [...asksToMe.value.values()].map((ask): Waiting => ({ ask, entry: { id: idFor(`ask|${ask.from}|${ask.id}`), kind: "join", who: ask.name, title: ask.item.title, app: ask.appName, at: 0 } }));
  const handed = handedToMe.value.map((h): Waiting => ({
    handed: h,
    entry: { id: idFor(`handed|${handedRef(place, h)}|${h.with.at}`), kind: "handed", who: handedBy(h), title: h.title, app: nameOf(h.app), at: h.with.at, ...(scope?.capabilities.canWrite ? { reply: true as const } : {}) },
  }));
  const said = inboxWaiting.value.filter((s) => !handedToMe.value.some((h) => s.item === `${h.app}|${h.key}`)).map((s): Waiting => ({ said: s, entry: { id: idFor(SAID + s.view.item.key), ...saidEntry(s) } }));
  const done = finishedForMe.value.map((f): Waiting => ({
    done: f,
    entry: { id: idFor(`done|${place}|${f.entry.id}|${f.at}`), kind: "done", who: `${f.who.name || "A teammate"}${f.via ? ` via ${f.via}` : ""}`, title: f.entry.title, app: nameOf(f.entry.app), at: f.at }
  }));
  return [...asks, ...handed, ...said, ...done];
});

/** What the paired phone gets, or null while there is nothing to say. */
export const phoneTeamDigest = computed<TeamDigest | null>(() => {
  const all = waiting.value;
  if (!all.length && !last.value) return null;
  if (lockedNow.value) return all.length ? { v: 1, items: [], count: all.length, locked: true, last: null } : null;
  return { v: 1, items: all.slice(0, TEAM_MAX).map((w) => w.entry), count: all.length, last: last.value };
});

async function answerHanded(h: Handed, press: TeamPress, cmd: string): Promise<Omit<TeamLast, "cmd">> {
  if (press === "later") { putAway(h); return { ok: true, say: "Put away. It is still on your home page." }; }
  if (press === "open") { openHanded(h); return { ok: true, say: `${h.title} is open on your computer.` }; }
  const scope = activeTeamScope.peek();
  if (!scope?.capabilities.canWrite) return { ok: false, say: "You can read this discussion but not write in it." };
  const why = await answerThread({ appId: h.app, ...(h.view ? { viewId: h.view } : {}), key: h.key, title: h.title, scope }, onIt(h), `phone-${cmd}`);
  if (why) return { ok: false, say: why };
  putAway(h);
  return { ok: true, say: `${h.with.by.name || "Your teammate"} is told that you have this.` };
}
function answerAsk(ask: Ask, press: TeamPress): Omit<TeamLast, "cmd"> {
  if (press === "later") { declineAsk(ask); return { ok: true, say: `${ask.name} knows it is not now.` }; }
  return acceptAsk(ask) ? { ok: true, say: `${ask.item.title} is open on your computer.` } : { ok: false, say: `${ask.item.title} does not open on your computer.` };
}

function answerDone(f: Finished, press: TeamPress): Omit<TeamLast, "cmd"> {
  finishedSeen(f);
  if (press === "later") return { ok: true, say: "Put away." };
  openWithDiscussion(f.entry);
  return { ok: true, say: `${f.entry.title} is open on your computer.` };
}

/** A press from the paired phone (`focus_app core/team`, which the host marked as from one). */
export async function takeTeamFromPhone(params: unknown): Promise<void> {
  const w = parseTeamWire(params);
  if (!w || seen.includes(w.cmd)) return;
  seen.push(w.cmd);
  if (seen.length > SEEN_MAX) seen.shift();
  if (lockedNow.peek()) return;
  // Only what still waits counts, with only the answers the phone was given. More may have come meanwhile, so it need not be among the
  // first any more.
  const it = waiting.peek().find((x) => x.entry.id === w.item);
  const place = placeNow.peek();
  const under = !it && w.press === "answer" ? repliesTo(w.item) : undefined;
  if (under) {
    const said = await answerInbox(under, w);
    if (said) say(place, { cmd: w.cmd, ...said });
    return;
  }
  if (!it) { say(place, { cmd: w.cmd, ok: false, say: "That is no longer waiting." }); return; }
  if ("said" in it) {
    const said = await answerInbox(it.said, w);
    if (said) say(place, { cmd: w.cmd, ...said });
    return;
  }
  if (!["open", "reply", "later"].includes(w.press) || (w.press === "reply" && !it.entry.reply)) return;
  const said = "ask" in it ? answerAsk(it.ask, w.press) : "done" in it ? answerDone(it.done, w.press) : await answerHanded(it.handed, w.press, w.cmd);
  say(place, { cmd: w.cmd, ...said });
}

/** Test hook. */
export function __resetPhoneTeamForTests(): void { pressed.value = null; seen.length = 0; ids.clear(); }
