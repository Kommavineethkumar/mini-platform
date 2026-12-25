// What a watched page says, as a recipe may use it (docs/design/recipes-page-change.md, "What changed"): what is new, what stood there
// before, the price, and the day the new words name. It is a stranger's text. So:
//
//   only where ticked   A routine gets each of them only when an answer of it takes it, which the person ticked in Recipes.
//   plain words         One short line with nothing in it that a note, a table or a board would do something with.
//   never followed      In a prompt only its name stands; the words are in the quoted event (whenFire.ts). None goes into a command
//                       (chain.ts), nor into what says where something goes: an address, a file, a person.
//
// Pure.
import type { Recipe } from "./core";
import { type EventRef, fillFor, knownEvent } from "./events";

export interface PageWords { news?: string; was?: string; price?: string; date?: string }
export const WORD_KEYS = ["news", "was", "price", "date"] as const;
const WORDS_MAX = 200;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * A page's words as plain words, on one line: no link, picture, tag, code, box to tick, template or mention of theirs, and no start
 * that a spreadsheet works out. What a person reads stays the same.
 */
export function plainWords(s: string): string {
  const line = s.replace(/\p{Cf}/gu, "").replace(/[\p{Cc}\s]+/gu, " ")
    .replace(/`/g, "'").replace(/\[/g, "(").replace(/\]/g, ")").replace(/</g, "‹").replace(/>/g, "›").replace(/\{(?=\{)/g, "{ ").replace(/\}(?=\})/g, "} ")
    .replace(/\*{2,}|~{2,}|_{2,}/g, "").replace(/#(?=[\p{L}\p{N}_])/gu, "# ").replace(/(^|[\s(])@(?=\p{L})/gu, "$1@ ").replace(/\b([a-z][a-z0-9+.-]*:)(?=\/\/)/gi, "$1 ")
    .replace(/^(?:[\s=+@|]|-(?!\s?\d))+/, "").replace(/\s+/g, " ").trim();
  return line.length <= WORDS_MAX ? line : `${line.slice(0, WORDS_MAX - 1).replace(/[\ud800-\udbff]$/, "").trimEnd()}…`;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** The Browser's words, checked and made plain. Anything else is left out. */
export function readPageWords(raw: unknown): PageWords {
  const o = isObj(raw) ? raw : {};
  return Object.fromEntries(WORD_KEYS.flatMap((key) => {
    const v = Object.hasOwn(o, key) && typeof o[key] === "string" ? plainWords(o[key]) : "";
    return v && (key !== "date" || DAY.test(v)) ? [[key, v]] : [];
  }));
}

const isTicked = (event: EventRef | undefined, key: string): boolean => knownEvent(event)?.things.find((t) => t.key === key)?.ticked === true;
type Fill = Readonly<Record<string, string>>;
/** The answers that take what a page says, and the ones that do not. */
export const tickedIn = (event: EventRef | undefined, fill: Fill): Record<string, string> => Object.fromEntries(Object.entries(fill).filter(([, key]) => isTicked(event, key)));
export const unticked = (event: EventRef | undefined, fill: Fill): Record<string, string> => Object.fromEntries(Object.entries(fill).filter(([, key]) => !isTicked(event, key)));

/** Of what a page says, what this routine was let have. */
export function wordsFor(r: { triggerOnEvent?: string; eventInputs?: Fill }, raw: unknown): PageWords {
  const keys = new Set(Object.values(tickedIn(r.triggerOnEvent, r.eventInputs ?? {}))), words = readPageWords(raw);
  return Object.fromEntries(Object.entries(words).filter(([key]) => keys.has(key)));
}

/** Fields of a step that say where something goes, not what it says. */
const AIMS = /^(?:.*(?:url|path|email|folder|recipient)|link|href|address|file|dir|directory|to|cc|bcc|from|phone|site|host|id|assignee|project|column|app|view|action|command|args|code|script|sql|query)$/i, ID = /Id$/;
const aimed = (field: string): boolean => AIMS.test(field) || ID.test(field);
const NOT_THERE = "So it can’t come from what a web page says. Write it here instead.";
/** Why what a page says can't be this answer, or null: it would say where something goes. `fill`: the answers taken from the event. */
export function aimsProblem(event: EventRef | undefined, r: Pick<Recipe, "inputs" | "steps">, fill: unknown): string | null {
  const names = Object.keys(tickedIn(event, fillFor(event, r.inputs, fill)));
  const holds = (v: unknown, name: string): boolean => typeof v === "string" ? new RegExp(`\\{\\{\\s*(?:(?:inputs\\.)?${name}|event\\.(?:${WORD_KEYS.join("|")}))\\s*\\}\\}`).test(v) : Array.isArray(v) ? v.some((x) => holds(x, name)) : isObj(v) && Object.values(v).some((x) => holds(x, name));
  const aims = (v: unknown, name: string): boolean => Array.isArray(v) ? v.some((x) => aims(x, name)) : isObj(v) && Object.entries(v).some(([k, x]) => (aimed(k) ? holds(x, name) : aims(x, name)));
  for (const i of r.inputs) if (names.includes(i.name) && r.steps.some((s) => aims(s.input ?? {}, i.name))) return `“${i.label}” says where something goes in this recipe. ${NOT_THERE}`;
  return null;
}
