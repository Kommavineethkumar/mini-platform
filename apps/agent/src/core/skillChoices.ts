// What the person decided about each skill: turned off, or read and allowed. A skill Mini ships works at once. Anyone else's
// (another app's, the team's, or a file that turned up in the skills folder without the person saving it here) reaches the
// Agent only after the person has read it and said yes, and again when its words change: the yes is kept with the text's
// fingerprint from the host (`hash`), never for a name alone.
//
// Pure. The platforms read the record and put `state` on the list (platform/skills.ts); the Skills sheet writes it.
import type { KvStore, SkillInfo, SkillState } from "./types";
import { K, updateKv } from "./store";

export interface SkillChoices {
  v: 1;
  /** Ids of the skills the person turned off. */
  off: string[];
  /** Skill id to the fingerprint of the text the person read and allowed. */
  read: Record<string, string>;
  /**
   * Set the first time the list is read with this record in place: the skills already in the person's own folder then are
   * theirs, and count as read. One that turns up there later without being saved here waits like anyone else's.
   */
  folder?: true;
}

const MAX_OFF = 300;
const MAX_READ = 600;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A stored record, read without trusting its shape. */
export function readChoices(v: unknown): SkillChoices {
  const r = isRecord(v) ? v : {};
  return {
    v: 1,
    off: Array.isArray(r.off) ? [...new Set(r.off.filter((x): x is string => typeof x === "string" && !!x))].slice(-MAX_OFF) : [],
    read: isRecord(r.read) ? Object.fromEntries(Object.entries(r.read).filter((e): e is [string, string] => typeof e[1] === "string" && !!e[1]).slice(-MAX_READ)) : {},
    ...(r.folder === true ? { folder: true as const } : {}),
  };
}

/** A team's skills are remembered where the team works, never in the store that goes with the person everywhere (D19). */
export const isTeamSkillId = (id: string): boolean => id.startsWith("team:");

/** The fingerprint a yes is kept with. An older host sends none: the portal's version stands in, and with neither nothing can be allowed. */
export const skillPrint = (s: Pick<SkillInfo, "hash" | "version">): string | undefined => s.hash ?? (s.version !== undefined ? `v${s.version}` : undefined);

export function skillState(s: Pick<SkillInfo, "id" | "source" | "bundled" | "hash" | "version">, c: SkillChoices): SkillState {
  if (c.off.includes(s.id)) return "off";
  if (s.bundled) return "on";
  const was = Object.hasOwn(c.read, s.id) ? c.read[s.id] : undefined;
  if (was !== undefined && was === skillPrint(s)) return "on";
  if (s.source === "profile" && (!c.folder || s.hash === undefined)) return "on";
  return was === undefined ? "new" : "changed";
}

/**
 * The host's list with what the person decided. Only a skill that is on answers to its name: `shadowed` is worked out again,
 * so one that is off or waiting neither runs nor stands in the way of another by that name.
 */
export function withChoices(list: readonly SkillInfo[], c: SkillChoices): SkillInfo[] {
  const taken = new Set<string>();
  return list.map((s) => {
    const state = skillState(s, c);
    const answers = state === "on" && !taken.has(s.name);
    if (answers) taken.add(s.name);
    return { ...s, state, shadowed: !answers };
  });
}

/** Skills waiting for the person to read them, one for each name that no skill in use has. */
export function waitingSkills(list: readonly SkillInfo[]): SkillInfo[] {
  const inUse = new Set(list.filter((s) => !s.shadowed).map((s) => s.name));
  const seen = new Set<string>();
  return list.filter((s) => (s.state === "new" || s.state === "changed") && !inUse.has(s.name) && !seen.has(s.name) && !!seen.add(s.name));
}

export const offSkills = (list: readonly SkillInfo[]): SkillInfo[] => list.filter((s) => s.state === "off");

/** Why a skill that is there may not be used, for the person. */
export function notInUse(s: Pick<SkillInfo, "name" | "state">): string {
  if (s.state === "off") return `You turned /${s.name} off. Turn it on in Skills to use it.`;
  if (s.state === "changed") return `/${s.name} has changed since you read it. Read it in Skills to use it again.`;
  return `/${s.name} is waiting for you to read it. Open it in Skills to use it.`;
}

// ---------------------------------------------------------------- the record

export interface ChoiceStores {
  store: KvStore;
  /** The store that goes with the person (`storage.person`); absent, everything is kept in `store`. */
  personStore?: KvStore;
}

const storeOf = (s: ChoiceStores, id: string): KvStore => (isTeamSkillId(id) ? s.store : s.personStore ?? s.store);

/** Both records as one. A record that cannot be read allows nothing new: what others wrote waits. */
export async function loadChoices(s: ChoiceStores): Promise<SkillChoices> {
  const read = async (kv: KvStore | undefined) => (kv ? readChoices(await kv.get(K.skillChoices).catch(() => undefined)) : undefined);
  const [here, person] = await Promise.all([read(s.store), read(s.personStore)]);
  return {
    v: 1,
    off: [...new Set([...(here?.off ?? []), ...(person?.off ?? [])])],
    read: { ...here?.read, ...person?.read },
    ...(person?.folder || here?.folder ? { folder: true as const } : {}), // kept here when the person-wide store would not take it,
  };
}

async function change(s: ChoiceStores, id: string, fn: (c: SkillChoices) => SkillChoices): Promise<void> {
  const kv = storeOf(s, id);
  // The person's own press on their own screen: what they turned off goes with them, also when an organisation's workspace is open.
  const write: KvStore = kv === s.personStore ? { ...plain(kv), set: (k, v) => kv.set(k, v, { aboutMe: true }) } : kv;
  const put = (to: KvStore) => updateKv<SkillChoices>(to, K.skillChoices, (cur) => readChoices(fn(readChoices(cur))));
  // Without the person-wide store (not granted, an older host) it is kept here, where `loadChoices` looks too.
  await (kv === s.store ? put(write) : put(write).catch(() => put(s.store)));
}
const plain = (kv: KvStore): KvStore => ({ get: (k) => kv.get(k), set: (k, v, o) => kv.set(k, v, o), ...(kv.delete ? { delete: (k: string) => kv.delete?.(k) ?? Promise.resolve() } : {}) });

/** The person read this skill and wants it used: its words, as they are now. */
export const allowSkill = (s: ChoiceStores, skill: Pick<SkillInfo, "id" | "hash" | "version">): Promise<void> => change(s, skill.id, (c) => {
  const print = skillPrint(skill);
  const { [skill.id]: _was, ...rest } = c.read;
  return { ...c, off: c.off.filter((x) => x !== skill.id), read: print ? { ...rest, [skill.id]: print } : rest };
});

/** Off keeps the yes: turned on again with the same words, it works at once. */
export const setSkillOff = (s: ChoiceStores, id: string, off: boolean): Promise<void> => change(s, id, (c) => ({ ...c, off: off ? [...c.off.filter((x) => x !== id), id] : c.off.filter((x) => x !== id) }));

/** A removed skill leaves nothing behind: one saved later under its name is a new one. */
export const forgetSkill = (s: ChoiceStores, id: string): Promise<void> => change(s, id, (c) => {
  const { [id]: _gone, ...read } = c.read;
  return { ...c, off: c.off.filter((x) => x !== id), read };
});

/** Once: what is in the person's own folder now is theirs (see `SkillChoices.folder`). True when it was written now. */
export async function takeFolderAsRead(s: ChoiceStores, list: readonly SkillInfo[]): Promise<boolean> {
  if ((await loadChoices(s)).folder) return false;
  const mine = list.filter((k) => k.source === "profile" && k.hash);
  await change(s, "profile:", (c) => (c.folder ? c : { ...c, folder: true, read: { ...c.read, ...Object.fromEntries(mine.map((k) => [k.id, k.hash as string])) } }));
  return true;
}
