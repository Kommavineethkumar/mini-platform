// Approval of a shared record of an app made in Builder, person by person (docs/design/made-app-links.md): who was asked, who said
// what, whom it waits for, and whether the record was changed since somebody approved it. The words are the same in the line above the
// app (teamBar.ts), in Mini's window of a record and in what an app gets from `mini.links`. Nobody approves anything from here: the
// app's own code is in the same page, so an answer is given in Mini's own window, which `Answer…` opens. Pure: no DOM.
import { changedSince, type AskedPerson, type RecordApproval } from "@mini/types/recordLinks";
import { say } from "./teamSay";

export interface ApprovalLine { id: string; /** "Priya approved it". */ text: string; /** What they wrote, or that the record is another one now. */ more?: string; at?: number; /** It waits for the person reading. */ yours?: true }
type Me = { id: string };
type Values = Record<string, unknown>;

const first = (name: string): string => name.trim().split(/\s+/)[0] || say("A teammate");
/** "Kim", or "Kim Lee" where somebody else who was asked is a Kim too. */
const called = (p: AskedPerson, all: readonly AskedPerson[]): string => (all.some((o) => o.id !== p.id && first(o.name) === first(p.name)) ? p.name : first(p.name));

/** Whether the record waits for this person to say something. */
export const waitsFor = (a: RecordApproval | null, me: Me): boolean => a?.state === "asked" && !!a.people?.some((p) => p.id === me.id && !p.said);
/** Whether this person asked, and it still waits for somebody or somebody wants changes. */
export const askedBy = (a: RecordApproval | null, me: Me): boolean => !!a && a.state !== "approved" && !!me.id && a.from === me.id;

/** Everybody who was asked, one line each. None where an older Mini wrote it down, which keeps only the last word. */
export function approvalLines(a: RecordApproval, me: Me, value: Values): ApprovalLine[] {
  const all = a.people ?? [], moved = new Set(changedSince(a, value).map((p) => p.id));
  // Once one yes was enough, those who did not have to answer are left out.
  return all.filter((p) => p.said || !(a.any && a.state === "approved")).map((p) => {
    const you = p.id === me.id, who = called(p, all);
    if (!p.said) return { id: p.id, text: a.state !== "asked" ? say(you ? "You did not answer" : "{0} did not answer", who) : you ? say("It waits for your answer") : say("{0} has not answered yet", who), ...(waitsFor(a, me) && you ? { yours: true as const } : {}) };
    const more = p.said === "changes" ? p.note : moved.has(p.id) ? say("It was changed since.") : undefined;
    const did = p.said === "good" ? say(you ? "You approved it" : "{0} approved it", who) : say(you ? "You asked for changes" : "{0} asked for changes", who);
    return { id: p.id, text: p.via ? say("{0} with {1}", did, p.via) : did, ...(more ? { more } : {}), ...(p.at ? { at: p.at } : {}) };
  });
}

const ended = (text: string): string => (/[.!?…。！？।؟]$/.test(text) ? text : say("{0}.", text));
/** What was asked, above those lines: "Sara asked for approval: Is the price right? One yes is enough." Nothing once it is answered. */
export function askWords(a: RecordApproval, me: Me): string {
  if (a.state !== "asked") return "";
  const you = !!a.from && a.from === me.id, by = first(a.by), note = a.note && ended(a.note);
  const asked = you ? (note ? say("You asked for approval: {0}", note) : say("You asked for approval.")) : note ? say("{0} asked for approval: {1}", by, note) : say("{0} asked for approval.", by);
  return `${asked}${a.any ? ` ${say("One yes is enough.")}` : ""}`;
}
/** All of it in one line, for a list: "Priya approved it. Kim has not answered yet." */
export const approvalInShort = (a: RecordApproval, me: Me, value: Values): string => approvalLines(a, me, value).map((l) => `${ended(l.text)}${l.more ? ` ${ended(l.more)}` : ""}`).join(" ");

/** What an app gets of it with `mini.links`: names and words, and nothing of how Mini keeps it. */
export interface PageApproval {
  state: RecordApproval["state"]; by: string; to?: string[]; note?: string;
  /** Everyone who was asked. No `said`: not answered yet. */
  people?: { name: string; said?: "approved" | "changes"; note?: string }[];
  /** The same in Mini's own words, one line for each. */
  lines?: string[];
  /** It waits for the person using the app. */
  yours?: true;
  /** The record was changed since somebody approved it. */
  changed?: true;
}
export function pageApproval(a: RecordApproval, me: Me, value: Values): PageApproval {
  const { state, by, to, note, people } = a, lines = approvalLines(a, me, value), asked = askWords(a, me);
  return {
    state, by, ...(to ? { to } : {}), ...(note ? { note } : {}),
    ...(people ? { people: people.map((p) => ({ name: p.name, ...(p.said ? { said: p.said === "good" ? "approved" as const : "changes" as const } : {}), ...(p.note ? { note: p.note } : {}) })), lines: [...(asked ? [asked] : []), ...lines.map((l) => `${l.text}${l.more ? `: ${l.more}` : ""}`)] } : {}),
    ...(waitsFor(a, me) ? { yours: true as const } : {}), ...(changedSince(a, value).length ? { changed: true as const } : {}),
  };
}
