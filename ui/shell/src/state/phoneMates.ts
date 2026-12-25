// "Your team" on the paired phone (docs/design/collaboration-framework.md, "Who is here"), the shell's part: who is here and what they
// say or show (state/peopleHere.ts, state/teamStatus.ts), who else is there once the phone asked, and a direct message to one of them. One who
// is here can also be asked to look at the shared item in front (state/joinMe.ts), by the same rules as in the list of who is here,
// and what they show they have open can be opened on the computer, or followed (state/peopleHere.ts).
// Published in this shell's Remote state (state/remoteSync.ts). The phone's part is apps/remote/src/mates.ts and ui/Mates.tsx.
//
// A message goes the way one from Portal's Messages does, with the person's own rights. A press counts only for the place the phone was
// shown and for somebody it listed. While Mini is locked the phone gets nothing, and no press counts.
import { computed, signal } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import { MATES_MAX, parseMatesWire, type Mate, type MatesDigest, type MatesLast, type MatesWire } from "../../../../apps/remote/src/mates";
import { api, explain } from "../api/client";
import { lockedNow } from "./audience";
import { activeTeamScope } from "./itemDiscussions";
import { askShowsMore, askToJoin, askedPeople, canAsk, joinClock, joinItem } from "./joinMe";
import { answersSay, askedNote } from "./joinMeLogic";
import { follow, following, goToPerson, peopleHere, stopFollowing } from "./peopleHere";
import { followSays, isAt, placeOf, type Person } from "./peopleHereLogic";
import { awayWithStatus, statusClock, statusOf } from "./teamStatus";
import { statusWords } from "./teamStatusLogic";
import { askable } from "./whoToAskStore";

/** Presses remembered, so a retried or doubled command from the phone acts once. */
const SEEN_MAX = 64;
const seen: string[] = [];

// Ids on the wire are made up here: nothing of the workspace or the person is in them, and one from before a reload fits nothing.
const born = Math.random().toString(36).slice(2, 10);
const ids = new Map<string, string>();
function idFor(what: string): string {
  const id = ids.get(what) ?? `${born}-${ids.size + 1}`;
  ids.set(what, id);
  return id;
}

/** Everybody in the place, once the phone asked. */
const everyone = signal<{ key: string; people: readonly { id: string; name: string }[]; whole: boolean } | null>(null);
/** What came of the last press, for the place it was pressed in. */
const pressed = signal<{ key: string; last: MatesLast } | null>(null);

const atId = (scope: CollabScope, p: Pick<Person, "app" | "item">): string => idFor(`${scope.key}|${p.app?.id}|${p.item?.key}`);

type Listed = Mate & { user: string };
const listed = computed<Listed[]>(() => {
  const scope = activeTeamScope.value, me = scope?.self?.id;
  if (!scope || !me) return [];
  const by = new Map<string, Listed>(), now = statusClock.value;
  const add = (user: string, name: string, line: string, here?: true) => { if (user !== me && !by.has(user)) by.set(user, { id: idFor(`${scope.key}|${user}`), user, name, line, ...(here ? { here } : {}) }); };
  const front = joinItem.value, free = new Set(canAsk.value.map((p) => p.id));
  for (const p of peopleHere.value) { const s = statusOf(p.id); add(p.id, p.name, s ? statusWords(s, now) : placeOf(p), true); const m = by.get(p.id); if (m && p.app && p.item && !(front && isAt(p, front))) by.set(p.id, { ...m, at: { id: atId(scope, p), title: p.item.title } }); }
  for (const [user, m] of by) if (free.has(user)) by.set(user, { ...m, ask: true });
  for (const a of awayWithStatus.value) add(a.id, a.name, statusWords(a.status, now));
  if (everyone.value?.key === scope.key) for (const p of everyone.value.people) add(p.id, p.name, "");
  return [...by.values()];
});

/** The shared item in front, while somebody can be asked to it. */
const inFront = computed(() => {
  const scope = activeTeamScope.value, item = joinItem.value;
  return scope && item && canAsk.value.length ? { id: idFor(`${scope.key}|${item.appId}|${item.key}`), title: item.title, ...(askShowsMore.value ? { shows: true as const } : {}) } : null;
});
/** What those asked have said, for as long as the list of who is here says it. */
const heard = computed(() => answersSay(peopleHere.value.flatMap((p) => { const was = askedPeople.value.get(p.id); return was?.say && askedNote(p, was, joinClock.value) ? [was] : []; })));

/** What the paired phone gets, or null where there is no team. */
export const phoneMatesDigest = computed<MatesDigest | null>(() => {
  const scope = activeTeamScope.value;
  if (!scope?.self || lockedNow.value) return null;
  const all = listed.value, led = following.value && all.slice(0, MATES_MAX).find((p) => p.user === following.value?.id), got = everyone.value?.key === scope.key ? everyone.value : null;
  return {
    v: 1, place: idFor(scope.key), where: scope.label[scope.kind === "project" ? "project" : "workspace"] ?? "",
    people: all.slice(0, MATES_MAX).map(({ user: _, ...mate }) => mate),
    read: !got ? "some" : got.whole && all.length <= MATES_MAX ? "all" : "part",
    last: pressed.value?.key === scope.key ? pressed.value.last : null,
    ...(inFront.value ? { item: inFront.value } : {}), ...(heard.value ? { heard: heard.value } : {}), ...(led ? { follows: led.id } : {}),
  };
});

/** The message that last failed: the same words to the same person go again as the same message, so it never arrives twice. */
let failed: { to: string; text: string; clientId: string } | null = null;

async function write(scope: CollabScope, to: Listed, text: string, cmd: string): Promise<Omit<MatesLast, "cmd">> {
  const path = `orgs/${encodeURIComponent(scope.orgId ?? "")}/conversations`, account = scope.account ?? "";
  const clientId = failed?.to === to.user && failed.text === text ? failed.clientId : `phone-${cmd}`;
  try {
    const dm = await api.portal<{ conversation: { id: string } }>(account, "POST", path, { kind: "dm", members: [`user:${to.user}`] });
    await api.portal(account, "POST", `${path}/${encodeURIComponent(dm.conversation.id)}/messages`, { body: text, clientId });
    failed = null;
    return { ok: true, say: `Sent to ${to.name}.` };
  } catch (e) {
    failed = { to: to.user, text, clientId };
    return { ok: false, say: `Not sent. ${explain(e)}` };
  }
}

/** Ask one who is here to the item in front, if it is still the one the phone named. */
async function askTo(to: Listed, itemId: string): Promise<Omit<MatesLast, "cmd">> {
  const item = inFront.peek();
  if (!item || item.id !== itemId) return { ok: false, say: "Not asked. Something else is open on your computer now." };
  const sent = await new Promise<boolean | null>((done) => { if (!askToJoin([to.user], done).length) done(null); });
  if (sent === null) return { ok: false, say: `Not asked. ${to.name} has just been asked, or has left.` };
  return sent ? { ok: true, say: `Asked ${to.name} to look at ${item.title}.` } : { ok: false, say: "Not asked. Mini could not reach your team just now." };
}

/** Open on the computer what one of them has open, if it is still what the phone named. */
function goTo(scope: CollabScope, to: Listed, itemId: string): Omit<MatesLast, "cmd"> {
  const p = peopleHere.peek().find((x) => x.id === to.user), title = p?.item?.title;
  if (!p || !title || atId(scope, p) !== itemId) return { ok: false, say: `Not opened. ${to.name} has something else open now.` };
  return goToPerson(p) ? { ok: true, say: `${title} is open on your computer.` } : { ok: false, say: `${title} could not be opened on your computer.` };
}

/** Have the computer go where one of them goes, as "Follow" in the list of who is here does. */
function followThem(to: Listed): Omit<MatesLast, "cmd"> {
  const p = peopleHere.peek().find((x) => x.id === to.user);
  if (!p) return { ok: false, say: `Not followed. ${to.name} is not here now.` };
  follow(p);
  return { ok: true, say: followSays(p) };
}
function stop(): Omit<MatesLast, "cmd"> {
  const was = following.peek();
  stopFollowing();
  return { ok: true, say: was ? `Your computer no longer follows ${was.name}.` : "Your computer follows nobody now." };
}

async function act(scope: CollabScope, w: MatesWire): Promise<Omit<MatesLast, "cmd">> {
  if (w.place !== idFor(scope.key)) return { ok: false, say: "Another workspace is open on your computer now. Check who it goes to, and try again." };
  if (w.press === "look") {
    const { people, whole } = await askable(scope);
    everyone.value = { key: scope.key, whole, people: people.map((p) => ({ id: p.userId, name: p.name })) };
    return { ok: true, say: "" };
  }
  if (w.press === "stop") return stop();
  const to = listed.peek().find((p) => p.id === w.to);
  if (!to) return { ok: false, say: `${w.press === "ask" ? "Not asked" : w.press === "go" ? "Not opened" : w.press === "follow" ? "Not followed" : "Not sent"}. They are no longer in this list.` };
  if (w.press === "go") return goTo(scope, to, w.item);
  if (w.press === "follow") return followThem(to);
  return w.press === "write" ? write(scope, to, w.text, w.cmd) : askTo(to, w.item);
}

/** A press from the paired phone (`focus_app core/mates`, which the host marked as from one). */
export async function takeMatesFromPhone(params: unknown): Promise<void> {
  const w = parseMatesWire(params);
  if (!w || seen.includes(w.cmd)) return;
  seen.push(w.cmd);
  if (seen.length > SEEN_MAX) seen.shift();
  const scope = activeTeamScope.peek();
  if (!scope?.self || lockedNow.peek()) return;
  pressed.value = { key: scope.key, last: { cmd: w.cmd, ...(await act(scope, w)) } };
}

/** Test hook. */
export function __resetPhoneMatesForTests(): void { everyone.value = null; pressed.value = null; failed = null; seen.length = 0; ids.clear(); }
