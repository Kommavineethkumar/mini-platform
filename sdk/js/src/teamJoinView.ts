// What the line above an app says of changes made with no connection: which ones wait, how it went when the connection is back, and
// what two people both changed (docs/design/builder-team-data.md). Plain data for `barView` (teamBar.ts), which draws it.
import type { BarView, NewsRow } from "./teamBar";
import type { TeamClash } from "./teamJoin";
import type { RecordValue, TeamRecords, TeamState, TeamWaiting } from "./teamRecords";
import { foreign, say } from "./teamSay";

/** The words of the app, as the line says them everywhere else. */
export interface JoinWords {
  title(table: string, value: RecordValue): string;
  /** "Due date" for "dueDate". */
  field(name: string, table: string): string;
  /** A field's value in a few words, or "" where only its name says something. */
  value(table: string, name: string, v: unknown): string;
  /** The fields that are other than they were: "Status: Done". */
  changes(w: TeamWaiting): string;
  /** Long text, which can hold what both of them wrote. */
  long(table: string, name: string): boolean;
  when(at: number): string;
  first(name: string): string;
}
type Team = Pick<TeamRecords, "takeBack" | "clashes" | "settleClash">;
type Act = NonNullable<NewsRow["act"]>;

const quote = (s: string) => s || say("empty");
/** "Status of Acme". */
const fieldIn = (field: string, title: string) => (foreign() ? `${title}: ${field}` : `${field} of ${title}`);

/** One change that waits: "You changed Acme", with a way to take it back. */
export function waitingRow(w: TeamWaiting, team: Team, words: JoinWords, readOnly: boolean): NewsRow {
  const text = say(w.what === "added" ? "You added {0}" : w.what === "removed" ? "You removed {0}" : "You changed {0}", words.title(w.table, w.value)), more = w.what === "changed" ? words.changes(w) : "";
  return { key: `${w.table}/${w.id}`, text, when: words.when(w.at), ...(more ? { more } : {}), ...(readOnly ? {} : { act: { label: say("Take back"), about: text, run: () => team.takeBack(w.table, w.id) } }) };
}

/**
 * What is asked in one go. The fields of one record belong together: "Approved" by one of them under the name of the other is what neither
 * of them said. Long text stands by itself, since both of it can be kept.
 */
export function together(clashes: readonly TeamClash[], words: Pick<JoinWords, "long">): TeamClash[][] {
  const out = new Map<string, TeamClash[]>();
  for (const c of clashes) {
    const k = c.field !== undefined && !words.long(c.table, c.field) ? `${c.table}/${c.id}/` : c.key;
    out.set(k, [...(out.get(k) ?? []), c]);
  }
  return [...out.values()];
}

/** One question: what each of them made of it, and a button for each answer. */
export function clashRow(of: readonly TeamClash[], team: Team, words: JoinWords, readOnly: boolean): NewsRow | null {
  const [c] = of, several = of.length > 1;
  if (!c) return null;
  const title = words.title(c.table, c.value), who = words.first(c.by) || say("Someone"), mine = say("Use mine"), theirs = c.by ? say("Keep {0}'s", who) : say("Keep theirs"), you = say("You");
  const acts = (...all: [string, "mine" | "both" | "theirs"][]): Pick<NewsRow, "act" | "acts"> => {
    const [act, ...acts] = all.filter(([, keep]) => !readOnly || keep === "theirs").map(([label, keep]): Act => ({ label, about: c.field && !several ? fieldIn(words.field(c.field, c.table), title) : title, run: () => team.settleClash(several ? of.map((x) => x.key) : c.key, keep) }));
    return { ...(act ? { act } : {}), ...(acts.length ? { acts } : {}) };
  };
  const row = { key: c.key, when: "" }, names = (c.changed ?? []).slice(0, 3).map((f) => words.field(f, c.table)).join(", ");
  if (c.kind === "gone") return { ...row, text: say("{0} removed {1}, and you changed it", who, title), ...(names ? { more: say("You changed: {0}", names) } : {}), ...acts([say("Bring it back"), "mine"], [say("Leave it removed"), "theirs"]) };
  if (c.kind === "removed") return { ...row, text: say("You removed {0}, and {1} changed it", title, who), ...(names ? { more: say("{0} changed: {1}", who, names) } : {}), ...acts([say("Keep it"), "theirs"], [say("Remove it anyway"), "mine"]) };
  if (several) {
    const all = (v: (x: TeamClash) => unknown) => of.map((x) => `${words.field(x.field ?? "", x.table)}: ${quote(words.value(x.table, x.field ?? "", v(x)))}`).join(" · ");
    return { ...row, text: title, more: `${you}: ${all((x) => x.mine)}\n${who}: ${all((x) => x.theirs)}`, ...acts([mine, "mine"], [theirs, "theirs"]) };
  }
  const field = c.field ?? "", said = (v: unknown) => quote(words.value(c.table, field, v)), both = !c.one && words.long(c.table, field) && typeof c.mine === "string" && typeof c.theirs === "string" && !!c.mine.trim() && !!c.theirs.trim();
  return { ...row, text: fieldIn(words.field(field, c.table), title), more: `${you}: ${said(c.mine)}\n${who}: ${said(c.theirs)}`, ...acts(...(both ? [[say("Keep both"), "both"] as [string, "both"]] : []), [mine, "mine"], [theirs, "theirs"]) };
}

/** Two people changed the same thing: the line asks, and says that nothing is lost meanwhile. */
export function clashLine(clashes: readonly TeamClash[], team: Team, words: JoinWords): Omit<BarView, "icon"> | null {
  const [first] = clashes;
  if (!first) return null;
  const who = [...new Set(clashes.map((c) => words.first(c.by) || say("someone")))], count = together(clashes, words).length, one = count === 1, by = who.length === 1 ? (who[0] ?? "") : say("others");
  return {
    text: one ? say("You and {0} both changed {1}.", by, words.title(first.table, first.value)) : say("You and {0} changed {1} of the same things.", by, count),
    more: who.length === 1 && first.by ? say("What {0} did is kept until you choose.", by) : say("What they did is kept until you choose."),
    choices: [
      { label: say("Choose"), primary: true, go: "clash" },
      { label: say(one ? "Leave it" : "Leave them all"), run: async () => { for (const c of clashes) await team.settleClash(c.key, "theirs"); } },
    ],
  };
}

/** What the line at rest says of the connection, or nothing. */
export function connectionWords(s: TeamState): string | undefined {
  const { waiting = 0, back } = s;
  if (s.offline) return waiting ? say(waiting === 1 ? "You are offline. 1 change waits and is sent when you are back." : "You are offline. {0} changes wait and are sent when you are back.", waiting) : say("You are offline. Changes are sent when you are back.");
  if (!back) return undefined;
  const sent = back.sent ? say(back.sent === 1 ? "1 change was sent" : "{0} changes were sent", back.sent) : "", came = back.came ? say("{0} from others came in", back.came) : "";
  return say("You are back. {0}.", sent && came ? say("{0}, and {1}", sent, came) : sent || came);
}
