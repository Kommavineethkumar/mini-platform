// What the line above an app says of a person's own records on their other computers (docs/design/builder-own-devices.md): the
// offer, the question on a second computer, and what two of their computers both changed. Plain data for `barView` (teamBar.ts).
import type { OwnClash, OwnDevices } from "./ownDevices";
import type { BarView, NewsRow } from "./teamBar";
import type { JoinWords } from "./teamJoinView";
import { foreign, say, why } from "./teamSay";

/** What the page knows of the app beside the records themselves. `files`: its records hold pictures or files. */
export interface BarDevices { own: OwnDevices; files: boolean }
type Choice = BarView["choices"][number];

const VIEWS = "s:app:views:", TEMPLATES = "s:app:starts:";
const thing = (c: OwnClash, words: JoinWords) => (c.table ? words.title(c.table, c.value) : c.id.startsWith(VIEWS) ? say("a saved view") : c.id.startsWith(TEMPLATES) ? say("a template") : say("the layout or a setting"));

/** One question: what this computer made of it and what the other one did, with a button for each. */
function clashRow(c: OwnClash, own: OwnDevices, words: JoinWords): NewsRow {
  const field = c.field ?? "", said = (v: unknown) => words.value(c.table, field, v) || say("empty"), title = thing(c, words);
  const text = c.table ? foreign() ? `${title}: ${words.field(field, c.table)}` : `${words.field(field, c.table)} of ${title}` : title.charAt(0).toUpperCase() + title.slice(1);
  const act = (label: string, keep: "mine" | "theirs") => ({ label, about: text, run: () => own.settle(c.key, keep) });
  return {
    key: c.key, text, when: words.when(c.at),
    more: c.table ? `${say("This computer: {0}", said(c.mine))}\n${say("Other computer: {0}", said(c.theirs))}` : say("You changed it on both computers."),
    act: act(say("Use this computer's"), "mine"), acts: [act(say("Keep the other's"), "theirs")],
  };
}

/** What is said and asked before the line at rest, also while the app uses shared records: nothing a person did goes without a word. */
export function devicesNews(d: BarDevices | undefined, words: JoinWords): Omit<BarView, "icon"> | null {
  const s = d?.own.state();
  if (!d || !s) return null;
  if (s.notice) return { text: why(s.notice), choices: [{ label: say("Got it"), run: async () => d.own.dismiss() }] };
  const clashes = d.own.clashes(), [first] = clashes;
  if (!first) return null;
  const things = new Set(clashes.map((c) => `${c.table}/${c.id}`)).size;
  return {
    text: things === 1 ? say("You changed {0} on two computers.", thing(first, words)) : say("You changed {0} of the same things on two computers.", things),
    more: say("What the other computer has shows here. What you did on this one is kept until you choose."),
    choices: [
      { label: say("Choose"), primary: true, go: "devicesClash" },
      { label: say(things === 1 ? "Leave it" : "Leave them all"), run: async () => { for (const c of clashes) await d.own.settle(c.key, "theirs"); } },
    ],
  };
}
export const devicesClashes = (d: BarDevices, words: JoinWords): NewsRow[] => d.own.clashes().map((c) => clashRow(c, d.own, words));

/** What goes beside "Only you can see these records": where else they are, and the way to it. */
export function devicesAtRest(d: BarDevices | undefined): { more?: string; choices: Choice[] } {
  const s = d?.own.state();
  if (!s || s.at === "none") return { choices: [] };
  if (s.at !== "on") return { choices: s.offline ? [] : [{ label: say("Use on my other computers"), go: "devices" }] };
  const more = s.problem ? why(s.problem) : say(s.offline ? "You are offline. What you change goes to your other computers when you are back." : "They are on your other computers too.");
  return { more, choices: [{ label: say("My computers"), go: "devices" }] };
}

/** The question a second computer asks by itself: both have records, so only the person can say whether they belong together. */
export function devicesAsked(d: BarDevices | undefined, mine: number): Omit<BarView, "icon"> | null {
  if (d?.own.state().at !== "asked") return null;
  return {
    text: say("You use this app's records on another computer too."),
    more: say(!mine ? "This computer has records of its own. Add it, and each computer has all of them." : mine === 1 ? "This computer has 1 record of its own. Add it, and each computer has all of them." : "This computer has {0} records of its own. Add it, and each computer has all of them.", mine),
    choices: [{ label: say("Add this computer"), primary: true, run: () => d.own.start() }, { label: say("Not now"), run: () => d.own.leave() }],
  };
}

export function devicesPanel(d: BarDevices | undefined, mine: number, workspace: string): Omit<BarView, "icon"> | null {
  const s = d?.own.state(), close: Choice = { label: say("Close"), go: "none" }, stay = d?.files ? ` ${say("Pictures and files stay on the computer you added them on.")}` : "";
  if (!d || !s || s.at === "none") return null;
  if (s.at === "asked") return devicesAsked(d, mine);
  if (s.at === "off") return {
    text: say("Use this app's records on your other computers?"),
    more: `${say(!mine ? "A copy of your records, saved views and layout goes to {0}, where only you can see it." : mine === 1 ? "A copy of your 1 record, saved views and layout goes to {0}, where only you can see it." : "A copy of your {1} records, saved views and layout goes to {0}, where only you can see it.", workspace, mine)}${stay}`,
    choices: [{ label: say("Use on my other computers"), primary: true, run: () => d.own.start() }, { label: say("Cancel"), go: "none" }],
  };
  return {
    text: say(s.busy ? "Bringing your records up to date…" : "Your records, saved views and layout are the same on your computers."),
    more: `${s.problem ? `${why(s.problem)} ` : ""}${s.large ? `${say(s.large === 1 ? "1 record is too large to go along and stays here." : "{0} records are too large to go along and stay here.", s.large)} ` : ""}${say("Open this app on another computer to find them there. Only you can see them.")}${stay}`,
    choices: [
      { label: say("Stop on this computer"), run: () => d.own.leave() },
      { label: say("Stop everywhere and delete the copy"), danger: true, run: () => d.own.stop() },
      close,
    ],
  };
}
