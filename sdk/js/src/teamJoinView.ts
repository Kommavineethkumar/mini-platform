// What the line above an app says of changes made with no connection: which ones wait, how it went when the connection is back, and
// what two people both changed (docs/design/builder-team-data.md). Plain data for `barView` (teamBar.ts), which draws it.
import type { BarView, NewsRow } from "./teamBar";
import type { TeamClash } from "./teamJoin";
import type { RecordValue, TeamRecords, TeamState, TeamWaiting } from "./teamRecords";

/** The words of the app, as the line says them everywhere else. */
export interface JoinWords {
  title(table: string, value: RecordValue): string;
  /** "Due date" for "dueDate". */
  field(name: string): string;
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

const n = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;
const quote = (s: string) => (s === "" ? "empty" : s);

/** One change that waits: "You changed Acme", with a way to take it back. */
export function waitingRow(w: TeamWaiting, team: Team, words: JoinWords, readOnly: boolean): NewsRow {
  const text = `You ${w.what} ${words.title(w.table, w.value)}`, more = w.what === "changed" ? words.changes(w) : "";
  return { key: `${w.table}/${w.id}`, text, when: words.when(w.at), ...(more ? { more } : {}), ...(readOnly ? {} : { act: { label: "Take back", about: text, run: () => team.takeBack(w.table, w.id) } }) };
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
  const title = words.title(c.table, c.value), who = words.first(c.by) || "Someone", theirs = c.by ? `${who}'s` : "theirs";
  const acts = (...all: [string, "mine" | "both" | "theirs"][]): Pick<NewsRow, "act" | "acts"> => {
    const [act, ...acts] = all.filter(([, keep]) => !readOnly || keep === "theirs").map(([label, keep]): Act => ({ label, about: c.field && !several ? `${words.field(c.field)} of ${title}` : title, run: () => team.settleClash(several ? of.map((x) => x.key) : c.key, keep) }));
    return { ...(act ? { act } : {}), ...(acts.length ? { acts } : {}) };
  };
  const row = { key: c.key, when: "" }, names = (c.changed ?? []).slice(0, 3).map((f) => words.field(f)).join(", ");
  if (c.kind === "gone") return { ...row, text: `${who} removed ${title}, and you changed it`, ...(names ? { more: `You changed: ${names}` } : {}), ...acts(["Bring it back", "mine"], ["Leave it removed", "theirs"]) };
  if (c.kind === "removed") return { ...row, text: `You removed ${title}, and ${who} changed it`, ...(names ? { more: `${who} changed: ${names}` } : {}), ...acts(["Keep it", "theirs"], ["Remove it anyway", "mine"]) };
  if (several) {
    const all = (v: (x: TeamClash) => unknown) => of.map((x) => `${words.field(x.field ?? "")}: ${quote(words.value(x.table, x.field ?? "", v(x)))}`).join(" · ");
    return { ...row, text: title, more: `You: ${all((x) => x.mine)}\n${who}: ${all((x) => x.theirs)}`, ...acts(["Use mine", "mine"], [`Keep ${theirs}`, "theirs"]) };
  }
  const field = c.field ?? "", said = (v: unknown) => quote(words.value(c.table, field, v)), both = !c.one && words.long(c.table, field) && typeof c.mine === "string" && typeof c.theirs === "string" && !!c.mine.trim() && !!c.theirs.trim();
  return { ...row, text: `${words.field(field)} of ${title}`, more: `You: ${said(c.mine)}\n${who}: ${said(c.theirs)}`, ...acts(...(both ? [["Keep both", "both"] as [string, "both"]] : []), ["Use mine", "mine"], [`Keep ${theirs}`, "theirs"]) };
}

/** Two people changed the same thing: the line asks, and says that nothing is lost meanwhile. */
export function clashLine(clashes: readonly TeamClash[], team: Team, words: JoinWords): Omit<BarView, "icon"> | null {
  const [first] = clashes;
  if (!first) return null;
  const who = [...new Set(clashes.map((c) => words.first(c.by) || "someone"))], count = together(clashes, words).length, one = count === 1, by = who.length === 1 ? (who[0] ?? "") : "others";
  return {
    text: one ? `You and ${by} both changed ${words.title(first.table, first.value)}.` : `You and ${by} changed ${count} of the same things.`,
    more: `What ${who.length === 1 && first.by ? by : "they"} did is kept until you choose.`,
    choices: [
      { label: "Choose", primary: true, go: "clash" },
      { label: one ? "Leave it" : "Leave them all", run: async () => { for (const c of clashes) await team.settleClash(c.key, "theirs"); } },
    ],
  };
}

/** What the line at rest says of the connection, or nothing. */
export function connectionWords(s: TeamState): string | undefined {
  const { waiting = 0, back } = s;
  if (s.offline) return waiting ? `You are offline. ${n(waiting, "change")} ${waiting === 1 ? "waits and is" : "wait and are"} sent when you are back.` : "You are offline. Changes are sent when you are back.";
  if (!back) return undefined;
  const sent = back.sent ? `${n(back.sent, "change")} ${back.sent === 1 ? "was" : "were"} sent` : "", came = back.came ? `${back.came} from others came in` : "";
  return `You are back. ${[sent, came].filter(Boolean).join(", and ")}.`;
}
