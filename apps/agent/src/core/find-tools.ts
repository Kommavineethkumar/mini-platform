// Finding one tool among hundreds. With every app installed Mini offers several hundred actions, and `activate_tools` loads
// a whole app's at once: the Browser's alone are about 13,700 tokens, sent again with every step that follows. `find_tools`
// takes a few words about what is to be done and loads only the handful of tools that fit them. It looks at names, titles,
// descriptions and argument names with the word index memory search uses (./memory/text.ts), on this device: no model call.
import { stem, wordsIn } from "./memory/text";
import { actionNamespace, isConnectAction, type ToolMap } from "./tools";
import type { ActionInfo } from "./types";

export const FIND_TOOLS_LIMIT = 5;
export const FIND_TOOLS_MAX = 12;

/** Actions that feed a widget, the launcher or another app's list. An app's own action does the same for a model, and says more. */
const PLUMBING = /\.(?:widget|launcher|kept)\./;
/** An action that says it answers one app or the person, and refuses an agent: offered, it would take the place of the one that answers. */
const NOT_FOR_AGENTS = /\brefused to every other app\b|(?<!\boutside )\b(?:agents|assistants)(?: and (?:other apps|outside assistants))? are refused\b|\bevery assistant is refused\b|\banswer(?:s|ed) only (?:to )?(?:the|that|those|you|board|schedule|notes)\b|\bonly [\w ]+ itself can run it\b|^For the [\w ]+ only, when the person\b/i;
/** Takes back one earlier change and needs what that change answered: beside the action that makes the change it is only in the way. */
const TAKES_BACK = /\.(?:undo|restore)\./;
const WANTS_BACK = /\b(?:undo|undone|revert|restore|recover|back)\b/i;
/** How much a match in each part of an action counts, with the description at 1. */
const WEIGHT = { name: 3, title: 3, app: 2.5, text: 1, input: 0.6 } as const;
type Part = keyof typeof WEIGHT;
const PARTS = Object.keys(WEIGHT) as Part[];
/** What a match by a word of the same meaning keeps of the score, against the word itself. */
const SAME_SHARE = 0.6;
/** What a plumbing action keeps of its score: found when nothing else fits, never ahead of the real one. */
const PLUMBING_SHARE = 0.35;
/** A tool far behind the best match is noise that would be sent with every later step. */
const KEEP_ABOVE = 0.3;

/** Memory search leaves out "note" and "remember" as words that say nothing; here they name an app and an action. */
const NOTHING = new Set("a an the and or but if so to of in on at by for with from into my me i it its this that is are be do does did what which when where why how can could should please".split(" "));
const words = (text: string): string[] =>
  wordsIn(text.toLowerCase().normalize("NFKC").replace(/['’]s\b/g, "")).filter((w) => w.length > 1 && !NOTHING.has(w)).map(stem);

/** Words people and actions use for the same thing. Everyday ones only, so nothing is made to match by force. */
const SAME: readonly (readonly string[])[] = [
  ["delete", "remove", "erase", "trash"],
  ["create", "add", "new", "make", "put", "record", "log", "save", "write", "set"],
  ["list", "show", "see", "view", "read", "get"],
  ["find", "search", "look", "lookup"],
  ["update", "edit", "change", "modify", "rename"],
  ["run", "execute", "start"],
  ["end", "append"],
  ["page", "webpage", "website", "web", "site", "url", "link", "internet"],
  ["task", "todo", "ticket", "issue"],
  ["event", "appointment", "meeting"],
  ["schedule", "calendar", "agenda"],
  ["folder", "directory"],
  ["file", "document"],
  ["command", "shell", "script", "terminal"],
  ["remind", "reminder", "alarm"],
  ["timer", "stopwatch", "countdown"],
  ["spending", "spend", "expense", "money"],
  ["bill", "subscription"],
  ["dish", "meal", "dinner", "food"],
  ["shopping", "grocery"],
  ["people", "person", "contact", "friend", "mum", "mom", "mother", "dad", "father", "sister", "brother"],
  ["gift", "present"],
  ["promise", "promised"],
  ["screenshot", "capture"],
  ["computer", "system", "machine", "cpu"],
  ["due", "upcoming", "coming", "overdue"],
  ["mail", "email"],
  ["customise", "customize", "theme", "appearance", "colour", "color"],
  ["addon", "plugin", "extension"],
  ["harness", "setup", "workflow"],
  ["builder", "build", "scaffold"],
];
const GROUP = new Map<string, Set<string>>();
for (const group of SAME) for (const w of group) {
  const key = words(w)[0];
  if (key) GROUP.set(key, new Set([...(GROUP.get(key) ?? []), ...group.flatMap((g) => words(g))]));
}

/** `closeUnpinned` and `fill_form` as words; the version says nothing. */
const nameWords = (id: string) => words(id.replace(/\.v\d+$/, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[._-]+/g, " "));

function argumentWords(schema: unknown): string[] {
  const properties = (schema as { properties?: unknown } | undefined)?.properties;
  return properties && typeof properties === "object" ? words(Object.keys(properties).join(" ").replace(/([a-z0-9])([A-Z])/g, "$1 $2")) : [];
}

const countsOf = (list: readonly string[]) => {
  const m = new Map<string, number>();
  for (const w of list) m.set(w, (m.get(w) ?? 0) + 1);
  return m;
};

interface Doc { a: ActionInfo; counts: Record<Part, Map<string, number>>; size: Record<Part, number> }
/** An action's words, kept while the listing that holds it is: a run searches the same few hundred again and again. */
const DOCS = new WeakMap<ActionInfo, Doc>();
function docOf(a: ActionInfo): Doc {
  const kept = DOCS.get(a);
  if (kept) return kept;
  const lists: Record<Part, string[]> = { name: nameWords(a.id), title: words(a.title ?? ""), app: words(a.appName ?? ""), text: words(a.description ?? ""), input: argumentWords(a.input) };
  const doc: Doc = { a, counts: Object.fromEntries(PARTS.map((p) => [p, countsOf(lists[p])])) as Doc["counts"], size: Object.fromEntries(PARTS.map((p) => [p, lists[p].length])) as Doc["size"] };
  DOCS.set(a, doc);
  return doc;
}

/** The actions of `offered` that fit `query`, best first (BM25 over the parts of an action, each with its own weight). */
export function findTools(offered: readonly ActionInfo[], query: string, limit = FIND_TOOLS_LIMIT): ActionInfo[] {
  // Asked for by its very name: that one, and nothing beside it.
  const named = query.trim(), exact = offered.find((a) => a.id === named || a.id.replaceAll(".", "__") === named);
  if (exact) return [exact];
  const asked = [...new Set(words(query))];
  if (!asked.length || !offered.length) return [];
  const docs = offered.map(docOf);
  const usual = Object.fromEntries(PARTS.map((p) => [p, docs.reduce((n, d) => n + d.size[p], 0) / docs.length || 1])) as Record<Part, number>;
  const has = (d: Doc, w: string) => PARTS.some((p) => d.counts[p].has(w));
  // How rare a word is counts its other names too: "find" is not a rare word because most actions say "search".
  const rare = new Map(asked.map((w) => {
    const names = GROUP.get(w) ?? new Set([w]);
    const n = docs.filter((d) => [...names].some((g) => has(d, g))).length;
    return [w, Math.log(1 + (docs.length - n + 0.5) / (n + 0.5))];
  }));
  const one = (d: Doc, w: string): number => {
    let tf = 0;
    for (const p of PARTS) {
      const n = d.counts[p].get(w);
      if (n) tf += (WEIGHT[p] * n) / (0.4 + (0.6 * d.size[p]) / usual[p]);
    }
    return tf / (1.5 + tf);
  };
  const wanted = new Set(asked.flatMap((w) => [w, ...(GROUP.get(w) ?? [])]));
  const wantsBack = WANTS_BACK.test(query);
  const wantsPlumbing = /\b(?:widget|launcher)s?\b/i.test(query);
  const ranked = docs.map((d) => {
    let score = 0;
    let hit = 0;
    for (const w of asked) {
      let best = one(d, w);
      for (const g of GROUP.get(w) ?? []) if (g !== w) best = Math.max(best, one(d, g) * SAME_SHARE);
      if (best > 0) hit++;
      score += best * (rare.get(w) ?? 0);
    }
    // An action that fits every word asked for is a better answer than one that fits a rare word very well, and one whose
    // name says nothing else ("files.list") is a better answer than a special case of it ("files.folder.checkpoint.list").
    const name = [...d.counts.name.keys()];
    score *= 0.5 + (0.5 * hit) / asked.length;
    score *= 0.5 + (0.5 * name.filter((w) => wanted.has(w)).length) / Math.max(1, name.length);
    return { a: d.a, score: (PLUMBING.test(d.a.id) ? !wantsPlumbing : (TAKES_BACK.test(d.a.id) && !wantsBack) || NOT_FOR_AGENTS.test(d.a.description ?? "")) ? score * PLUMBING_SHARE : score };
  }).filter((r) => r.score > 0).sort((x, y) => y.score - x.score || x.a.id.localeCompare(y.a.id));
  const best = ranked[0]?.score ?? 0;
  const most = Math.max(1, Math.min(FIND_TOOLS_MAX, Math.floor(limit)));
  return ranked.filter((r) => r.score >= best * KEEP_ABOVE).slice(0, most).map((r) => r.a);
}

/** How many things one search may ask for, and how many tools each then brings. */
const QUERIES_MAX = 6;
const EACH_OF_SEVERAL = 3;

/** What a call asks for: `queries`, or one `query`. */
export function askedFor(input: unknown): string[] {
  const { queries, query } = (typeof input === "object" && input ? input : {}) as { queries?: unknown; query?: unknown };
  const all = Array.isArray(queries) ? queries : [queries, query];
  return [...new Set(all.filter((q): q is string => typeof q === "string").map((q) => q.trim()).filter(Boolean))].slice(0, QUERIES_MAX);
}

/** How many of the tools a search loads come from the person's request, how much of it is read, and the fewest words it needs. */
const FROM_REQUEST = 2;
const REQUEST_CHARS = 400;
const REQUEST_WORDS_MIN = 3;

function bestOfEach(offered: readonly ActionInfo[], queries: readonly string[], limit?: number): ActionInfo[] {
  if (queries.length < 2) return findTools(offered, queries[0] ?? "", limit);
  const lists = queries.map((q) => findTools(offered, q, limit ?? EACH_OF_SEVERAL));
  const found = new Set<ActionInfo>();
  for (let i = 0; i < Math.max(...lists.map((l) => l.length)); i++) for (const l of lists) if (l[i] && found.size < FIND_TOOLS_MAX) found.add(l[i]);
  return [...found];
}

/**
 * The best actions for each query, together at most `FIND_TOOLS_MAX`: the first choice of every query, then every second choice.
 * The last places go to what the person's own `request` finds: a model often searches for a step it guessed at, while the
 * person named the thing. As many tools load as without it, and the first choice of every query stays (test/tool-search).
 */
export function findAll(offered: readonly ActionInfo[], queries: readonly string[], limit?: number, request = ""): ActionInfo[] {
  const found = bestOfEach(offered, queries, limit);
  const said = request.slice(0, REQUEST_CHARS);
  // "Yes, go on" names nothing to look for.
  if (found.length <= queries.length || new Set(words(said)).size < REQUEST_WORDS_MIN) return found;
  const kept = found.slice(0, Math.max(queries.length, found.length - FROM_REQUEST));
  return [...new Set([...kept, ...findTools(offered, said, FROM_REQUEST), ...found])].slice(0, found.length);
}

/** Load exactly these actions into `tools`, leaving the rest of their app out. Returns the names that are new. */
export function activateActions(wanted: readonly ActionInfo[], allTools: ToolMap, tools: ToolMap, activeActionIds: Set<string>): string[] {
  const loaded: string[] = [];
  for (const a of wanted) {
    const name = allTools.nameOf.get(a.id);
    if (!name || tools.byName.has(name)) continue;
    tools.byName.set(name, a);
    tools.nameOf.set(a.id, name);
    activeActionIds.add(a.id);
    loaded.push(name);
  }
  if (loaded.length) tools.specs = allTools.specs.filter((s) => tools.byName.has(s.name));
  return loaded;
}

/** What the model is told: what was loaded, what it had already, and where else to look when nothing fits. */
export function foundWords(found: readonly ActionInfo[], loaded: readonly string[], allTools: ToolMap): string {
  if (!found.length) return "No tool matches those words. Try other words for what you want to do, or load an app's tools with activate_tools.";
  const names = found.flatMap((a) => allTools.nameOf.get(a.id) ?? []);
  const had = names.filter((n) => !loaded.includes(n));
  const connect = found.some(isConnectAction) ? " A tool that ends in mini_connect starts its server first." : "";
  const apps = [...new Set(found.map(actionNamespace))].join(", ");
  return [
    loaded.length ? `Loaded ${loaded.length} tool${loaded.length === 1 ? "" : "s"}: ${loaded.join(", ")}.` : "",
    had.length ? `You already have ${had.join(", ")}.` : "",
    `If none fits, search again in other words, or load all tools of an app (${apps}) with activate_tools.${connect}`,
  ].filter(Boolean).join(" ");
}
