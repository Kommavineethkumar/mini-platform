// The teammates' names to choose from where an app made in Builder asks who has or did something (docs/design/builder-team-data.md).
// A name spelled as the person's own is how they are told, so it is offered instead of left to be typed right. What may be typed
// stays free: a customer or someone outside the team is written in the same box.
//
// It works in any made app without a word in its code: the box is known by the name of the field it is for.
import { plainName, type TableWords } from "./teamBar";

/** The words in a field's name that say it holds a person who does or did something. */
const WHO = new Set(["who", "by", "owner", "assignee", "assigned", "responsible", "lead", "reviewer", "approver", "reporter", "author", "teammate", "host"]);
const wordsOf = (name: string): string[] => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^\p{L}\p{N}]+/u);

type Rows = readonly { table: string; value: Record<string, unknown> }[];
/** Whether a box for this field takes a teammate's name: its name says so, or one stands in it already. */
export function asksWho(field: string, words: TableWords | undefined, rows: Rows, people: readonly { name: string }[]): boolean {
  const tables = Object.entries(words ?? {}).filter(([, w]) => w.title !== field && w.fields?.some((f) => f.name === field && f.type === "text"));
  if (!tables.length) return false;
  if (wordsOf(field).some((w) => WHO.has(w))) return true;
  const names = new Set(people.map((p) => plainName(p.name)));
  return rows.some((r) => tables.some(([t]) => t === r.table) && names.has(plainName(r.value[field])));
}

type Team = { state(): { using: string }; people(): readonly { name: string }[]; records(): Rows };
/** The teammates' names, in order, for a field that takes one while the records are shared. Else none. */
export function namesFor(team: Team, words: TableWords | undefined, field: string): string[] {
  const people = team.state().using === "team" ? team.people() : [];
  if (!people.length || !asksWho(field, words, team.records(), people)) return [];
  return [...new Set(people.map((p) => p.name.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

/** Puts the names under a box as the person comes to it, while the records are shared. */
export function offerNames(doc: Document, team: Team, words: TableWords | undefined): void {
  const list = doc.createElement("datalist");
  list.id = "mini-teammates";
  doc.addEventListener("focusin", (e) => {
    const box = e.target as HTMLInputElement | null;
    if (box?.tagName !== "INPUT" || box.type !== "text") return;
    const ours = box.getAttribute("list") === list.id;
    // An app that has its own list for the box keeps it.
    if (box.hasAttribute("list") && !ours) return;
    const names = namesFor(team, words, box.name);
    if (!names.length) { if (ours) box.removeAttribute("list"); return; }
    list.replaceChildren(...names.map((name) => { const o = doc.createElement("option"); o.value = name; return o; }));
    // The app may draw its whole page again, and the list with it.
    if (!list.isConnected) doc.body.append(list);
    box.setAttribute("list", list.id);
  });
}
