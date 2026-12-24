// What the team has written down for whoever is new, for an agent (docs/design/project-starters.md, "The words you use" and "Who to
// ask"): what its short names mean, and who looks after what. The same rooms and checks as the shell's teamWordsStore.ts and
// whoToAskStore.ts. The words are the workspace's; the list of who to ask is the workspace's and the project's, each on its own.
import type { WorkerCtx } from "@mini/sdk/worker";
import { CORE_APP, parseCoreDoc, type CoreDoc, type CoreRoom } from "@mini/types/coreRoom";
import { MEANS_MAX, PREFIX, WORDS_MAX, WORD_MAX, wordId, already, explained, findWords, parseWord, waiting, wordValue, type TeamWord } from "@mini/types/teamWords";
import { cleanLines } from "@mini/types/teamStatus";
import { findTopics, inOrder, parseAsk } from "@mini/types/whoToAsk";
import { bounded, coded } from "./core";
import { abouts, doesIt, type Wrote } from "./teamAbout";
import { TEAM_WORDS, orgPath, placeOf, portal, type Place, type Untrusted } from "./team";
import { membersOf } from "./teamPeople";
import { statuses, type Says } from "./teamStatus";
import { agentName } from "./teamWrite";

export interface KnownWord { word: string; /** Absent: someone asked, and nobody has explained it yet. */ means?: string; askedBy?: string; writtenBy?: string; via?: string; at: string }
export interface KnownTopic { topic: string; /** What else it covers. */ note?: string; ask: string; /** Written for the project, not for its whole workspace. */ project?: true; /** They are not in the team any more. */ left?: true; status?: Says; about?: Wrote }
/** Someone who says of themselves that they do what was asked about. */
export interface KnownPerson { name: string; about: Wrote; status?: Says }
export interface TeamKnows { place: { kind: Place["kind"]; name: string }; words: KnownWord[]; ask: KnownTopic[]; people?: KnownPerson[]; total: number; /** Why there is nothing. */ note?: string; gaps: string[]; untrusted: Untrusted }
export interface Explained { word: string; means: string; /** Who had asked, and is told. */ answers?: string }

const enc = encodeURIComponent;
const roomPath = (at: Place, room: CoreRoom, kind: Place["kind"] = "workspace"): string => orgPath(at, `collab/${kind}/${enc(kind === "project" ? at.id : at.workspace)}/${CORE_APP}/${room}`);
const read = async (ctx: WorkerCtx, path: string): Promise<CoreDoc> => parseCoreDoc(await portal(ctx, "GET", path));
const wordsOf = async (ctx: WorkerCtx, at: Place): Promise<TeamWord[]> => (await read(ctx, roomPath(at, "words"))).entries.flatMap((e) => parseWord(e) ?? []).slice(0, WORDS_MAX);

export async function teamKnows(ctx: WorkerCtx, input: { about?: unknown; limit?: unknown }): Promise<TeamKnows> {
  const at = await placeOf(ctx), about = typeof input.about === "string" ? input.about.trim() : "", limit = bounded(input.limit, 100, 1, 500), gaps: string[] = [];
  let why: unknown;
  const or = <T>(what: Promise<T>, gap: string): Promise<T | null> => what.catch((e: unknown) => { why ??= e; gaps.push(gap); return null; });
  const topicsAt = (kind: Place["kind"]) => read(ctx, roomPath(at, "starters", kind)).then((d) => d.entries.map(parseAsk).find((l) => l !== null)?.topics ?? []);
  const [words, here, around] = await Promise.all([
    or(wordsOf(ctx, at), "The team's words could not be read just now."),
    or(topicsAt(at.kind), "Who to ask could not be read just now."),
    at.kind === "project" ? or(topicsAt("workspace"), "Who to ask in the whole workspace could not be read: this person may be in the project only.") : null,
  ]);
  // Both failed: that is no answer.
  if (!words && !here) throw why;
  const topics = [...findTopics(inOrder(here ?? []), about).map((t) => ({ ...t, project: at.kind === "project" })), ...findTopics(inOrder(around ?? []), about).map((t) => ({ ...t, project: false }))];
  // Who does what was asked about, in their own words, also when nobody put them on the list.
  const wrote = topics.length || about ? await or(abouts(ctx, at, Date.now()), "What people wrote about themselves could not be read just now.") : null;
  const doing = about && wrote ? [...wrote].filter(([, w]) => doesIt(w.wrote, about)) : [];
  // Only when somebody is named: are they still here, and what do they say of themselves? A project lists only who was added to it, and
  // a list without the person who reads it is not the whole team: from that nobody is called gone.
  const everybody = () => Promise.all([...new Set([`${at.kind}s/${enc(at.id)}`, `workspaces/${enc(at.workspace)}`])].map((p) => membersOf(ctx, p))).then((l) => l.flat()).then((l) => (l.some((m) => m.id === at.me.id) ? l : null));
  const [members, says] = topics.length || doing.length ? await Promise.all([everybody().catch(() => null), statuses(ctx, at, Date.now()).catch(() => null)]) : [null, null];
  const known = words ? findWords([...explained(words), ...waiting(words)], about) : [];
  const people = doing.flatMap(([id, w]): KnownPerson[] => {
    const now = members?.find((m) => m.id === id), status = says?.get(id);
    return members && !now ? [] : [{ name: id === at.me.id ? "You" : now?.name ?? w.name, about: w.wrote, ...(status ? { status } : {}) }];
  }).slice(0, limit);
  const total = known.length + topics.length + people.length;
  return {
    place: { kind: at.kind, name: at.name },
    words: known.slice(0, limit).map((w): KnownWord => ({
      word: w.word,
      ...(w.means ? { means: w.means, writtenBy: w.by.id === at.me.id ? "You" : w.by.name, ...(w.via ? { via: w.via } : {}) } : { askedBy: w.asked?.id === at.me.id ? "You" : w.asked?.name ?? w.by.name }),
      at: new Date(w.at).toISOString(),
    })),
    ask: topics.map((t): KnownTopic => {
      const now = members?.find((m) => m.id === t.who.id), status = says?.get(t.who.id), self = wrote?.get(t.who.id)?.wrote;
      return { topic: t.topic, ...(t.note ? { note: t.note } : {}), ask: t.who.id === at.me.id ? "You" : now?.name ?? t.who.name, ...(t.project ? { project: true as const } : {}), ...(members && !now ? { left: true as const } : self ? { about: self } : {}), ...(status ? { status } : {}) };
    }),
    ...(people.length ? { people } : {}),
    total,
    ...(total ? {} : { note: about ? `The team has written nothing down about "${about.slice(0, WORD_MAX)}". Say so. In Mini they can ask the team what a word means under "Words we use".` : "The team has not written down any words, or who to ask about what." }),
    gaps, untrusted: TEAM_WORDS,
  };
}

/** Say what a word means, for everybody. The card showed the word and the meaning, so exactly those are written. */
export async function explainWord(ctx: WorkerCtx, input: { title?: unknown; text?: unknown }): Promise<Explained> {
  const word = typeof input.title === "string" ? input.title.trim() : "", means = typeof input.text === "string" ? input.text.trim() : "", via = agentName(ctx.actor);
  if (!means || cleanLines(means, MEANS_MAX) !== means) throw coded("invalid_input", `text must be what it means, in 1 to ${MEANS_MAX} characters, without hidden ones.`);
  const at = await placeOf(ctx), value = (asked?: TeamWord["asked"]) => wordValue({ word, means, asked, via }, at.me.name);
  if (!word || value().word !== word) throw coded("invalid_input", `title must be the word itself: one line of 1 to ${WORD_MAX} characters, without hidden ones.`);
  const all = await wordsOf(ctx, at), was = already(all, word);
  if (was?.means) throw coded("conflict", `"${was.word}" is written down already: ${was.means} If that is wrong, the person can change it in Mini, under "Words we use".`);
  if (!was && all.length >= WORDS_MAX) throw coded("conflict", `The team has ${WORDS_MAX} words, which is the most a list holds.`);
  const id = was?.id ?? wordId(all, word, () => Array.from({ length: 12 }, () => Math.floor(Math.random() * 36).toString(36)).join(""));
  let r: { applied?: unknown[] } | null;
  try {
    r = await portal<{ applied?: unknown[] }>(ctx, "POST", `${roomPath(at, "words")}/ops`, { session: `platform-${id.slice(PREFIX.length)}`, ops: [{ op: "set", id, value: value(was?.asked), ifSeq: was?.seq ?? 0 }] });
  } catch (e) {
    const status = (e as { status?: number }).status;
    throw status === 403 ? coded("forbidden", `${at.me.name} may look at this workspace but not write in it.`) : status === 413 ? coded("conflict", "This workspace cannot hold more words.") : e;
  }
  if (!r?.applied?.length) throw coded("conflict", "A teammate explained it a moment ago. Read it again.");
  return { word, means, ...(was?.asked && was.asked.id !== at.me.id ? { answers: was.asked.name } : {}) };
}
