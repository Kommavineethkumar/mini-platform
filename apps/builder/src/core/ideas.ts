// Ideas from your app (Labs): the asks offered under a finished turn, read from the app itself instead of a fixed list. Each rule
// looks at the app's one HTML file (its markup, its <style> and its <script>) for something it has and something it lacks, and
// offers one plain ask with a short reason. Pure: no I/O, no model, no clock. A press only fills the chat box, so nothing changes
// until the person sends it; the reason is shown beside the ask so the person knows why it was offered.
// Rules come in order of how much they help: first what makes the app harder to use for someone (no names on icon buttons, fields
// with no label), then what a list of things usually grows into (search, a count, sorting, undo), then the look. An idea the person
// already asked for in this app is not offered again.
import { FOLLOW_UPS } from "./examples";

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
  | "focus";

export interface Idea {
  id: IdeaId | "follow-up";
  /** What goes in the chat box: an ask in the person's words. */
  ask: string;
  /** Why it was offered, in one short sentence about this app. Empty for a plain follow-up. */
  why: string;
}

/** What the rules read, worked out once. */
interface Read {
  html: string;
  style: string;
  script: string;
  /** The markup with <style> and <script> taken out, lower case. */
  body: string;
  text: string;
}

const blocks = (html: string, tag: "style" | "script"): string => {
  const out: string[] = [];
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "gi");
  for (let m = re.exec(html); m; m = re.exec(html)) out.push(m[1] ?? "");
  return out.join("\n");
};

function read(html: string): Read {
  const noComments = html.replace(/<!--[\s\S]*?-->/g, "");
  const body = noComments.replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, "").toLowerCase();
  const text = body.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  return { html: noComments, style: blocks(noComments, "style"), script: blocks(noComments, "script"), body, text };
}

/** Each opening tag of a kind, with its attributes. */
const tags = (body: string, name: string): string[] => body.match(new RegExp(`<${name}\\b[^>]*>`, "g")) ?? [];

/** Recognise nonempty name attributes, without reading text inside other attribute values.
 * This remains a markup hint, not an accessible-name or reference resolver. */
function hasNameAttribute(source: string, allowTitle = false): boolean {
  const attributes = /(?:^|\s+)([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/g;
  for (const [, rawName, double, single, bare] of source.matchAll(attributes)) {
    const name = rawName.toLowerCase();
    if (name !== "aria-label" && name !== "aria-labelledby" && !(allowTitle && name === "title")) continue;
    if ((double ?? single ?? bare ?? "").trim()) return true;
  }
  return false;
}

/** Buttons in the markup whose only content is an icon and that carry no name. Buttons made in script are read the same way. */
function namelessIconButtons(r: Read): number {
  let n = 0;
  const re = /<button\b([^>]*)>([\s\S]*?)<\/button>/gi;
  for (const src of [r.body, r.script.toLowerCase()]) {
    for (let m = re.exec(src); m; m = re.exec(src)) {
      const attrs = m[1] ?? "";
      const inner = m[2] ?? "";
      if (hasNameAttribute(attrs, true)) continue;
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
    if (hasNameAttribute(t)) continue;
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

const hasSearch = (r: Read): boolean => /type\s*=\s*["']?search/.test(r.body) || /(search|filter|find)/i.test(r.text) || /\.filter\([\s\S]{0,120}(includes|indexof|tolowercase)\(/i.test(r.script) && /(query|search|term|filter)/i.test(r.script);
const hasSort = (r: Read): boolean => /\.sort\(/.test(r.script) && /(sort|order|newest|oldest|a[–-]z)/i.test(r.text);
const deletes = (r: Read): boolean => /(delete|remove)/i.test(r.text) || /aria-label\s*=\s*["'][^"']*(delete|remove)/i.test(r.html) || /\.splice\(|\.filter\([^)]*!==/i.test(r.script);
const hasUndo = (r: Read): boolean => /\bundo\b/i.test(r.text) || /\bundo\b/i.test(r.script) || /\bconfirm\(/.test(r.script);
const hasCount = (r: Read): boolean => /\.length\b[\s\S]{0,80}(textcontent|innertext|\$\{)/i.test(r.script) || /\b(total|count|items?|entries)\b/i.test(r.text) && /\.length/.test(r.script);
const hasEmpty = (r: Read): boolean => /\b(empty|nothing (here|yet)|no [a-z]+ yet|add your first|get started)\b/i.test(`${r.text} ${r.script}`);
const takesInput = (r: Read): boolean => tags(r.body, "input").length + tags(r.body, "textarea").length > 0;
const remembers = (r: Read): boolean => /localstorage|mini\.(kv|storage)|storage\.kv/i.test(r.script);
const checks = (r: Read): boolean => /type\s*=\s*["']?checkbox/i.test(`${r.body} ${r.script}`) || /\.done\b|\bdone\s*:/i.test(r.script);
const doneCount = (r: Read): boolean => /\.filter\([^)]*\.done[^)]*\)\.length/i.test(r.script) || /\b\d*\s*(of|\/)\s*\d*\s*done\b|\bdone\b[\s\S]{0,20}\bleft\b/i.test(r.text) || /(done|completed|left)\s*[:=]/i.test(r.script) && /\.length/.test(r.script);
const darkReady = (r: Read): boolean => /prefers-color-scheme\s*:\s*dark/i.test(r.style) || /:root\.dark|data-theme\s*=\s*["']?dark/i.test(r.style);
const focusRing = (r: Read): boolean => /:focus(-visible)?\b/i.test(r.style);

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
    find: (r) => (keepsList(r) && !hasSort(r) ? "The list stays in the order things were added." : null),
  },
  {
    id: "dark",
    ask: "Make it look right in dark mode",
    find: (r) => (r.style && !darkReady(r) ? "The colours stay light when Mini is dark." : null),
  },
  {
    id: "focus",
    ask: "Show a clear outline on the focused control",
    find: (r) => (r.style && !focusRing(r) ? "Someone using the keyboard cannot see where they are." : null),
  },
];

/** Squashed, lower-case words for comparing an idea with what was already asked. */
function words(s: string): string {
  const key = s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  // The list rule and the plain follow-up are one idea, including across successive turns.
  return key === "add a search box above the list" ? "add a search box" : key;
}

/** The ideas for this app, best first, at most `max`. Ideas already asked (by the same words) are left out. Fewer than `max`
 * found: the plain follow-ups fill the rest, also leaving out what was asked. No HTML: the plain follow-ups alone. */
export function ideasFor(html: string | undefined, asked: readonly string[] = [], max = MAX_IDEAS): Idea[] {
  const done = new Set(asked.map(words));
  const out: Idea[] = [];
  const r = html?.trim() ? read(html) : null;
  if (r) {
    for (const rule of RULES) {
      if (out.length >= max) break;
      if (done.has(words(rule.ask))) continue;
      const why = rule.find(r);
      if (why) out.push({ id: rule.id, ask: rule.ask, why });
    }
  }
  const taken = new Set(out.map((i) => words(i.ask)));
  for (const ask of FOLLOW_UPS) {
    if (out.length >= max) break;
    const w = words(ask);
    if (done.has(w) || taken.has(w)) continue;
    if (/search/.test(w) && r && hasSearch(r)) continue;
    out.push({ id: "follow-up", ask, why: "" });
  }
  return out;
}
