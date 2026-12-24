// Ready-made apps: the six things Start shows pictures of (examples.ts WORK_STARTERS), each as a whole app that works without a
// model. They are one page (templates/ready/records.html.tpl), a list a person can search, add to, change and tick off, told apart
// by what each keeps. Made this way an app is like any other in Builder: it opens beside the chat, can be added to Mini, and can
// be changed in words once there is a model. Loaded when one is pressed.
import page from "../templates/ready/records.html.tpl?raw";
import type { AppHeader } from "./app/format";
import { commit, withApp } from "./app/history";
import { DEFAULT_STYLE, applyStyle, type Style } from "./app/look";
import type { StarterPictureName } from "./examples";
import type { Draft } from "./types";

type FieldType = "text" | "long" | "date" | "choice";
interface ReadyField { key: string; label: string; type: FieldType; options?: readonly string[] }
export interface ReadyMade {
  name: string;
  description: string;
  icon: string;
  accent: Style["accent"];
  /** The table and what one record is called ("project"). */
  table: string;
  one: string;
  /** The main button; "Add a <one>" when left out. */
  add?: string;
  /** The first field is the record's name, and is required. */
  fields: readonly ReadyField[];
  status: string;
  /** The states that count as finished, the one a tick gives first. */
  done: readonly string[];
  doneVerb: string;
  due?: string;
  /** The fields under a record's name. */
  show: readonly string[];
  tabs: readonly (readonly ["open" | "done" | "all", string])[];
  widget: string;
  emptyTitle: string;
  emptyHelp: string;
  /** Shown until the person adds one of their own, never saved. */
  examples: readonly { values: Readonly<Record<string, string>>; inDays?: number }[];
}

const NOTES: ReadyField = { key: "notes", label: "Notes", type: "long" };

export const READY_MADE: Readonly<Record<StarterPictureName, ReadyMade>> = {
  tracker: {
    name: "Project tracker", description: "Projects with who has them, where they stand and when they are due.", icon: "chart", accent: "blue",
    table: "projects", one: "project", status: "status", done: ["Done"], doneVerb: "Finish", due: "due", show: ["owner", "notes"],
    fields: [{ key: "name", label: "Project", type: "text" }, { key: "owner", label: "Who has it", type: "text" }, { key: "status", label: "Status", type: "choice", options: ["Next", "Under way", "Waiting", "Done"] }, { key: "due", label: "Due", type: "date" }, NOTES],
    tabs: [["open", "Open"], ["done", "Done"], ["all", "All"]], widget: "Open projects", emptyTitle: "No open projects", emptyHelp: "Add one with who has it and when it is due.",
    examples: [{ values: { name: "New website pages", owner: "Priya", status: "Under way", notes: "Copy is with design" }, inDays: 3 }, { values: { name: "Supplier review", owner: "Marcus", status: "Next" }, inDays: 9 }, { values: { name: "Office move plan", owner: "Ines", status: "Waiting", notes: "Waiting on the lease" }, inDays: -2 }],
  },
  desk: {
    name: "Request desk", description: "Requests with who asked, who is on it and how urgent each one is.", icon: "support", accent: "teal",
    table: "requests", one: "request", status: "status", done: ["Done"], doneVerb: "Finish", due: "due", show: ["asked", "who", "urgency"],
    fields: [{ key: "need", label: "What is needed", type: "text" }, { key: "asked", label: "Who asked", type: "text" }, { key: "who", label: "Who is on it", type: "text" }, { key: "urgency", label: "How urgent", type: "choice", options: ["Normal", "Urgent", "Can wait"] }, { key: "status", label: "Status", type: "choice", options: ["New", "Under way", "Done"] }, { key: "due", label: "Due", type: "date" }, NOTES],
    tabs: [["open", "Open"], ["done", "Done"], ["all", "All"]], widget: "Open requests", emptyTitle: "No open requests", emptyHelp: "Add what is needed and who asked for it.",
    examples: [{ values: { need: "Access to the shared drive", asked: "Tomas", who: "Lena", urgency: "Urgent", status: "Under way" }, inDays: 0 }, { values: { need: "A second screen", asked: "Aisha", urgency: "Normal", status: "New" }, inDays: 5 }],
  },
  leave: {
    name: "Team leave", description: "Who is away and when, and whether it is agreed.", icon: "cal", accent: "teal",
    table: "leave", one: "time off", add: "Add time off", status: "status", done: ["Over"], doneVerb: "Mark as over", due: "from", show: ["until", "kind", "notes"],
    fields: [{ key: "who", label: "Who", type: "text" }, { key: "from", label: "First day", type: "date" }, { key: "until", label: "Last day", type: "date" }, { key: "kind", label: "Kind", type: "choice", options: ["Holiday", "Sick", "Other"] }, { key: "status", label: "Status", type: "choice", options: ["Asked", "Agreed", "Over"] }, NOTES],
    tabs: [["open", "Coming up"], ["done", "Over"], ["all", "All"]], widget: "Time off", emptyTitle: "Nobody is away", emptyHelp: "Add who is away with the first and last day.",
    examples: [{ values: { who: "Sofia", kind: "Holiday", status: "Agreed" }, inDays: 4 }, { values: { who: "Daniel", kind: "Holiday", status: "Asked", notes: "Two weeks" }, inDays: 21 }],
  },
  follow: {
    name: "Meeting follow-ups", description: "What was agreed, who does it and by when.", icon: "check", accent: "blue",
    table: "follow_ups", one: "follow-up", status: "status", done: ["Done"], doneVerb: "Finish", due: "due", show: ["who", "meeting"],
    fields: [{ key: "what", label: "What was agreed", type: "text" }, { key: "who", label: "Who does it", type: "text" }, { key: "meeting", label: "Meeting", type: "text" }, { key: "due", label: "By when", type: "date" }, { key: "status", label: "Status", type: "choice", options: ["Open", "Done"] }, NOTES],
    tabs: [["open", "Open"], ["done", "Done"], ["all", "All"]], widget: "Open follow-ups", emptyTitle: "Nothing is open", emptyHelp: "Add what was agreed, who does it and by when.",
    examples: [{ values: { what: "Send the new price list", who: "Marcus", meeting: "Sales weekly" }, inDays: 1 }, { values: { what: "Book the room for March", who: "Aisha", meeting: "Planning" }, inDays: 6 }],
  },
  customers: {
    name: "Customer list", description: "The people you work with, where each one stands and who to contact next.", icon: "users", accent: "rust",
    table: "customers", one: "customer", status: "stage", done: ["Closed"], doneVerb: "Close", due: "next", show: ["company", "contact"],
    fields: [{ key: "name", label: "Name", type: "text" }, { key: "company", label: "Company", type: "text" }, { key: "contact", label: "Email or phone", type: "text" }, { key: "stage", label: "Stage", type: "choice", options: ["New", "Talking", "Customer", "Closed"] }, { key: "next", label: "Contact next on", type: "date" }, NOTES],
    tabs: [["open", "Current"], ["done", "Closed"], ["all", "All"]], widget: "Contact next", emptyTitle: "No customers yet", emptyHelp: "Add someone with the day to contact them next.",
    examples: [{ values: { name: "Hanna Lind", company: "Birch Dental", stage: "Talking", notes: "Wants a quote for two rooms" }, inDays: 2 }, { values: { name: "Omar Reyes", company: "Reyes Flooring", stage: "Customer" }, inDays: 14 }],
  },
  decisions: {
    name: "Decision log", description: "Decisions with their reasons, and when to look at each one again.", icon: "book", accent: "red",
    table: "decisions", one: "decision", status: "status", done: ["Replaced"], doneVerb: "Mark as replaced", due: "again", show: ["reason", "who"],
    fields: [{ key: "what", label: "What was decided", type: "text" }, { key: "reason", label: "Why", type: "long" }, { key: "who", label: "Who decided", type: "text" }, { key: "status", label: "Status", type: "choice", options: ["Decided", "Trying it", "Replaced"] }, { key: "again", label: "Look at it again on", type: "date" }, NOTES],
    tabs: [["open", "In force"], ["done", "Replaced"], ["all", "All"]], widget: "Look at again", emptyTitle: "No decisions yet", emptyHelp: "Add what was decided and why.",
    examples: [{ values: { what: "Meet on Tuesdays, not Mondays", reason: "Half the team travels on Mondays", who: "Ines", status: "Trying it" }, inDays: 28 }, { values: { what: "One shared inbox for suppliers", reason: "Two people answered the same mail", who: "Priya", status: "Decided" }, inDays: 60 }],
  },
};

const tableSpec = (r: ReadyMade) => ({
  [r.table]: { one: r.one, title: r.fields[0]?.key, fields: Object.fromEntries(r.fields.map((f, i) => [f.key, f.type === "choice" ? `choice: ${(f.options ?? []).join(" | ")}` : i === 0 ? `${f.type}!` : f.type])) },
});
/** JSON inside a script: a `<` can never end it. */
const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export function readyMadeHtml(r: ReadyMade): string {
  const { name: _n, description: _d, icon: _i, accent: _a, ...app } = r;
  const parts: Record<string, string> = {
    __NAME__: r.name, __TABLES__: json(tableSpec(r)),
    __APP__: json({ ...app, add: r.add ?? `Add a ${r.one}`, title: r.fields[0]?.key, first: r.fields.find((f) => f.key === r.status)?.options?.[0] }),
  };
  return applyStyle(page.replace(/__(?:NAME|TABLES|APP)__/g, (m) => parts[m] ?? m), { ...DEFAULT_STYLE, accent: r.accent });
}

export const readyMadeHeader = (r: ReadyMade): AppHeader => ({ name: r.name, description: r.description, icon: r.icon, permissions: ["storage.kv"] });

/** The app on a new project (`fresh`, from the store), as its first version. */
export async function readyMadeDraft(which: StarterPictureName, fresh: Draft): Promise<Draft> {
  const r = READY_MADE[which];
  const app = await commit(undefined, { html: readyMadeHtml(r), header: readyMadeHeader(r), ask: `Start from the ready-made app: ${r.name}`, say: "This is a ready-made app. It shows examples until you add your own. Publish puts it in Mini.", status: "done" });
  return { ...withApp(fresh, app), name: r.name, description: r.description };
}
