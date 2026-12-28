// What the models are told of the records other apps keep (docs/design/made-app-records.md). The planner of a new app hears which kinds
// this Mini has, so that an app about visits plans to pick a customer from the app that keeps them, and not to keep a second list; the
// writer hears the call only when the plan or the app names it. Pure.
import { kindOf, kindWords } from "./recordKinds";
import type { ListedSharedSet } from "./sharedData";
import { usedRecordKinds, usesRecords } from "./sharedRecords";

const KINDS_SHOWN = 10;
const FIELDS_SHOWN = 8;
const NAMES_CALL = /mini\s*\.\s*records\b/;

/** The answer of the host's `shared.data/list`, as sets with a kind of record; nothing from an odd answer. */
export function readRecordSets(value: unknown, but?: string): ListedSharedSet[] {
  const rows = Array.isArray(value) ? value : (value as { sets?: unknown } | null)?.sets;
  if (!Array.isArray(rows)) return [];
  return rows.filter((s): s is ListedSharedSet => {
    const r = s as ListedSharedSet | null;
    return !!r && typeof r.app === "string" && r.app !== but && typeof r.appName === "string" && typeof r.set === "string" && typeof r.title === "string" && Array.isArray(r.fields) && typeof r.record?.kind === "string";
  });
}

/** The kinds a text speaks of: "a page for each client's visits" → customer, visit. */
function kindsIn(text: string): Set<string> {
  const words = text.toLowerCase().replace(/['’]s\b/g, "").split(/[^\p{L}\p{N}-]+/u).filter(Boolean);
  const out = new Set<string>();
  words.forEach((w, i) => {
    out.add(kindOf(w));
    if (i > 0) out.add(kindOf(`${words[i - 1]} ${w}`));
  });
  out.delete("");
  return out;
}

const oneLine = (s: string, max: number) => s.replace(/[\s`<>]+/g, " ").trim().slice(0, max);

/** One line for each kind: what it is called in the call, which apps keep it, and the fields its records come with. */
function kindLines(kinds: readonly string[], sets: readonly ListedSharedSet[]): string[] {
  return kinds.map((kind) => {
    const mine = sets.filter((s) => s.record?.kind === kind);
    const from = mine.slice(0, 3).map((s) => `${oneLine(s.appName, 40)} (${s.fields.slice(0, FIELDS_SHOWN).map((f) => `${f.id}${f.kind === "text" ? "" : `: ${f.kind}`}`).join(", ")})`);
    return `- mini.records("${kind}"): ${kindWords(kind).many}${from.length ? `, kept by ${from.join(" and ")}` : ""}${mine.length > 3 ? ` and ${mine.length - 3} more` : ""}`;
  });
}

const HOW = [
  "RECORDS OTHER APPS KEEP (read only, live, from any app the person chooses)",
  '- `const customers = mini.records("customer");` The kind is plain quoted text. Then `customers.watch(function (rows, info) { … })` calls back now and on each change, and gives a function that stops it. `customers.list()` gives { rows, info } once.',
  '- A row is { ref, id, name, app, appName, values, fields }. `name` is always there. `values` holds the fields by id, but another app names its fields its own way: look a field up in `values` and show it only when it is there, or show `fields` ({ id, name, kind, value }) as they come.',
  '- `info.state` is "looking", "none", "choose", "ready", "asks", "gone" or "problem". When it is not "ready", show `info.says` in place of the list with one button that calls `customers.choose()`: Mini draws the choice and asks the person. When it is "ready" and `info.says` is not empty, show that sentence small above the list. Never write your own words for these.',
  '- Never call choose() when the app opens, only from a press: "Choose where customers come from". Keep a quiet way to it in the app\'s More menu too.',
  '- To remember which one a record of this app is about, give your table the field `"customer": "record: customer"`: it holds { ref, name } or null, and `customers.pick(visit.customer)` lets the person look one up from a press. No list of your own is needed for that, and no field for its ref.',
  "- In Builder's preview it gives three sample records (`info.sample` is true). They are not real: never save one by yourself.",
];

/** For a planner (and a change's planner): the kinds on this Mini. For a change only those its words name, and those the app uses. */
export function recordsPlanText(ask: string, sets: readonly ListedSharedSet[] = [], html?: string): string {
  const here = [...new Set(sets.map((s) => s.record?.kind ?? "").filter(Boolean))];
  const said = kindsIn(ask);
  const used = html && usesRecords(html) ? usedRecordKinds(html).kinds : [];
  const named = here.filter((k) => said.has(k));
  const shown = html === undefined ? [...named, ...here.filter((k) => !named.includes(k))].slice(0, KINDS_SHOWN) : [...new Set([...used, ...named])];
  if (html !== undefined) return shown.length === 0 && !NAMES_CALL.test(ask) ? "" : [...HOW, ...kindLines(shown, sets)].join("\n");
  if (shown.length === 0) return "";
  return [
    "RECORDS THE PERSON'S OTHER APPS KEEP",
    'The new app can list and pick from these, live and read only, with `mini.records("<kind>")`. The person chooses the app and Mini asks them once.',
    ...kindLines(shown, sets),
    "- When the request needs one of these kinds only to pick from, show or count (a visit is for a customer, an invoice for a client), do not plan a second list of them: name the call in DATA, keep the picked one in a field \"record: customer\" of the app's own table, and put \"Choose where customers come from\" where the list is empty.",
    "- When keeping that kind is what the new app is for, keep it in a table of its own as usual. Leave this out when the request is about none of them.",
  ].join("\n");
}

/** For the writer of a new app: how the call works, when its plan or the person names it. */
export function recordsText(plan: string, sets: readonly ListedSharedSet[] = []): string {
  if (!NAMES_CALL.test(plan)) return "";
  const kinds = [...plan.matchAll(/mini\s*\.\s*records\s*\(\s*["'`“]([^"'`”\n]{1,60})/g)].map((m) => kindOf(m[1] ?? "")).filter(Boolean);
  return [...HOW, ...kindLines([...new Set(kinds)], sets)].join("\n");
}
