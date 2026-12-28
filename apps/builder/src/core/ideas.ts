// Ideas from your app (Labs): the asks offered under a finished turn, read from the app itself instead of a fixed list. Each rule
// looks at the app's one HTML file (its markup, its <style> and its <script>) for something it has and something it lacks, and
// offers one plain ask with a short reason, shown under the ask so the person knows why it was offered. Pure: no I/O, no model, no
// clock. These are the ideas that are good for any app; the ones that fit one app by what it keeps are in nextIdeas.ts, which puts
// both together.
// Rules come in order of how much they help: first what makes the app harder to use for someone (no names on icon buttons, fields
// with no label), then what a list of things usually grows into (search, a count, sorting, undo), then what Mini can do with it
// (records, a widget, reminders), then the look.
import { readStyle } from "./app/look";
import { surfacesOf } from "./app/surfaces";
import { tablesOf, type TableSpec } from "./app/records";
import { alreadyThere } from "./examples";

export const IDEAS_SETTING = "labsIdeas";

export const ideasOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[IDEAS_SETTING] === true;

/** At most this many ideas under a turn. */
export const MAX_IDEAS = 3;

export type IdeaId =
  | "icon-names"
  | "field-labels"
  | "empty-state"
  | "search"
  | "count"
  | "sort"
  | "undo-delete"
  | "remember"
  | "done-count"
  | "dark"
  | "focus"
  | "edit"
  | "save-file"
  | "records"
  | "widget"
  | "reminders";

export interface Idea {
  /** Where it comes from: a rule here, what the app keeps ("fits"), its planner ("planned"), what the ready-made app it began as has gained
   * ("gained", core/ready/since.ts: made in place, with no model; "renewed", core/ready/renew.ts: looked at first),
   * or a plain follow-up. */
  id: IdeaId | "fits" | "planned" | "gained" | "renewed" | "follow-up";
  /** What it is about. An idea that was turned down is known by this, however it is worded. */
  key: string;
  /** What is asked for when it is pressed, in the person's words. */
  ask: string;
  /** Why it was offered, in one short sentence about this app. Empty for a plain follow-up. */
  why: string;
}

/** What the rules read, worked out once. */
export interface Read {
  html: string;
  tables: TableSpec[];
  style: string;
  script: string;
  /** The markup with <style> and <script> taken out, lower case. */
  body: string;
  text: string;
  /** Mini gives the app its look: light and dark, and an outline on the focused control, are taken care of. */
  dressed: boolean;
}

const blocks = (html: string, tag: "style" | "script"): string => {
  const out: string[] = [];
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "gi");
  for (let m = re.exec(html); m; m = re.exec(html)) out.push(m[1] ?? "");
  return out.join("\n");
};

export function readApp(html: string): Read {
  const noComments = html.replace(/<!--[\s\S]*?-->/g, "");
  const body = noComments.replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, "").toLowerCase();
  const text = body.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  return { html: noComments, tables: tablesOf(html), style: blocks(noComments, "style"), script: blocks(noComments, "script"), body, text, dressed: readStyle(html) !== null };
}

/** Each opening tag of a kind, with its attributes. */
const tags = (body: string, name: string): string[] => body.match(new RegExp(`<${name}\\b[^>]*>`, "g")) ?? [];

/** Buttons in the markup whose only content is an icon and that carry no name. Buttons made in script are read the same way. */
function namelessIconButtons(r: Read): number {
  let n = 0;
  const re = /<button\b([^>]*)>([\s\S]*?)<\/button>/gi;
  for (const src of [r.body, r.script.toLowerCase()]) {
    for (let m = re.exec(src); m; m = re.exec(src)) {
      const attrs = m[1] ?? "";
      const inner = m[2] ?? "";
      if (/aria-label(ledby)?\s*=|title\s*=/.test(attrs)) continue;
      if (!/<svg\b/.test(inner)) continue;
      const words = inner.replace(/<svg\b[\s\S]*?<\/svg>/g, "").replace(/<[^>]*>/g, "").replace(/\$\{[^}]*\}/g, "x").trim();
      if (!words) n += 1;
    }
    re.lastIndex = 0;
  }
  return n;
}

/** Text fields with no label: not wrapped in a <label>, no <label for>, no aria-label and no aria-labelledby. A placeholder is not a label. */
function unlabelledFields(r: Read): number {
  const fors = new Set((r.body.match(/<label\b[^>]*\bfor\s*=\s*["']?([^"'\s>]+)/g) ?? []).map((l) => l.replace(/.*for\s*=\s*["']?/, "")));
  const wrapped = (r.body.match(/<label\b[^>]*>[\s\S]*?<\/label>/g) ?? []).join("");
  let n = 0;
  for (const t of [...tags(r.body, "input"), ...tags(r.body, "textarea"), ...tags(r.body, "select")]) {
    if (/type\s*=\s*["']?(hidden|submit|button|checkbox|radio|color|range|file|reset|image)\b/.test(t)) continue;
    if (/aria-label(ledby)?\s*=/.test(t)) continue;
    const id = /\bid\s*=\s*["']?([^"'\s>]+)/.exec(t)?.[1];
    if (id && fors.has(id)) continue;
    if (wrapped.includes(t)) continue;
    n += 1;
  }
  return n;
}

/** The app keeps a list of things it adds to in script: it builds rows and has a way to add one. */
const keepsList = (r: Read): boolean =>
  /createelement\(\s*["'](li|tr|article)["']/i.test(r.script) ||
  /\.map\(\s*\(?[^)]*\)?\s*=>[\s\S]{0,200}<(li|tr|article)\b/i.test(r.script) ||
  /innerhtml\s*\+?=\s*[`"'][\s\S]{0,40}<(li|tr)\b/i.test(r.script) ||
  /<(ul|ol|tbody)\b[^>]*\bid\s*=/.test(r.body);

/** Mini's own parts for a list and its dialog (core/app/everyday.ts): the first searches, filters and sorts, the second edits, and removes with Undo. */
const finds = (r: Read): boolean => /(?<![\w$.])finder\s*\(/.test(r.script);
const edits = (r: Read): boolean => /(?<![\w$.])editor\s*\(/.test(r.script);

export const hasSearch = (r: Read): boolean => finds(r) || /type\s*=\s*["']?search/.test(r.body) || /(search|filter|find)/i.test(r.text) || /\.filter\([\s\S]{0,120}(includes|indexof|tolowercase)\(/i.test(r.script) && /(query|search|term|filter)/i.test(r.script);
export const hasSort = (r: Read): boolean => finds(r) || /\.sort\(/.test(r.script) && /(sort|order|newest|oldest|a[–-]z)/i.test(r.text);
const deletes = (r: Read): boolean => /(delete|remove)/i.test(r.text) || /aria-label\s*=\s*["'][^"']*(delete|remove)/i.test(r.html) || /\.splice\(|\.filter\([^)]*!==/i.test(r.script);
export const hasUndo = (r: Read): boolean => edits(r) || /\bundo\b/i.test(r.text) || /(?:\b|_|[a-z])[Uu]ndo|\.restore\s*\(|\bconfirm\s*\(/.test(r.script);
const hasCount = (r: Read): boolean => /\.length\b[\s\S]{0,80}(textcontent|innertext|\$\{)/i.test(r.script) || /\b(total|count|items?|entries)\b/i.test(r.text) && /\.length/.test(r.script);
const hasEmpty = (r: Read): boolean => /\b(empty|nothing (here|yet)|no [a-z]+ yet|add your first|get started)\b/i.test(`${r.text} ${r.script}`);
const takesInput = (r: Read): boolean => tags(r.body, "input").length + tags(r.body, "textarea").length > 0;
const remembers = (r: Read): boolean => /localstorage|mini\.(kv|storage|table)|storage\.kv/i.test(r.script);
const checks = (r: Read): boolean => /type\s*=\s*["']?checkbox/i.test(`${r.body} ${r.script}`) || /\.done\b|\bdone\s*:/i.test(r.script);
const doneCount = (r: Read): boolean => /\.filter\([^)]*\.done[^)]*\)\.length/i.test(r.script) || /\b\d*\s*(of|\/)\s*\d*\s*done\b|\bdone\b[\s\S]{0,20}\bleft\b/i.test(r.text) || /(done|completed|left)\s*[:=]/i.test(r.script) && /\.length/.test(r.script);
const darkReady = (r: Read): boolean => /prefers-color-scheme\s*:\s*dark/i.test(r.style) || /:root\.dark|data-theme\s*=\s*["']?dark/i.test(r.style);
const focusRing = (r: Read): boolean => /:focus(-visible)?\b/i.test(r.style);

const hasDates = (r: Read): boolean => /type\s*=\s*["']?(date|datetime-local)/i.test(`${r.body} ${r.script}`) || r.tables.some((t) => t.fields.some((f) => f.type === "date" || f.type === "datetime"));

const COMES_UP = /\b(?:due|deadlines?|expir\w+|renew\w*|appointments?|by when|follow[- ]up)\b/i;

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

interface Rule {
  id: IdeaId;
  ask: string;
  /** The reason, or null when the rule finds nothing. */
  find(r: Read): string | null;
}

const RULES: readonly Rule[] = [
  {
    id: "icon-names",
    ask: "Give every icon button a name a screen reader can say",
    find: (r) => {
      const n = namelessIconButtons(r);
      return n > 0 ? `${plural(n, "button")} ${n === 1 ? "shows" : "show"} only an icon, so a screen reader can only say “button”.` : null;
    },
  },
  {
    id: "field-labels",
    ask: "Give every field a visible label",
    find: (r) => {
      const n = unlabelledFields(r);
      return n > 0 ? `${plural(n, "field")} ${n === 1 ? "has" : "have"} only a hint inside, which goes away once someone starts typing.` : null;
    },
  },
  {
    id: "empty-state",
    ask: "Show a friendly message when the list is empty",
    find: (r) => (keepsList(r) && !hasEmpty(r) ? "A new person opens the app to a blank space with no hint of what to do first." : null),
  },
  {
    id: "remember",
    ask: "Remember what I enter between visits",
    find: (r) => (takesInput(r) && keepsList(r) && !remembers(r) ? "What someone adds is gone the next time the app opens." : null),
  },
  {
    id: "search",
    ask: "Add a search box above the list",
    find: (r) => (keepsList(r) && !hasSearch(r) ? "Once the list grows, finding one thing means scrolling through all of it." : null),
  },
  {
    id: "done-count",
    ask: "Show how many are done and how many are left",
    find: (r) => (keepsList(r) && checks(r) && !doneCount(r) ? "Things can be ticked off, but nothing says how far along you are." : null),
  },
  {
    id: "count",
    ask: "Show how many there are at the top",
    find: (r) => (keepsList(r) && !checks(r) && !hasCount(r) ? "Nothing says how many things are in the list." : null),
  },
  {
    id: "undo-delete",
    ask: "Let me undo a delete for a few seconds",
    find: (r) => (keepsList(r) && deletes(r) && !hasUndo(r) ? "One press removes a thing for good, with no way back." : null),
  },
  {
    id: "sort",
    ask: "Let me sort the list",
    find: (r) => (keepsList(r) && takesInput(r) && remembers(r) && !finds(r) && !/\.sort\s*\(/.test(r.script) ? "The list stays in the order things were added." : null),
  },
  {
    id: "edit",
    ask: "Let me edit something after I add it",
    find: (r) => (keepsList(r) && takesInput(r) && !edits(r) && !alreadyThere("Let me edit something after I add it", r.text, r.script) ? "A slip in what you typed means deleting it and starting again." : null),
  },
  {
    id: "save-file",
    ask: "Let me save the list as a file",
    find: (r) => (keepsList(r) && remembers(r) && r.tables.length === 0 && !alreadyThere("Let me save the list as a file", r.text, r.script) ? "What is in this app cannot be taken out of it yet." : null),
  },
  {
    id: "records",
    ask: "Keep what this app stores as records, so the Agent can look them up",
    find: (r) => (keepsList(r) && remembers(r) && !surfacesOf(r.html).tables?.length ? "Mini's Agent cannot see what is in this app yet." : null),
  },
  {
    id: "widget",
    ask: "Add a widget for the Dashboard with the most useful number",
    find: (r) => (keepsList(r) && remembers(r) && !surfacesOf(r.html).widget ? "You have to open the app to see where things stand." : null),
  },
  {
    id: "reminders",
    ask: "Remind me when something is due",
    find: (r) => (hasDates(r) && COMES_UP.test(`${r.text} ${r.script}`) && remembers(r) && !surfacesOf(r.html).reminders ? "It keeps dates, but nothing tells you when one comes up." : null),
  },
  {
    id: "dark",
    ask: "Make it look right in dark mode",
    find: (r) => (r.style && !r.dressed && !darkReady(r) ? "The colours stay light when Mini is dark." : null),
  },
  {
    id: "focus",
    ask: "Make it easy to use with the keyboard",
    find: (r) => (r.style && !r.dressed && !focusRing(r) ? "Someone using the keyboard cannot see where they are." : null),
  },
];

/** The ideas that are good for any app like this one, best first: what it has, and what it lacks. */
export const basicIdeas = (r: Read): Idea[] => RULES.flatMap((rule) => {
  const why = rule.find(r);
  return why ? [{ id: rule.id, key: rule.id, ask: rule.ask, why }] : [];
});
