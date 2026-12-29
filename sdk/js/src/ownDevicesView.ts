// What the line above an app says of a person's own records on their other computers (docs/design/builder-own-devices.md): the
// offer, the question on a second computer, and what two of their computers both changed. Plain data for `barView` (teamBar.ts).
import type { OwnClash, OwnDevices } from "./ownDevices";
import type { BarView, NewsRow } from "./teamBar";
import type { JoinWords } from "./teamJoinView";

/** What the page knows of the app beside the records themselves. `files`: its records hold pictures or files. */
export interface BarDevices { own: OwnDevices; files: boolean }
type Choice = BarView["choices"][number];

const n = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;
const VIEWS = "s:app:views:", TEMPLATES = "s:app:starts:";
const thing = (c: OwnClash, words: JoinWords) => (c.table ? words.title(c.table, c.value) : c.id.startsWith(VIEWS) ? "a saved view" : c.id.startsWith(TEMPLATES) ? "a template" : "the layout or a setting");

/** One question: what this computer made of it and what the other one did, with a button for each. */
function clashRow(c: OwnClash, own: OwnDevices, words: JoinWords): NewsRow {
  const field = c.field ?? "", said = (v: unknown) => words.value(c.table, field, v) || "empty", title = thing(c, words);
  const text = c.table ? `${words.field(field)} of ${title}` : title.charAt(0).toUpperCase() + title.slice(1);
  const act = (label: string, keep: "mine" | "theirs") => ({ label, about: text, run: () => own.settle(c.key, keep) });
  return {
    key: c.key, text, when: words.when(c.at),
    more: c.table ? `This computer: ${said(c.mine)}\nOther computer: ${said(c.theirs)}` : "You changed it on both computers.",
    act: act("Use this computer's", "mine"), acts: [act("Keep the other's", "theirs")],
  };
}

/** What is said and asked before the line at rest, also while the app uses shared records: nothing a person did goes without a word. */
export function devicesNews(d: BarDevices | undefined, words: JoinWords): Omit<BarView, "icon"> | null {
  const s = d?.own.state();
  if (!d || !s) return null;
  if (s.notice) return { text: s.notice, choices: [{ label: "Got it", run: async () => d.own.dismiss() }] };
  const clashes = d.own.clashes(), [first] = clashes;
  if (!first) return null;
  const things = new Set(clashes.map((c) => `${c.table}/${c.id}`)).size;
  return {
    text: things === 1 ? `You changed ${thing(first, words)} on two computers.` : `You changed ${things} of the same things on two computers.`,
    more: "What the other computer has shows here. What you did on this one is kept until you choose.",
    choices: [
      { label: "Choose", primary: true, go: "devicesClash" },
      { label: things === 1 ? "Leave it" : "Leave them all", run: async () => { for (const c of clashes) await d.own.settle(c.key, "theirs"); } },
    ],
  };
}
export const devicesClashes = (d: BarDevices, words: JoinWords): NewsRow[] => d.own.clashes().map((c) => clashRow(c, d.own, words));

/** What goes beside "Only you can see these records": where else they are, and the way to it. */
export function devicesAtRest(d: BarDevices | undefined): { more?: string; choices: Choice[] } {
  const s = d?.own.state();
  if (!s || s.at === "none") return { choices: [] };
  if (s.at !== "on") return { choices: s.offline ? [] : [{ label: "Use on my other computers", go: "devices" }] };
  const more = s.problem ?? (s.offline ? "You are offline. What you change goes to your other computers when you are back." : "They are on your other computers too.");
  return { more, choices: [{ label: "My computers", go: "devices" }] };
}

/** The question a second computer asks by itself: both have records, so only the person can say whether they belong together. */
export function devicesAsked(d: BarDevices | undefined, mine: number): Omit<BarView, "icon"> | null {
  if (d?.own.state().at !== "asked") return null;
  return {
    text: "You use this app's records on another computer too.",
    more: `This computer has ${mine ? n(mine, "record") : "records"} of its own. Add it, and each computer has all of them.`,
    choices: [{ label: "Add this computer", primary: true, run: () => d.own.start() }, { label: "Not now", run: () => d.own.leave() }],
  };
}

export function devicesPanel(d: BarDevices | undefined, mine: number, workspace: string): Omit<BarView, "icon"> | null {
  const s = d?.own.state(), close: Choice = { label: "Close", go: "none" }, stay = d?.files ? " Pictures and files stay on the computer you added them on." : "";
  if (!d || !s || s.at === "none") return null;
  if (s.at === "asked") return devicesAsked(d, mine);
  if (s.at === "off") return {
    text: "Use this app's records on your other computers?",
    more: `A copy of ${mine ? `your ${n(mine, "record")}, ` : "your records, "}saved views, templates and layout goes to ${workspace}, where only you can see it.${stay}`,
    choices: [{ label: "Use on my other computers", primary: true, run: () => d.own.start() }, { label: "Cancel", go: "none" }],
  };
  return {
    text: s.busy ? "Bringing your records up to date…" : "Your records, saved views, templates and layout are the same on your computers.",
    more: `${s.problem ? `${s.problem} ` : ""}${s.large ? `${n(s.large, "item")} ${s.large === 1 ? "is" : "are"} too large to go along and stay${s.large === 1 ? "s" : ""} here. ` : ""}Open this app on another computer to find them there. Only you can see them.${stay}`,
    choices: [
      { label: "Stop on this computer", run: () => d.own.leave() },
      { label: "Stop everywhere and delete the copy", danger: true, run: () => d.own.stop() },
      close,
    ],
  };
}
