// `builder.starters.find.v1` and `builder.starter.use.v1`: what Mini's Agent can do with the finished apps of Builder's gallery, the
// person's own starters (core/starters.ts) and the ready-made ones (./index.ts). It finds one, and makes an app from it as `Use this app`
// does: version 1 of a new app of the person's own, kept in Builder. No model takes part, and nothing is installed, shared or published
// (DECISIONS D31). Runs headless in the worker. Pure apart from the storage it is given.
import { commit, withApp } from "../app/history";
import { isHex, readStyle } from "../app/look";
import { DEFAULT_BLUEPRINT } from "../blueprints";
import { invalid, MAX_NAME } from "../draftCreate";
import { renameInPage } from "../naming";
import { addDraft, type KvLike, newProject } from "../persist";
import { starterOffers, withChoices } from "../starterChoices";
import { openStarters, ownEntry, ownId, type StarterKept, type StarterRow } from "../starters";
import { teamEntry, teamId, type TeamStarterBook, type TeamStarterRow } from "../teamStarters";
import { uniqueId } from "../visual";
import { projectRows, PROJECTS_KEY } from "../../widgets";
import { findIn, makeReady, READY, READY_SAY, READY_SAY_EMPTY, type ReadyApp, readyAsk, readyById, readyName } from "./index";

export const STARTERS_FIND = "builder.starters.find.v1";
export const STARTER_USE = "builder.starter.use.v1";
export const MAX_FOUND = 20;
export const MAX_FIND = 100;

export interface StarterFound {
  /** What `builder.starter.use.v1` takes. */
  starterId: string;
  name: string;
  /** "Yours" for a personal starter, "Shared" for an organisation starter, else the ready-made group. */
  group: string;
  about: string;
  has: string[];
}
export interface StartersFindOutput {
  starters: StarterFound[];
  more: number;
  /** Said when personal or organisation starters could not be read, so nobody takes them for gone. */
  note?: string;
}
export interface StarterUseInput { starter: string; name?: string; colour?: string; empty?: boolean }
export interface StarterUseOutput { draftId: string; name: string; next: string }

type Entry = Omit<ReadyApp, "group"> & { group: string };
const oneLine = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
/** What an app is for: the person's or team's words for kept starters, the first sentence for ready-made ones. */
const aboutOf = (e: Entry) => (ownId(e.id) === null && teamId(e.id) === null ? (/^.*?\.(?=\s|$)/.exec(e.text)?.[0] ?? e.text) : e.text);

/** The person's own starters, or null when their list cannot be read. */
export const ownStarters = (kv: KvLike): Promise<StarterRow[] | null> => openStarters(kv).rows().catch(() => null);

/** The organisation's shared starters, or null when the feed cannot be read. */
export async function teamStartersOf(team?: TeamStarterBook | null): Promise<TeamStarterRow[] | null> {
  if (!team || !team.available()) return [];
  const res = await team.feed().catch(() => null);
  return res ? res.starters : null;
}

/** The finished apps that fit what is looked for: personal starters first, then organisation starters, then ready-made ones. */
export async function findStarters(kv: KvLike, input: { find?: unknown } | null | undefined, team?: TeamStarterBook | null): Promise<StartersFindOutput> {
  const find = oneLine(input?.find, MAX_FIND);
  const [rows, shared] = await Promise.all([ownStarters(kv), teamStartersOf(team)]);
  const all: Entry[] = [
    ...findIn((rows ?? []).map(ownEntry), find),
    ...findIn((shared ?? []).map(teamEntry), find),
    ...findIn(READY, find),
  ];
  const note = !rows
    ? "The person's own starters could not be read just now, so only available ones are here."
    : shared === null
      ? "The organisation's shared starters could not be read just now."
      : undefined;
  return {
    starters: all.slice(0, MAX_FOUND).map((e) => ({ starterId: e.id, name: e.name, group: e.group, about: aboutOf(e), has: [...e.has] })),
    more: Math.max(0, all.length - MAX_FOUND),
    ...(note ? { note } : {}),
  };
}

/** The one starter `wanted` names: its id, or its name when only one has it. */
async function starterNamed(kv: KvLike, wanted: string, team?: TeamStarterBook | null): Promise<Entry> {
  const ready = readyById(wanted);
  if (ready) return ready;
  const [rows, shared] = await Promise.all([ownStarters(kv), teamStartersOf(team)]);
  const tid = teamId(wanted);
  if (tid !== null) {
    const hit = (shared ?? []).find((r) => r.id === tid);
    if (hit) return teamEntry(hit);
    if (shared === null) throw Object.assign(new Error("The organisation's shared starters could not be read just now. Nothing was made or changed."), { code: "conflict" });
  }
  if (!rows) throw Object.assign(new Error("The person's own starters could not be read just now. Nothing was made or changed. A ready-made app can still be used by its starterId."), { code: "conflict" });
  const own = ownId(wanted), mine = rows.find((r) => r.id === own);
  if (mine) return ownEntry(mine);
  const named = [...rows.map(ownEntry), ...(shared ?? []).map(teamEntry), ...READY].filter((e) => e.name.toLowerCase() === wanted.toLowerCase());
  if (named.length > 1) throw invalid(`There are ${named.length} starters called "${wanted}". Use the starterId of the right one, from ${STARTERS_FIND}.`);
  if (!named[0]) throw invalid(`Builder has no starter called "${wanted}". ${STARTERS_FIND} lists the ones it has.`);
  return named[0];
}

/** Makes an app from a starter and keeps it in Builder, which opens on it next. */
export async function useStarter(kv: KvLike, raw: unknown, team?: TeamStarterBook | null): Promise<StarterUseOutput> {
  const input = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof StarterUseInput, unknown>>;
  const wanted = oneLine(input.starter, 200), said = oneLine(input.name, MAX_NAME), colour = input.colour ?? undefined;
  if (!wanted) throw invalid("Say which starter to use.");
  if (colour !== undefined && !isHex(colour)) throw invalid('A colour is written like "#0d7c74".'); // style-ok: words of an example
  const entry = await starterNamed(kv, wanted, team), own = ownId(entry.id), sharedId = teamId(entry.id);
  const { plan, ...made }: StarterKept = await (
    own !== null
      ? openStarters(kv).read(own).catch((e: unknown) => { throw invalid(e instanceof Error ? e.message : String(e)); })
      : sharedId !== null && team
        ? team.read(sharedId).catch((e: unknown) => { throw invalid(e instanceof Error ? e.message : String(e)); })
        : makeReady(entry.id)
  );
  if (colour && !readStyle(made.html)) throw invalid(`The colour of "${entry.name}" cannot be chosen before it is made. Leave colour out; the person can change it in Builder afterwards.`);
  const page = withChoices(made, { ...(said ? { name: said } : {}), ...(colour ? { accent: colour } : {}), ...(input.empty === true ? { empty: true } : {}) });
  if ("problem" in page) throw invalid(page.problem);
  const name = readyName(page.header.name, projectRows(await kv.get(PROJECTS_KEY)).map((r) => r.name));
  const app = await commit(undefined, {
    html: renameInPage(page.html, [page.header.name], name), header: { ...page.header, name }, plan, status: "done", mine: true,
    ask: own !== null ? `Start from my starter ${made.header.name}` : sharedId !== null ? `Start from shared starter ${made.header.name}` : readyAsk(made.header.name),
    say: starterOffers(page).examples ? READY_SAY : READY_SAY_EMPTY,
  });
  const projectId = uniqueId();
  await addDraft(kv, { ...withApp(newProject(name, DEFAULT_BLUEPRINT, projectId), app), projectId });
  return {
    draftId: projectId, name,
    next: `"${name}" is made and is in Builder, under Your apps. The person can open it there to try it and change it. It is not in their Mini until they press Publish there.`,
  };
}
