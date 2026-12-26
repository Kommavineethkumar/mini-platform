// What a check-in says, without what it does not: this app writes "None" for a box that was left empty, which its readers need and
// a person does not. Pure.
import { healthLabel, WITH_ANSWERS, type Update } from "./core";
import { writtenParts } from "./checkinBody";
import { dateWords, localDay } from "./days";
import { timeAgo } from "./recent";

/** Whether a part holds only the word this app writes for an empty box. "Nothing" was somebody's own answer, and stays. */
export const leftEmpty = (part: string): boolean => part.trim() === "None" || !part.trim();

/** A check-in as text to paste in a message: its headings without their marks, the empty parts left out. One of another shape is as it was. */
export function plainCheckin(u: Pick<Update, "body" | "health">): string {
  if (!writtenParts(u.body)) return u.body;
  const pieces = u.body.replace(/\r\n?/g, "\n").trim().split(/^## (.*)$/m), said: string[] = u.health === "on_track" ? [] : [healthLabel(u.health)];
  if (pieces[0]?.trim() && pieces[0].trim() !== WITH_ANSWERS) said.push(pieces[0].trim());
  for (let i = 1; i < pieces.length; i += 2) if (!leftEmpty(pieces[i + 1] ?? "")) said.push(`${pieces[i]?.trim()}\n${pieces[i + 1]?.trim()}`);
  return said.join("\n\n") || u.body;
}

/** The heads of one's own check-ins, which are read as a diary: the day by its name, and how long ago that was. Today's has the time alone. */
export function diaryWords(at: number, now = Date.now()): { day: string; ago: string } {
  const days = localDay(now) - localDay(at);
  if (days <= 0) return { day: timeAgo(at, now), ago: "" };
  const weekday = new Date(at).toLocaleDateString(undefined, { weekday: "long" });
  return { day: `${weekday}, ${dateWords(at, now)}`, ago: days === 1 ? "Yesterday" : days < 7 ? timeAgo(at, now) : "" };
}
