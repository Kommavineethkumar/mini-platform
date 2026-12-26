// Apps that someone in the team asks for (docs/design/builder-team-apps.md, "Asking for an app"): one says what they need, others say
// that they want it too, and whoever makes it says so. When the maker shows the app to the team, the ask leads to it. An ask may also
// be about an app that the team already uses: then it suggests a change, for whoever keeps that app in their Builder.
//
// In the same room as the apps shown (teamApps.ts), under the same rule: every id ends with the account that wrote the entry, and one
// that Portal says someone else wrote is left out.
import type { CollabEntry } from "@mini/types";
import type { TeamApp } from "./teamApps";
import { TEAM_KEY } from "./teamBase";
import { isRecord, line, newId, ownerOf, words } from "./teamText";

/** The most that an ask may say, in characters. */
export const MAX_ASK = 400;

/** An app as people have it in Mini: its id there, and its name. */
export interface AboutApp { app: string; name: string }

export interface TeamAsk {
  id: string;
  text: string;
  /** It asks for a change to this app, not for a new one. */
  about?: AboutApp;
  /** Whoever keeps that app says that the change is in it, by name. */
  doneBy?: string;
  by: string;
  face?: string;
  mine: boolean;
  at: number;
  /** Who else wants it, by name, the person themselves first. */
  wants: string[];
  /** The person said that they want it too. */
  wanted: boolean;
  /** Who is making it, first come first, with the app once they show it to the team. */
  makers: { by: string; mine: boolean; app?: TeamApp }[];
  waiting?: true;
}
export interface TeamAsks {
  /** What is asked for: first what was made for the person, then what no app is shown for yet, and there what most people want. */
  asks(): TeamAsk[];
  ask(text: string, about?: AboutApp): Promise<void>;
  /** Take one's own ask back, with what the others said to it. Answers with the way to put the ask itself back. */
  unask(id: string): Promise<(() => Promise<void>) | undefined>;
  want(id: string, yes: boolean): Promise<void>;
  /** The teammates who wait for the app that the person makes in this project, by name. */
  waitingFor(projectId: string): string[];
  /** The person makes it, in this project of theirs; null: not any more. */
  making(id: string, projectId: string | null): Promise<void>;
  /** The change that an ask is about is in the app, which the person keeps in this project of theirs. */
  changed(id: string, projectId: string): Promise<void>;
}

export interface AskValue { v: 1; text: string; by: string; about?: AboutApp }
export interface WantValue { v: 1; ask: string; by: string }
/** `as` is the key that the app has, or will have, among the apps shown; `done` with an ask for a change. */
export interface MakeValue { v: 1; ask: string; by: string; as: string; done?: true }
type Value = AskValue | WantValue | MakeValue;

const ASK_ID = /^ask~[a-z0-9]{1,40}~[^~]{1,80}$/;
const APP = /^[a-z0-9][a-z0-9.-]{2,99}$/;
function readAbout(raw: unknown): AboutApp | undefined {
  const name = isRecord(raw) ? line(raw.name, 60) : "";
  return isRecord(raw) && typeof raw.app === "string" && APP.test(raw.app) && name ? { app: raw.app, name } : undefined;
}
function readAsk(raw: unknown): AskValue | undefined {
  const text = isRecord(raw) && raw.v === 1 ? words(raw.text, MAX_ASK) : "", about = isRecord(raw) ? readAbout(raw.about) : undefined;
  return text ? { v: 1, text, by: line((raw as { by?: unknown }).by, 60), ...(about ? { about } : {}) } : undefined;
}
const readWant = (raw: unknown): WantValue | undefined =>
  isRecord(raw) && raw.v === 1 && typeof raw.ask === "string" && ASK_ID.test(raw.ask) ? { v: 1, ask: raw.ask, by: line(raw.by, 60) } : undefined;
function readMake(raw: unknown): MakeValue | undefined {
  const want = readWant(raw), as = (raw as { as?: unknown } | null)?.as;
  return want && typeof as === "string" && TEAM_KEY.test(as) ? { ...want, as, ...((raw as { done?: unknown }).done === true ? { done: true as const } : {}) } : undefined;
}
/** An entry about an ask, checked; undefined when it is not one. */
export const readAskEntry = (id: string, raw: unknown): Value | undefined =>
  id.startsWith("ask~") ? readAsk(raw) : id.startsWith("want~") ? readWant(raw) : id.startsWith("make~") ? readMake(raw) : undefined;

type Op = { op: "del"; id: string };
interface Room { entries(): CollabEntry<unknown>[]; get(id: string): CollabEntry<unknown> | undefined; update(id: string, value: Value): Promise<unknown>; remove(id: string): Promise<unknown>; batch(ops: Op[]): Promise<unknown> }
interface Here { room: Room; me: string; called: string; keyOf(projectId: string): string; list(): TeamApp[]; run(work: () => Promise<unknown>): Promise<void> }

export function teamAsks({ room, me, called, keyOf, list, run }: Here): TeamAsks {
  const wantId = (ask: string) => `want~${ask}~${me}`, makeId = (ask: string) => `make~${ask}~${me}`;
  /** One each: an entry about an ask is under the ask's id and its writer's, or it is not believed. */
  const about = <T extends WantValue>(kind: "want" | "make", ask: string, read: (raw: unknown) => T | undefined) =>
    room.entries().flatMap((e) => { const v = e.id === `${kind}~${ask}~${e.by}` ? read(e.value) : undefined; return v?.ask === ask ? [{ v, e }] : []; }).sort((a, b) => a.e.at - b.e.at || a.e.id.localeCompare(b.e.id));
  const name = (e: CollabEntry<unknown>, by: string) => (e.by === me ? "You" : by || "A teammate");
  const remove = async (id: string) => { if (room.get(id)) await run(() => room.remove(id)); };
  const makersOf = (ask: string) => about("make", ask, readMake).filter((m) => ownerOf(m.v.as) === m.e.by);
  const asked = (): { e: CollabEntry<unknown>; a: AskValue }[] => room.entries().flatMap((e) => { const a = ASK_ID.test(e.id) && ownerOf(e.id) === e.by ? readAsk(e.value) : undefined; return a ? [{ e, a }] : []; });
  return {
    asks() {
      const apps = new Map(list().map((a) => [a.key, a]));
      return asked().map(({ e, a }): TeamAsk => {
        const wants = about("want", e.id, readWant).filter((w) => w.e.by !== e.by), mine = wants.filter((w) => w.e.by === me);
        const did = a.about && makersOf(e.id).find((m) => m.v.done);
        return {
          id: e.id, text: a.text, ...(a.about ? { about: a.about } : {}), ...(did ? { doneBy: name(did.e, did.v.by) } : {}), by: name(e, a.by), ...(e.by === me && a.by ? { face: a.by } : {}), mine: e.by === me, at: e.at, wanted: mine.length > 0, wants: [...mine, ...wants.filter((w) => w.e.by !== me)].map((w) => name(w.e, w.v.by)),
          makers: makersOf(e.id).map((m) => { const app = apps.get(m.v.as); return { by: name(m.e, m.v.by), mine: m.e.by === me, ...(app ? { app } : {}) }; }), ...(e.pending ? { waiting: true as const } : {}),
        };
      }).sort((a, b) => place(a) - place(b) || b.wants.length - a.wants.length || b.at - a.at || a.id.localeCompare(b.id));
    },
    waitingFor(projectId) {
      const as = keyOf(projectId);
      const all = asked().filter(({ e, a }) => !a.about && makersOf(e.id).some((m) => m.v.as === as)).flatMap(({ e, a }) => [{ e, by: a.by }, ...about("want", e.id, readWant).map((w) => ({ e: w.e, by: w.v.by }))]);
      return [...new Map(all.filter((x) => x.e.by !== me).map((x) => [x.e.by, name(x.e, x.by)])).values()];
    },
    async ask(text, about) { const to = readAbout(about), value: AskValue = { v: 1, text: words(text, MAX_ASK), by: called, ...(to ? { about: to } : {}) }; if (value.text) await run(() => room.update(`ask~${newId()}~${me}`, value)); },
    async unask(id) {
      const was = ASK_ID.test(id) && ownerOf(id) === me ? readAsk(room.get(id)?.value) : undefined;
      if (!was) return undefined;
      const said = room.entries().filter((e) => /^(?:want|make)~/.test(e.id) && (e.value as { ask?: unknown } | null)?.ask === id);
      await run(() => room.batch([...said, { id }].map((e) => ({ op: "del", id: e.id }))));
      return () => run(() => room.update(id, was));
    },
    async want(id, yes) {
      if (!yes) return remove(wantId(id));
      if (ASK_ID.test(id) && ownerOf(id) !== me && room.get(id) && !room.get(wantId(id))) await run(() => room.update(wantId(id), { v: 1, ask: id, by: called }));
    },
    async making(id, projectId) {
      if (projectId === null) return remove(makeId(id));
      if (room.get(id)) await run(() => room.update(makeId(id), { v: 1, ask: id, by: called, as: keyOf(projectId) }));
    },
    async changed(id, projectId) {
      if (readAsk(room.get(id)?.value)?.about) await run(() => room.update(makeId(id), { v: 1, ask: id, by: called, as: keyOf(projectId), done: true }));
    },
  };
}

const place = (a: TeamAsk): number => (made(a) ? (a.mine ? 0 : 2) : 1);
/** Someone shows an app that was made for it, or the change is in the app. */
export const made = (a: Pick<TeamAsk, "makers" | "about" | "doneBy">): boolean => (a.about ? Boolean(a.doneBy) : a.makers.some((m) => m.app));
/** The changes that teammates suggest to one app, and that nobody has said are in it. */
export const changesFor = (asks: readonly TeamAsk[], app: string): TeamAsk[] => asks.filter((a) => a.about?.app === app && !a.doneBy && !a.mine);

export const names = (all: readonly string[]): string => (all.length < 3 ? all.join(" and ") : `${all.slice(0, 2).join(", ")} and ${all.length - 2} more`);
/** What the list says under an ask, in words: who asked and when, who wants it too, and who is making it. */
export function askLine(a: Pick<TeamAsk, "wants">): string {
  const only = a.wants.length === 1 && a.wants[0] !== "You";
  return a.wants.length ? `${names(a.wants)} ${only ? "wants" : "want"} it too` : "";
}
export function makingLine(a: Pick<TeamAsk, "makers" | "about" | "doneBy">): string {
  if (a.about) return a.doneBy ? `${a.doneBy === "You" ? "You say" : `${a.doneBy} says`} that it is in the newest version` : "";
  const busy = a.makers.filter((m) => !m.app).map((m) => m.by);
  return busy.length ? `${names(busy)} ${busy.length === 1 && busy[0] !== "You" ? "is" : "are"} making it` : "";
}
