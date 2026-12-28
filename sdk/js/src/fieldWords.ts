// What a field of a made app's record is called and what it holds, in a few words: in the line above the app (teamBar.ts) and in Mini's
// inbox (ui/shell/src/state/recordFollowLogic.ts). Pure.
import { say } from "./teamSay";

/** "dueDate" as a person reads it: "Due date". */
export const fieldName = (name: string): string => { const w = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase(); return w.charAt(0).toUpperCase() + w.slice(1); };
export const short = (text: string, most: number): string => { const t = text.replace(/[\p{Cc}\s]+/gu, " ").trim(); return t.length > most ? `${t.slice(0, most - 1)}…` : t; };
/** A field's value in a few words, or "" where only its name says something: a file, long text, a record of another table. */
export function fieldValue(v: unknown, type: string): string {
  if (v === "" || v === null || v === undefined) return say("empty");
  if (typeof v === "boolean") return say(v ? "yes" : "no");
  if (typeof v === "number") return Number.isFinite(v) ? v.toLocaleString() : "";
  // A record of another app stands with the name it had when it was picked.
  if (type === "record" && typeof v === "object") return "name" in v && typeof v.name === "string" && v.name.trim() ? short(v.name, 40) : say("empty");
  if (typeof v !== "string" || type === "long" || type === "link" || type === "file") return "";
  if (type === "date" || type === "datetime") {
    // A day is that day everywhere, not a moment that can fall on the day before.
    const d = new Date(type === "date" && /^\d{4}-\d\d-\d\d$/.test(v) ? `${v}T00:00` : v);
    if (!Number.isNaN(d.getTime())) return d.toLocaleString([], { day: "numeric", month: "short", year: "numeric", ...(type === "datetime" ? { hour: "numeric", minute: "2-digit" } : {}) });
  }
  return short(v, 40);
}
