// The recipes a team shares: a room of Recipes' own in the workspace or project it is open in, with one entry for each person's
// recipe and at most one more that says who last ran it. A recipe goes there only when someone presses Share, as the same file
// "Share a recipe as a file" writes (recipeFile.ts): no ids, routines, runs or typed inputs, and no secrets. What comes back was
// written by others: it is read like any file, never run, and becomes a recipe of the person's own only once they add a copy.
//
// Whose an entry is goes by the portal's word (`entry.by`), never by what the entry says of itself.
import type { CollabRoomOptions, Kv, MiniCollab } from "@mini/sdk";
import { definitionDigest } from "@mini/sdk/runs";
import type { CollabEntry } from "@mini/types";
import { type Recipe, type RecipeInput, KEY, MODE_INFO } from "./core";
import { type OpenedRecipe, makeRecipeFile, readRecipeFile, seen, stepRows } from "./recipeFile";
import { changeWords, diffValues } from "./runDiff";

export const TEAM_ROOM = "recipe-library";
/** The most that one entry of a room may hold. */
const ENTRY_MOST = 64 * 1024;

interface SharedValue { v: 1; kind: "recipe"; by: string; file: unknown }
/** Who last ran a shared recipe: a name and a time. Which recipe is in the entry's id; nothing of the run is kept. */
interface RanValue { v: 1; kind: "ran"; by: string; at: number }
type Value = SharedValue | RanValue;

export interface TeamRecipe {
  /** The recipe's id and its author, so that two people can each share a recipe of the same id. */
  key: string;
  opened: OpenedRecipe;
  /** Changes when what is shared changes, and only then. */
  digest: string;
  /** Who shared it, as they were called then. */
  by: string;
  mine: boolean;
  at: number;
  /** Not at the portal yet: on its way, or kept on this device until there is a connection. */
  waiting?: true;
  ran?: { by: string; mine: boolean; at: number };
}

export interface TeamRecipes {
  canWrite(): boolean;
  status(): string;
  list(): TeamRecipe[];
  share(recipe: Recipe, o: { defaults: boolean }): Promise<void>;
  /** Take a recipe of one's own back, and with it who last ran it. */
  stop(key: string): Promise<void>;
  /** Say that this person ran a shared recipe just now. */
  ran(key: string): Promise<void>;
  /** Take back that this person was the last to run it. */
  forget(key: string): Promise<void>;
  onChange(f: () => void): () => void;
  close(): void;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const personName = (v: unknown): string => (typeof v === "string" ? [...seen(v).replace(/\s+/g, " ").trim()].slice(0, 60).join("") : "");
export const teamKey = (recipeId: string, person: string): string => `${recipeId}~${person}`;
const sharedId = (key: string): string => `recipe~${key}`;
const ranId = (key: string): string => `ran~${key}`;

/** The same text for the same content, whatever order its fields come back in. */
const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted) : isRecord(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
const digestOf = (file: unknown): string => definitionDigest(JSON.stringify(sorted(isRecord(file) ? file.recipe : null)));
const fileOf = (recipe: Recipe, defaults: boolean): unknown => JSON.parse(makeRecipeFile(recipe, { defaults }).text);

/** Which content a recipe of the person's own has now, to tell later whether they changed it. */
export const recipeDigest = (recipe: Recipe): string => digestOf(fileOf(recipe, true));
/** Is what is shared still what the recipe holds, with or without the values filled in? */
export const sameAsShared = (recipe: Recipe, shared: TeamRecipe): boolean => [true, false].some((d) => digestOf(fileOf(recipe, d)) === shared.digest);

type Read = { opened: OpenedRecipe; digest: string; by: string } | { ran: number; by: string } | null;
/** An entry checked and cleaned, or null for what is not one. Reading a recipe is not free, so each value is read once. */
const known = new WeakMap<object, Read>();
function read(value: unknown): Read {
  if (!isRecord(value) || value.v !== 1) return null;
  const before = known.get(value);
  if (before !== undefined) return before;
  let out: Read = null;
  const by = personName(value.by) || "A teammate";
  if (value.kind === "ran" && typeof value.at === "number" && Number.isFinite(value.at) && value.at > 0) out = { ran: value.at, by };
  if (value.kind === "recipe") {
    try { out = { opened: readRecipeFile(JSON.stringify(value.file)), digest: digestOf(value.file), by }; } catch { /* not a recipe that can be looked over */ }
  }
  known.set(value, out);
  return out;
}

/** What a room holds, as the shared recipes it stands for: newest first. */
export function teamList(entries: readonly CollabEntry<unknown>[], me: string, now = Date.now()): TeamRecipe[] {
  const ran = new Map<string, TeamRecipe["ran"]>();
  const out: TeamRecipe[] = [];
  for (const e of entries) {
    const r = read(e.value);
    if (!r) continue;
    if ("ran" in r) { if (e.id.startsWith("ran~")) ran.set(e.id.slice(4), { by: r.by, mine: e.by === me, at: Math.min(r.ran, now) }); continue; }
    // A recipe under someone else's name is not theirs, whoever wrote it.
    const key = e.id.slice(7);
    if (e.id !== sharedId(key) || !/^[a-z0-9-]+~/.test(key) || key.slice(key.indexOf("~") + 1) !== e.by) continue;
    out.push({ key, opened: r.opened, digest: r.digest, by: r.by, mine: e.by === me, at: e.pending ? now : e.at, ...(e.pending ? { waiting: true as const } : {}) });
  }
  for (const t of out) { const last = ran.get(t.key); if (last) t.ran = last; }
  return out.sort((a, b) => b.at - a.at || a.opened.recipe.title.localeCompare(b.opened.recipe.title));
}

/** The recipes shared where this Recipes is open. Only for a team: in a person's own workspace there is no room to open. */
export async function openTeamRecipes(collab: Pick<MiniCollab, "scope" | "room">): Promise<TeamRecipes | null> {
  const scope = collab.scope(), me = scope.self?.id;
  if (scope.kind === "personal" || !me) return null;
  const options: CollabRoomOptions<Value> = { scope: "team", presenceMs: 0, maxEntryBytes: ENTRY_MOST, validate: (_id, v) => (read(v) ? null : "not a shared recipe") };
  const room = await collab.room<Value, never>(TEAM_ROOM, options);
  const by = personName(scope.self?.name) || "A teammate";
  const tried = async (go: () => Promise<unknown>) => { try { await go(); } catch (e) { throw said(e); } };
  return {
    canWrite: () => room.capabilities.canWrite && room.status !== "closed" && room.status !== "access-removed",
    status: () => room.status,
    list: () => teamList(room.entries(), me),
    async share(recipe, o) {
      const value: SharedValue = { v: 1, kind: "recipe", by, file: fileOf(recipe, o.defaults) };
      if (!read(value)) throw new Error("This recipe holds more than a teammate could look over. Make its steps shorter, then share it.");
      if (new TextEncoder().encode(JSON.stringify(value)).length > ENTRY_MOST) throw new Error("This recipe is too big to share. Make its steps or its prompt shorter.");
      await tried(() => room.update(sharedId(teamKey(recipe.id, me)), value));
    },
    stop: (key) => tried(() => room.batch([sharedId(key), ranId(key)].filter((id) => room.get(id)).map((id) => ({ op: "del" as const, id })))),
    // An entry someone wrote since is never written over: the portal refuses it, so a run kept offline cannot hide a later one.
    ran: (key) => tried(async () => { if (room.get(sharedId(key))) await room.update(ranId(key), { v: 1, kind: "ran", by, at: Date.now() }); }),
    forget: (key) => tried(async () => { if (room.get(ranId(key))?.by === me) await room.remove(ranId(key)); }),
    onChange(f) { const off = (["change", "access", "status", "replaced"] as const).map((t) => room.subscribe(t, () => f())); return () => { for (const o of off) o(); }; },
    close: () => room.close(),
  };
}

/** Why the team's recipes could not be changed, for the screen. */
const said = (e: unknown): Error => {
  const code = (e as { collabCode?: unknown } | null)?.collabCode;
  if (code === "collab_forbidden") return new Error("You can look at what this team shares, but not change it. Ask someone who manages it.");
  if (code === "collab_too_large") return new Error("There is no room for this recipe. Stop sharing one, or make this one shorter.");
  if (code === "collab_conflict") return new Error("This was changed somewhere else a moment ago. Look at it again, then share it once more.");
  return new Error("What the team shares could not be changed. Check your connection and try again.");
};

// ---------------------------------------------------------------- what this person has of it

/** Kept on this device for a recipe of the person's own that is shared, or that came from a shared one. */
export interface TeamLink {
  key: string;
  /** Which team it is with. */
  scope: string;
  /** The person said that the team may see when they run it. */
  tell: boolean;
  /** When the person's recipe was made: another one, made later under the same id, is not what the link was for. */
  made?: number;
  /** For a copy: the shared content that was added, and what the copy held then. */
  digest?: string;
  copy?: string;
}
export type TeamLinks = Readonly<Record<string, TeamLink>>;

const linkOf = (v: unknown): TeamLink | null =>
  isRecord(v) && typeof v.key === "string" && typeof v.scope === "string"
    ? { key: v.key, scope: v.scope, tell: v.tell === true, ...(typeof v.made === "number" ? { made: v.made } : {}), ...(typeof v.digest === "string" ? { digest: v.digest } : {}), ...(typeof v.copy === "string" ? { copy: v.copy } : {}) } : null;

/** The links kept for this team, by the id of the person's recipe. */
export async function readLinks(kv: Pick<Kv, "get" | "list">, scope: string, recipes: readonly Recipe[], workspace?: string): Promise<TeamLinks> {
  const kept = new Set(await kv.list(KEY.team, workspace));
  const rows = await Promise.all(recipes.filter((r) => kept.has(KEY.team + r.id)).map(async (r) => [r, linkOf(await kv.get(KEY.team + r.id, workspace))] as const));
  return Object.fromEntries(rows.flatMap(([r, l]) => (l && l.scope === scope && l.made === r.createdAt ? [[r.id, l]] : [])));
}

/** What a shared recipe is to this person: theirs, added already (perhaps with a newer version out), or not added. */
export type Standing =
  | { is: "yours"; recipe: Recipe; changed: boolean }
  | { is: "added"; recipe: Recipe; newer: boolean; edited: boolean }
  | { is: "other" };

export function standing(item: TeamRecipe, recipes: readonly Recipe[], links: TeamLinks): Standing {
  const own = item.mine ? recipes.find((r) => !r.builtin && item.key.startsWith(`${r.id}~`)) : undefined;
  if (own) return { is: "yours", recipe: own, changed: !sameAsShared(own, item) };
  const copies = recipes.filter((r) => links[r.id]?.key === item.key && links[r.id]?.digest);
  const copy = copies.find((r) => links[r.id]?.digest === item.digest) ?? copies[0];
  if (!copy) return { is: "other" };
  return { is: "added", recipe: copy, newer: links[copy.id]?.digest !== item.digest, edited: links[copy.id]?.copy !== recipeDigest(copy) };
}

// ---------------------------------------------------------------- what a newer version changes

const inputHolds = (i: RecipeInput): string => [i.type, i.required ? "needed" : "optional", i.default ?? "", (i.options ?? []).join(", "), i.placeholder ?? ""].filter(Boolean).join(", ");

/** A recipe as named lines, so that two of them can be told apart line by line. */
function lines(r: Recipe): Map<string, string> {
  const out = new Map<string, string>();
  const put = (name: string, value: string) => { let n = name; for (let i = 2; out.has(n); i++) n = `${name} (${i})`; out.set(n, value); return n; };
  put("Name", r.title);
  put("Description", r.description);
  for (const i of r.inputs) put(`What it asks you for, ${i.label}`, inputHolds(i));
  for (const s of r.steps) {
    const step = put(`Step “${s.label ?? s.action}”`, [s.action, s.ask ? "asks first" : "", s.onFail === "retry" ? "tries again" : s.onFail ? "carries on" : ""].filter(Boolean).join(", "));
    for (const row of stepRows(s.input)) if (row.value) put(`${step}, ${row.label}`, row.value);
  }
  put("What the agent is asked", r.prompt);
  put("What the agent may use", r.prompt.trim() ? r.actions.join(", ") : "");
  put("Mode", MODE_INFO[r.mode].label);
  return out;
}

/** Lines that hold names only Mini uses: that they changed is said, not how. */
const unsaid = (name: string): boolean => name === "What the agent may use" || /^Step “.*”( \(\d+\))?$/.test(name);

/** What taking the shared version would change in the person's copy, each a line. */
export function changesIn(copy: Recipe, shared: Recipe): string[] {
  const before = lines(JSON.parse(makeRecipeFile(copy, { defaults: true }).text).recipe as Recipe), after = lines(shared);
  // A step that is new or gone is one line, whatever it holds.
  const alone = (m: Map<string, string>, other: Map<string, string>) => [...m.keys()].filter((n) => n.startsWith("Step ") && unsaid(n) && !other.has(n));
  const whole = [...alone(after, before), ...alone(before, after)];
  const out: string[] = [];
  for (const n of new Set([...after.keys(), ...before.keys()])) {
    const b = before.get(n) ?? "", a = after.get(n) ?? "";
    if (b === a || whole.some((w) => n.startsWith(`${w}, `))) continue;
    if (!b || !a) out.push(`${n} is ${b ? "gone" : "new"}`);
    else if (unsaid(n)) out.push(`${n} is different`);
    else for (const c of diffValues(b, a)) out.push(changeWords({ ...c, where: n }));
  }
  return out.length ? out : ["Something small, such as the order of its steps"];
}
