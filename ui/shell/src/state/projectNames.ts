// The names the Agent may look up by itself (labs.projects; `@mini/types/projectNames`): made from what a project holds, with everything
// that is not a name left behind. An event's name is left behind too, and is not counted: the Agent asks Schedule for events, under
// Schedule's own rules, and an Only me one is not its to hear of (docs/design/projects.md, "Events"). Pure.
import { NAMES_MAX, type NamedThing, type NamesAnswer, type PairAnswer, plainName, type ProjectBriefing } from "@mini/types/projectNames";
import { AGENT_APP } from "./labs";
import { type Project, type ProjectItem, withoutEvents } from "./projects";

const KIND: Record<string, string> = { tab: "page", chat: "chat", session: "session", task: "task", item: "item" };
/** A tab with no title is listed by its address, and an address is not a name. */
const ADDRESS = /^[a-z][a-z0-9+.-]*:\/\/|^(?:localhost|[\w-]+(?:\.[\w-]+)+)(?::\d+)?(?:[/?#]|$)/i;
function thing(i: ProjectItem, appName: (id: string) => string): NamedThing {
  const name = plainName(i.title);
  return { name: !name || (i.kind === "tab" && ADDRESS.test(name)) ? "Untitled" : name, app: appName(i.appId), kind: KIND[i.kind] ?? "item" };
}
const same = (a: string, b: string) => plainName(a).toLowerCase() === plainName(b).toLowerCase();

/** The projects, or with `asked` the things in the one of that name. */
export function namesFor(list: readonly Project[], current: string | undefined, asked: string | undefined, appName: (id: string) => string): NamesAnswer {
  const cut = (all: number, max: number) => (all > max ? { more: all - max } : {});
  if (asked === undefined) {
    return { projects: list.slice(0, NAMES_MAX.projects).map((p) => ({ name: plainName(p.name), things: withoutEvents(p).items.length, ...(p.id === current ? { current: true as const } : {}), ...(p.team ? { team: true as const } : {}) })), ...cut(list.length, NAMES_MAX.projects) };
  }
  const named = list.find((x) => same(x.name, asked));
  if (!named) return { problem: "none" };
  const p = withoutEvents(named);
  return { project: plainName(p.name), things: p.items.slice(0, NAMES_MAX.things).map((i) => thing(i, appName)), ...cut(p.items.length, NAMES_MAX.things) };
}

/** The project the chat is in and the one it asks. In several, the one the window is in counts, else the first. */
export function pairFor(list: readonly Project[], current: string | undefined, chat: string, asked: string): { from: Project; to: Project } | Extract<PairAnswer, { problem: string }> {
  const to = list.find((x) => same(x.name, asked));
  if (!to) return { problem: "none" };
  const homes = list.filter((p) => p.items.some((i) => i.appId === AGENT_APP && i.id === chat));
  if (!homes.length) return { problem: "loose" };
  const others = homes.filter((p) => p.id !== to.id), from = others.find((p) => p.id === current) ?? others[0];
  return from ? { from, to } : { problem: "same" };
}
/** What the asked project answers from. */
export function briefingOf(all: Project, appName: (id: string) => string): ProjectBriefing {
  const p = withoutEvents(all);
  const more = p.items.length - NAMES_MAX.things;
  return { ...(p.about ? { about: p.about } : {}), ...(p.env?.guide ? { guide: p.env.guide } : {}), things: p.items.slice(0, NAMES_MAX.things).map((i) => thing(i, appName)), ...(more > 0 ? { more } : {}) };
}
