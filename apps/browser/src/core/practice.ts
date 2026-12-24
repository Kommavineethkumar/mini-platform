// A practice copy of a page (Labs, `labsPractice`): build an action for a site by using a copy of its fields and buttons, and see
// how it would go, without the site hearing of it. Pure: no DOM, no host calls.
//
// The copy is an outline from the engine's page snapshot: what each field, button and link is called, never what was typed or
// chosen in it. `answer` stands in for the site's server: the person says how the site would reply, because Mini does not record
// what a site really sent. What comes out is an ordinary recipe of the Browser's own actions, which finds each part again by its
// name, so a copy that has two parts of one name says so before anything is saved.
import { sensitiveField, type SnapNode, type Snapshot } from "./automation";

export type PartKind = "heading" | "field" | "choice" | "button" | "link";
export interface Part {
  /** The part's place on the page, as a stable key within this copy. */
  key: string;
  kind: PartKind;
  /** The engine's role, which the saved step looks for again together with the name. */
  role: string;
  name: string;
  /** Why the part can't be used in an action: a password, a payment field, a name another part shares… */
  blocked?: string;
}
export interface PracticePage { url: string; site: string; title: string; parts: Part[]; /** Parts left out past the limit. */ more: number }

export const PRACTICE_LIMITS = { parts: 80, name: 120, steps: 8, text: 2_000, reply: 500 } as const;

const FIELD = new Set(["textbox", "searchbox"]);
const CHOICE = new Set(["combobox", "listbox"]);
const BUTTON = new Set(["button", "checkbox", "radio", "switch", "tab", "menuitem"]);
const kindOf = (role: string): PartKind | null =>
  role === "heading" ? "heading" : FIELD.has(role) ? "field" : CHOICE.has(role) ? "choice" : BUTTON.has(role) ? "button" : role === "link" ? "link" : null;
/** A name as it is compared: white space squeezed, so a line break in a label makes no difference. */
export const nameOf = (n: Pick<SnapNode, "name" | "placeholder">): string => (n.name || n.placeholder || "").replace(/\s+/g, " ").trim();

/** The copy of a page. Values, ticks and addresses of links are left behind; so are parts with no name, which no step could find. */
export function practicePage(s: Pick<Snapshot, "url" | "title" | "nodes">): PracticePage {
  const seen = new Map<string, number>();
  const all: Part[] = [];
  for (const n of s.nodes) {
    const kind = kindOf(n.role), name = nameOf(n);
    if (!kind || !name || name.length > PRACTICE_LIMITS.name || n.disabled) continue;
    const id = `${n.role} ${name}`;
    seen.set(id, (seen.get(id) ?? 0) + 1);
    const secret = kind === "field" || kind === "choice" ? sensitiveField(n) : null;
    all.push({ key: `${id} ${seen.get(id)}`, kind, role: n.role, name, ...(secret ? { blocked: `Mini never fills in a ${secret}.` } : {}) });
  }
  // Two "Delete" buttons: a step that finds a part by its name must not pick one of them.
  for (const p of all) {
    const count = seen.get(`${p.role} ${p.name}`) ?? 1;
    if (count > 1 && p.kind !== "heading" && !p.blocked) p.blocked = `The page has ${count} of these with the same name, so an action can't tell them apart.`;
  }
  let site = "";
  try { site = new URL(s.url).host.replace(/^www\./, ""); } catch { /* not a web address: the caller refuses it */ }
  return { url: s.url, site, title: s.title, parts: all.slice(0, PRACTICE_LIMITS.parts), more: Math.max(0, all.length - PRACTICE_LIMITS.parts) };
}

// ---------------------------------------------------------------- the action being built

export type Step =
  | { kind: "fill" | "choose"; key: string; role: string; name: string; text: string; /** Ask for the text at each run instead of using this one. */ ask: boolean }
  | { kind: "press"; key: string; role: string; name: string; /** Ask before pressing, at each run. */ ask: boolean };

/** Presses that only move around a page, by their words. Anything else might change something at the site, so it asks first. */
const LOOKS_ONLY = /^(search|find|filter|sort|next|prev(ious)?|back|close|cancel|show|hide|open|view|more|less|menu|expand|collapse|details|go|refresh|reload)\b/i;
export const pressAsks = (p: Pick<Part, "kind" | "role" | "name">): boolean => p.kind === "button" && p.role !== "tab" && !LOOKS_ONLY.test(p.name);

/** The steps after the person used `part` on the copy. Filling a field again changes its step; nothing is added for a blocked part. */
export function withStep(steps: readonly Step[], part: Part, text?: string): Step[] {
  if (part.blocked || part.kind === "heading") return [...steps];
  if (part.kind === "field" || part.kind === "choice") {
    const at = steps.findIndex((s) => s.key === part.key && s.kind !== "press");
    const value = (text ?? "").slice(0, PRACTICE_LIMITS.text);
    if (at >= 0) return value ? steps.map((s, i) => (i === at && s.kind !== "press" ? { ...s, text: value } : s)) : steps.filter((_, i) => i !== at);
    if (!value || steps.length >= PRACTICE_LIMITS.steps) return [...steps];
    return [...steps, { kind: part.kind === "field" ? "fill" : "choose", key: part.key, role: part.role, name: part.name, text: value, ask: true }];
  }
  if (steps.length >= PRACTICE_LIMITS.steps) return [...steps];
  return [...steps, { kind: "press", key: part.key, role: part.role, name: part.name, ask: pressAsks(part) }];
}

/** A step in words: "Fill in Subject with “Hello”". */
export function stepLine(s: Step): string {
  if (s.kind === "press") return `Press ${s.name}`;
  const text = s.text.length > 40 ? `${s.text.slice(0, 39)}…` : s.text;
  return s.kind === "fill" ? `Fill in ${s.name} with “${text}”` : `Choose “${text}” in ${s.name}`;
}

// ---------------------------------------------------------------- the stand-in for the site's server

export type ReplyKind = "works" | "refuses" | "signin";
export interface Reply { kind: ReplyKind; /** What the page says afterwards, in the person's words. */ says: string }
export const REPLY_LABEL: Record<ReplyKind, string> = { works: "Works", refuses: "Says no", signin: "Asks to sign in" };

export interface TriedStep { line: string; state: "done" | "stopped" | "skipped"; note?: string }
export interface Tried { steps: TriedStep[]; ok: boolean; /** What the action would hand back, or why it would end. */ result: string }

/**
 * How the action would go on the copy. The site is asked nothing: the last press is where a site answers, and the answer is the
 * one the person chose. A sign-in page has none of the parts, so the action ends at the first step.
 */
export function tryAction(page: PracticePage, steps: readonly Step[], reply: Reply): Tried {
  const says = reply.says.trim().slice(0, PRACTICE_LIMITS.reply);
  if (reply.kind === "signin") {
    return { ok: false, result: `It stops at once: ${page.site} shows its sign-in page, and Mini never types a password. Sign in there in the agent's tab, then run it again.`, steps: steps.map((s, i) => ({ line: stepLine(s), state: i === 0 ? "stopped" : "skipped", ...(i === 0 ? { note: `${s.name} is not on the sign-in page.` } : {}) })) };
  }
  const out = steps.map((s): TriedStep => ({
    line: stepLine(s), state: "done",
    ...(s.ask ? { note: s.kind === "press" ? "Mini asks you first." : "You're asked for this text at each run." } : {}),
  }));
  if (reply.kind === "refuses") return { ok: false, steps: out, result: `The steps run, and the page then says ${says ? `“${says}”` : "no"}. The recipe hands back what the page says, so you see that it did not work.` };
  return { ok: true, steps: out, result: says ? `It hands back what the page says: “${says}”` : "It hands back what the page says afterwards." };
}

// ---------------------------------------------------------------- the recipe

/** An input name from a field's own name: "First name" → `first_name`, `_2` when it is taken. */
function inputName(name: string, taken: ReadonlySet<string>): string {
  const base = name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+|_+$/g, "").slice(0, 24) || "text";
  let out = base;
  for (let i = 2; taken.has(out); i++) out = `${base}_${i}`;
  return out;
}

/** The page's address without its query and fragment: they can carry what the person looked for, or a session. */
export function pageAddress(url: string): string {
  try { const u = new URL(url); return `${u.origin}${u.pathname}`; } catch { return url; }
}

/** The recipe to save: open the page, do the steps, read what the page says. Changing presses ask first at every run. */
export function recipeOf(page: PracticePage, title: string, steps: readonly Step[]): Record<string, unknown> {
  const taken = new Set<string>();
  const inputs: Record<string, unknown>[] = [];
  const value = (s: Extract<Step, { text: string }>): string => {
    // A text with template signs in it would be read as a template, so it is an input too.
    if (!s.ask && !s.text.includes("{{")) return s.text;
    const name = inputName(s.name, taken);
    taken.add(name);
    inputs.push({ name, label: s.name.slice(0, 60), type: "text", required: s.ask, ...(s.ask ? { placeholder: s.text.slice(0, 120) } : { default: s.text }) });
    return `{{${name}}}`;
  };
  const middle = steps.map((s) => {
    const at = { label: s.name, role: s.role };
    if (s.kind === "press") return { action: "browser.click.v1", input: at, label: `Press ${s.name}`.slice(0, 60), ...(s.ask ? { ask: true } : {}) };
    return s.kind === "fill"
      ? { action: "browser.fill.v1", input: { ...at, text: value(s) }, label: `Fill in ${s.name}`.slice(0, 60) }
      : { action: "browser.select.v1", input: { ...at, values: [value(s)] }, label: `Choose in ${s.name}`.slice(0, 60) };
  });
  const all = [
    { action: "browser.navigate.v1", input: { url: pageAddress(page.url) }, label: `Open ${page.site}`.slice(0, 60) },
    ...middle,
    { action: "browser.read.v1", input: {}, label: "Read what the page says" },
  ];
  return {
    title: title.trim().slice(0, 80), description: `Made on a practice copy of ${page.site}. It works in the agent's own tab.`.slice(0, 300),
    icon: "globe", category: "browser", inputs, prompt: "", steps: all, apps: ["dev.mini.browser"], actions: [...new Set(all.map((s) => s.action))], mode: "full",
  };
}

/** Why the action can't be saved yet, or null. */
export function practiceProblem(title: string, steps: readonly Step[]): string | null {
  if (!steps.length) return "Use a field or a button on the copy to add a step.";
  if (!title.trim()) return "Give it a name.";
  if (steps.filter((s) => s.kind !== "press" && (s.ask || s.text.includes("{{"))).length > 8) return "A recipe can ask for at most 8 things.";
  return null;
}
