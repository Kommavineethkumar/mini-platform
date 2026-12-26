// Getting ready to talk with one teammate, from "Between you two" on their sheet: the open tasks each has, and what one handed the
// other. It becomes an agenda in the reader's own notes (`create.note`), by their press; a new event (`create.event`) gets the names alone.
//
// Pure, unit-tested in pairDigest.test.ts. It holds only what the reader may read, and names a part that could not be read, so that
// a short list is never taken for all of it. Titles and names are teammates' words: `inLine` (projectDigest.ts) keeps them words.
import { withWords } from "@mini/types/discussionIndex";
import { launcherPlace } from "./launcherOpen";
import type { BetweenRow } from "./personWork";
import { LINES_MAX, dayWords, inLine, mayGo, type Given } from "./projectDigest";
import { isDay } from "./projects";
import type { TeamItem } from "./teamItems";
import { TITLE_BYTES, head } from "./useShared";
import { bare } from "./util";

const NAME_MAX = 60;

export interface PairInput {
  me: { id: string; name: string };
  them: { id: string; name: string };
  /** What "Between you two" lists, in its order. Null when it could not be read; `stale`: from before a read that failed. */
  rows: readonly BetweenRow[] | null;
  stale?: boolean;
  /** What teams discuss. `failed`: some of it could not be read. `part`: there are more workspaces and projects than were asked. */
  talk: { items: readonly TeamItem[]; failed: boolean; part?: boolean };
  today: string;
}

/** What one of the two handed to the other: what is with the reader first, then the newest. */
export function pairItems(items: readonly TeamItem[], meId: string, theirId: string): TeamItem[] {
  const me = bare(meId), them = bare(theirId);
  if (!me || !them || me === them) return [];
  const mine = (i: TeamItem) => Number(i.with?.to.id === me);
  return items.filter((i) => i.with && ((i.with.to.id === me && i.with.by.id === them) || (i.with.to.id === them && i.with.by.id === me)))
    .sort((a, b) => mine(b) - mine(a) || (b.with?.at ?? 0) - (a.with?.at ?? 0));
}

function listed(input: PairInput): { text: string; raw: string[] } {
  const { rows, talk } = input, me = bare(input.me.id), raw: string[] = [];
  const say = (text: unknown, max?: number) => { if (typeof text === "string") raw.push(text); return inLine(text, max); };
  const them = say(input.them.name, NAME_MAX) || "Your teammate", self = say(input.me.name, NAME_MAX) || "A teammate";
  const taskLine = (r: BetweenRow) => {
    const day = r.task.due;
    return [say(r.title) || "Untitled task", isDay(day) ? `${r.late ? "was due" : "due"} ${dayWords(day, input.today)}` : "", say(r.place, NAME_MAX)].filter(Boolean).join(", ");
  };
  const itemLine = (i: TeamItem) => {
    // The directory's names, not those a teammate's Mini wrote beside the ids.
    const named = <T extends { id: string }>(a: T) => ({ ...a, name: a.id === me ? self : them });
    const words = i.with ? withWords({ ...i.with, to: named(i.with.to), by: named(i.with.by) }, me) : "";
    return `${say(i.title) || "Untitled"}, ${say(`${words.slice(0, 1).toLowerCase()}${words.slice(1)}`)}`;
  };
  const sections: [string, (() => string)[]][] = [
    [`${them} has`, (rows ?? []).filter((r) => r.gave !== "them").map((r) => () => taskLine(r))],
    ["You have", (rows ?? []).filter((r) => r.gave === "them").map((r) => () => taskLine(r))],
    ["With you two", pairItems(talk.items, me, input.them.id).map((i) => () => itemLine(i))],
  ];
  const parts = sections.filter(([, lines]) => lines.length > 0).map(([title, lines]) => [
    `## ${title}\n`,
    ...lines.slice(0, LINES_MAX).map((line) => `- ${line()}`),
    ...(lines.length > LINES_MAX ? [`- and ${lines.length - LINES_MAX} more`] : []),
  ].join("\n"));
  const unread = [
    !rows ? "Tasks could not be read." : input.stale && "Tasks could not be read again, so some may have changed.",
    talk.failed && (talk.items.length ? "Some discussions could not be read." : "Discussions could not be read."),
    talk.part && "Discussions were looked for in only some of your workspaces and projects.",
  ].filter(Boolean).join(" ");
  return { text: [unread, ...parts].filter(Boolean).join("\n\n"), raw };
}

const names = (input: PairInput) => [input.me.name, input.them.name].filter((n) => typeof n === "string").join(" ");
const nameOf = (who: { name: string }, other: string) => inLine(who.name, NAME_MAX) || other;

/** The way back to the teammate's sheet, by id alone; none for an id the Portal would not open. */
function backTo(id: string) {
  const at = launcherPlace({ section: "people", person: id });
  return at ? { back: { view: "main", params: { section: at.section, ...at.params } } } : {};
}

/** The agenda as a new note, "Ben and Maya, 24 Dec", with room for what is decided. Null when something in it seems to be a password or a key. */
export function pairNote(input: PairInput): Given<"create.note"> | null {
  const { me, them, today } = input;
  const d = listed(input);
  if (!mayGo(d, names(input))) return null;
  return { intent: "create.note", data: {
    title: head(`${[nameOf(them, "Your teammate"), nameOf(me, "")].filter(Boolean).join(" and ")}, ${dayWords(today, today)}`, TITLE_BYTES),
    text: `${d.text || "Nothing is recorded between you two."}\n\n## Decisions\n\n- `, ...backTo(them.id),
  } };
}

/**
 * A new event, "Maya and Ben", which has no day: that is for the person to pick. It says nothing of the tasks, because a new event is
 * for everyone in the workspace unless the person changes that, and they may not all be able to read those.
 */
export function pairEvent({ me, them }: Pick<PairInput, "me" | "them">): Given<"create.event"> | null {
  if (!mayGo({ text: "", raw: [] }, `${me.name} ${them.name}`)) return null;
  return { intent: "create.event", data: {
    title: head([nameOf(me, ""), nameOf(them, "Your teammate")].filter(Boolean).join(" and "), TITLE_BYTES), ...backTo(them.id),
  } };
}
