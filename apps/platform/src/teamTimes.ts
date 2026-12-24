// When the person and a few teammates could meet, and the invitation once the person said yes, for an agent. The times are found by
// Schedule's own rules (apps/schedule/src/crewTimes.ts), as Mini's "Kick off" dialog finds them, from what everybody in the place can
// see: its events, the busy times people share there, the hours they wrote about themselves and who said they are away. The event goes
// into the same Schedule room, with the person as its host.
import type { WorkerCtx } from "@mini/sdk/worker";
import { offsetIn, type Hours } from "@mini/types/aboutPeople";
import { parseCoreDoc, type CoreEntry } from "@mini/types/coreRoom";
import type { Actor } from "@mini/types/discussionIndex";
import { crewClashes, crewTimes, type Goer } from "../../schedule/src/crewTimes";
import { LIMITS, MINUTE, addDays, dayFromKey, dayKey, eventProblem, type ScheduleEvent, type Span, type Stored } from "../../schedule/src/model";
import { coded } from "./core";
import { hoursBy } from "./teamAbout";
import { everybody } from "./teamCover";
import { orgPath, peopleNamed, personNamed, placeOf, portal, TEAM_WORDS, type Place, type Untrusted } from "./team";
import { statusRows, type Says } from "./teamStatus";
import { agentName, mayNot, newId } from "./teamWrite";

const SCHEDULE = "dev.mini.schedule";
/** As many as an approval card can name, and a meeting an agent sets up can sensibly have. */
export const INVITE_MAX = 8;
/** How far ahead a time is looked for or set. */
const AHEAD_MAX = 180;
const MINUTES = { least: 10, most: 480, usual: 30 };
const enc = encodeURIComponent, pad = (n: number): string => String(n).padStart(2, "0");
export const scheduleRoom = (at: Place, room: string): string => orgPath(at, `collab/${at.kind}/${enc(at.id)}/${SCHEDULE}/${room}`);
export const readSchedule = async (ctx: WorkerCtx, at: Place, room: string): Promise<CoreEntry[]> => parseCoreDoc(await portal(ctx, "GET", scheduleRoom(at, room))).entries;
/** What of a room is an event; the rest is somebody's mistake and left out, as Schedule does. */
export const eventsIn = (list: readonly CoreEntry[]): Stored[] => list.flatMap(({ id, value }) => (eventProblem(value) === null ? [{ id, value: value as ScheduleEvent, private: false, readOnly: true }] : []));
/** "2026-12-28T14:00" on the person's own clock, as Schedule's actions write a time. */
export const stamp = (ts: number): string => { const d = new Date(ts); return `${dayKey(ts)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

export function minutesOf(v: unknown): number {
  const n = v === undefined ? MINUTES.usual : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n < MINUTES.least || n > MINUTES.most) throw coded("invalid_input", `minutes must be a whole number from ${MINUTES.least} to ${MINUTES.most}.`);
  return n;
}

/** Everything the place knows of when these people can be met. */
export async function known(ctx: WorkerCtx, at: Place, them: readonly Actor[], now: number) {
  const gaps: string[] = [], not = <T>(words: string, none: T) => (): T => { gaps.push(words); return none; };
  const [events, busy, hours, says] = await Promise.all([
    readSchedule(ctx, at, "schedule"),
    readSchedule(ctx, at, "schedule-busy").catch(not("The busy times people share could not be read just now.", [] as CoreEntry[])),
    hoursBy(ctx, at).catch(not("The usual hours people wrote could not be read just now.", new Map<string, Hours>())),
    statusRows(ctx, at, now).catch(not("What people say of their day could not be read just now.", [])),
  ]);
  const goer = (p: Actor): Goer => { const h = hours.get(p.id); return { id: p.id, name: p.name, ...(h && { hours: h }) }; };
  // Whoever said who looks after their work is away until then. Any other status is only words, for the agent to read.
  const gone = says.filter((s) => s.cover && s.until !== undefined && them.some((p) => p.id === s.who)).map((s): Span & { who: string } => ({ start: 0, end: s.until as number, who: s.who }));
  return { events, busy, me: goer(at.me), them: them.map(goer), says, gone, gaps };
}

export interface TimeFound { start: string; end: string; /** What time it is then for whoever is on another clock. */ there?: { name: string; at: string }[]; /** Whose usual hours it is outside of. */ earlyOrLateFor?: string[] }
export interface TimesFound { zone: string; minutes: number; times: TimeFound[]; people: { name: string; status?: Says; away?: true }[]; goesBy: string; notHere?: string[]; gaps: string[]; untrusted: Untrusted }

/** What another clock shows at a moment, on whose day; null when it shows the same. */
function onClock(h: Hours | undefined, at: number): string | null {
  const off = h ? offsetIn(h.zone, at) : null;
  if (off === null || off === -new Date(at).getTimezoneOffset()) return null;
  return new Date(at + off * MINUTE).toISOString().slice(0, 16);
}

export async function teamTimes(ctx: WorkerCtx, input: { people?: unknown; minutes?: unknown; from?: unknown }): Promise<TimesFound> {
  const minutes = minutesOf(input.minutes), now = Date.now(), from = input.from === undefined ? now : typeof input.from === "string" ? dayFromKey(input.from) : null;
  if (from === null || from > addDays(now, AHEAD_MAX)) throw coded("invalid_input", `from must be a day like 2026-12-28, at most ${AHEAD_MAX} days ahead.`);
  const at = await placeOf(ctx), { people, notHere, unsure } = await peopleNamed(ctx, at, input.people);
  if (!people.length) throw coded(unsure.length ? "invalid_input" : "not_found", unsure[0] ?? (notHere.length ? `Nobody here is called ${notHere.join(" or ")}.` : `Name somebody other than ${at.me.name}.`));
  const k = await known(ctx, at, people, now), found = crewTimes({ ...k, now, from, minutes });
  return {
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone, minutes,
    times: found.times.map(({ start, end, off }) => {
      const there = k.them.flatMap((p) => { const t = onClock(p.hours, start); return t ? [{ name: p.name, at: t }] : []; });
      return { start: stamp(start), end: stamp(end), ...(there.length ? { there } : {}), ...(off.length ? { earlyOrLateFor: off.map((p) => p.name) } : {}) };
    }),
    people: people.map((p) => {
      const s = k.says.find((x) => x.who === p.id);
      return { name: p.name, ...(s ? { status: { text: s.text, ...(s.until === undefined ? {} : { until: s.day ?? new Date(s.until).toISOString() }) } } : {}), ...(k.gone.some((g) => g.who === p.id) ? { away: true as const } : {}) };
    }),
    goesBy: found.goes, ...(notHere.length ? { notHere } : {}), gaps: [...unsure, ...k.gaps], untrusted: TEAM_WORDS,
  };
}

export interface Invited { invited: true; event: string; title: string; start: string; end: string; to: string[]; /** It stood there already. */ already?: true; note?: string }

/** A moment on the person's clock. One that the clock skips, or that is not a real day, is not guessed at. */
export function momentOf(v: unknown, now: number, name = "start"): number {
  const m = typeof v === "string" ? /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)$/.exec(v.trim()) : null, ts = m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime() : Number.NaN;
  if (!m || stamp(ts) !== (v as string).trim()) throw coded("invalid_input", `${name} must be a time on the person's own clock, like 2026-12-28T14:00.`);
  if (ts <= now) throw coded("invalid_input", `${v} is over. It is ${stamp(now)} now.`);
  if (ts > addDays(now, AHEAD_MAX)) throw coded("invalid_input", `${v} is more than ${AHEAD_MAX} days ahead.`);
  return ts;
}

/** Who of these people said they are away when a meeting starts, in words. */
export const awayThen = (gone: readonly (Span & { who: string })[], them: readonly Actor[], start: number): string[] =>
  gone.filter((g) => g.end > start).map((g) => `${them.find((p) => p.id === g.who)?.name} is away until ${stamp(g.end)}`);

/** Put a meeting on the place's Schedule with the person as host. Refused when somebody is busy, unless the person was told and wants it anyway. */
export async function invite(ctx: WorkerCtx, input: { to?: unknown; title?: unknown; start?: unknown; minutes?: unknown; note?: unknown; anyway?: unknown }): Promise<Invited> {
  const now = Date.now(), minutes = minutesOf(input.minutes), start = momentOf(input.start, now), end = start + minutes * MINUTE;
  const title = typeof input.title === "string" ? input.title.replace(/\s+/g, " ").trim() : "", note = typeof input.note === "string" ? input.note.replace(/\r\n?/g, "\n").trim() : "";
  if (!title || title.length > LIMITS.title) throw coded("invalid_input", `title must be 1 to ${LIMITS.title} characters.`);
  if ((input.note !== undefined && typeof input.note !== "string") || note.length > LIMITS.notes - 200) throw coded("invalid_input", `note must be at most ${LIMITS.notes - 200} characters.`);
  if (!Array.isArray(input.to) || !input.to.length || input.to.length > INVITE_MAX) throw coded("invalid_input", `to must be 1 to ${INVITE_MAX} teammates' names or email addresses.`);
  const at = await placeOf(ctx), named = await Promise.all([...new Set(input.to)].map((who) => personNamed(ctx, at, who))), to = [...new Map(named.map((p) => [p.id, p])).values()];
  if (to.some((p) => p.id === at.me.id)) throw coded("invalid_input", `${at.me.name} is the host and need not be named.`);
  const members = await everybody(ctx, at), out = to.filter((p) => !members.some((m) => m.id === p.id));
  if (out.length) throw coded("invalid_input", `${out.map((p) => p.name).join(" and ")} cannot open the Schedule here, so they would not see it. Send a message instead.`);

  const k = await known(ctx, at, to, now), done = { invited: true as const, title, start: stamp(start), end: stamp(end), to: to.map((p) => p.name) };
  // Asked for a second time after an answer that was lost: it stands there already.
  const there = eventsIn(k.events).find(({ value: v }) => v.host.id === at.me.id && v.start === start && v.end === end && v.title === title && to.every((p) => v.attendees.some((a) => a.id === p.id)));
  if (there) return { ...done, event: there.id, already: true };
  const clashes = [...awayThen(k.gone, to, start), ...crewClashes({ ...k, now }, { start, end })];
  if (clashes.length && input.anyway !== true) throw coded("conflict", `${clashes.join(". ")}. Nothing was sent. Offer another time from platform.team.times.v1, or ask the person whether to invite them anyway.`);

  const via = agentName(ctx.actor), notes = [note, via ? `Added by ${via} for ${at.me.name}.` : ""].filter(Boolean).join("\n\n"), id = newId();
  const value: ScheduleEvent = { title, kind: "meeting", start, end, host: { id: at.me.id, name: at.me.name }, attendees: to.map(({ id: who, name }) => ({ id: who, name })), ...(notes ? { notes } : {}) }, wrong = eventProblem(value);
  if (wrong) throw coded("invalid_input", wrong);
  let r: { applied?: unknown[] } | null;
  try { r = await portal<{ applied?: unknown[] }>(ctx, "POST", `${scheduleRoom(at, "schedule")}/ops`, { session: `platform-invite-${now.toString(36)}`, ops: [{ op: "set", id, value, ifSeq: 0 }] }); }
  catch (e) { throw (e as { status?: number }).status === 413 ? coded("conflict", "This Schedule cannot hold more events.") : mayNot(at, e); }
  if (!r?.applied?.length) throw coded("conflict", "Schedule did not take the event. Try once more.");
  return { ...done, event: id, ...(clashes.length ? { note: `${clashes.join(". ")}.` } : {}) };
}
