// The names the Agent may look up by itself (labs.projects; `@mini/types/projectNames`): made from what a project holds, with everything
// that is not a name left behind. Pure.
import { NAMES_MAX, type NamedThing, type NamesAnswer, plainName } from "@mini/types/projectNames";
import type { Project, ProjectItem } from "./projects";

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
    return { projects: list.slice(0, NAMES_MAX.projects).map((p) => ({ name: plainName(p.name), things: p.items.length, ...(p.id === current ? { current: true as const } : {}), ...(p.team ? { team: true as const } : {}) })), ...cut(list.length, NAMES_MAX.projects) };
  }
  const p = list.find((x) => same(x.name, asked));
  if (!p) return { problem: "none" };
  return { project: plainName(p.name), things: p.items.slice(0, NAMES_MAX.things).map((i) => thing(i, appName)), ...cut(p.items.length, NAMES_MAX.things) };
}
