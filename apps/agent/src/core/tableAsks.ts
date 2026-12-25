// When a run may ask Tables what is in a CSV or Excel file. The person decided it in these words: "Yes, when I ask" (24 December
// 2026). So: only the run of a message they sent in this app's own chat, by typing it, editing it or sending it again; only the file
// their words name, or one they said yes to on a card; and never a run that anything else started. Tables holds to it as well: it
// answers nothing without `asked`, which only the platform below puts in, and only for the call this loop marks. Pure.
import type { ActionInfo, Conversation, ModelMessage, Run, RunOptions } from "./types";

export const TABLES_APP = "dev.mini.tables";
const LOOK = "tables.look.v1", ANSWER = "tables.answer.v1";
export const TABLE_READS: ReadonlySet<string> = new Set([LOOK, ANSWER]);
export const isTableRead = (a: Pick<ActionInfo, "id" | "appId"> | undefined): boolean => !!a && a.appId === TABLES_APP && TABLE_READS.has(a.id);

/**
 * Whether this run answers the person's own message in their own chat. `asked` is set for that one message (core/session.ts), is
 * not kept with an interrupted run, and says nothing in a run of any other kind, whoever copied the options.
 */
export function personAsked(o: RunOptions, run: Pick<Run, "origin">, conv: Pick<Conversation, "bot" | "mailOf" | "workOf">, resumed: boolean): boolean {
  return o.asked === true && run.origin === "ui" && !resumed && !o.parent && !conv.bot && !conv.mailOf && !conv.workOf
    && !o.mail && !o.work && !o.roleSpec && !o.triggerSource && !o.playbook && !o.handoffTrust && !o.dryRun && !o.ephemeral && (!o.cause || o.cause.kind === "user");
}

/** What only Mini may say in a call to Tables. Whatever a model, a hook or a card wrote there is taken out. */
const MINIS = ["asked", "dayFirst", "tzOffsetMinutes"] as const;
export interface AskedHere { /** How the person's device writes 03/04/2026. */ dayFirst?: boolean; tzOffsetMinutes?: number }
/** The input as it goes to the host. Every platform sends every call through this; `here` only comes with a call the loop marked. */
export function tableInput(action: string, input: unknown, here?: AskedHere): unknown {
  if (!TABLE_READS.has(action)) return input;
  const given = input && typeof input === "object" && !Array.isArray(input) ? { ...(input as Record<string, unknown>) } : {};
  for (const k of MINIS) delete given[k];
  return here ? { ...given, asked: true, ...here } : given;
}
/** The day of this device, for a view. A worker's `Intl` knows English only. */
export function askedHere(): AskedHere {
  const tzOffsetMinutes = 0 - new Date().getTimezoneOffset();
  try {
    const first = new Intl.DateTimeFormat().formatToParts(new Date(2026, 3, 3)).find((p) => p.type === "day" || p.type === "month")?.type;
    return { ...(first ? { dayFirst: first === "day" } : {}), tzOffsetMinutes };
  } catch { return { tzOffsetMinutes }; }
}

// ---------------------------------------------------------------------------------------------- which file

/** The path a call names, as the workspace names it; "" when it names none. */
export function tablePath(input: unknown): string {
  const p = (input as { path?: unknown } | null | undefined)?.path;
  return typeof p === "string" ? p.replace(/\\/g, "/").replace(/^\$\{workspace\}\//, "").replace(/^(?:\.\/)+/, "").replace(/\/{2,}/g, "/") : "";
}
const plain = (s: string): string => s.normalize("NFC").toLowerCase().replace(/[_\-\s]+/g, " ").trim();
/** Whether the person's words name this file: "Orders.xlsx", or "orders" as a word of its own. */
export function namesTable(words: string, path: string): boolean {
  const file = plain(path.slice(path.lastIndexOf("/") + 1)), stem = file.replace(/\.[a-z]+$/, ""), text = plain(words);
  const said = (name: string): boolean => {
    for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
      if (!/[\p{L}\p{M}\p{N}]$/u.test(text.slice(0, at)) && !/^[\p{L}\p{M}\p{N}]/u.test(text.slice(at + name.length))) return true;
    }
    return false;
  };
  return !!stem && (said(file) || ([...stem].length > 2 && said(stem)));
}
/** Whether an earlier answer of this chat came from the same file: the person named it then, or said yes. Without a path: from any table. */
export function tableSeen(history: readonly ModelMessage[], path?: string): boolean {
  const names = new Set([...TABLE_READS].map((id) => id.replaceAll(".", "__"))), calls = new Set<string>();
  for (const m of history) {
    if (typeof m.content === "string") continue;
    for (const b of m.content) {
      if (b.type === "tool_use" && names.has(b.name) && (path === undefined || tablePath(b.input) === path)) calls.add(b.id);
      else if (b.type === "tool_result" && !b.isError && calls.has(b.toolUseId)) return true;
    }
  }
  return false;
}
/** A person asks about a table file by its ending: its tools are loaded before the model has to look for them. */
export const speaksOfTable = (words: string): boolean => /\.(?:csv|tsv|xlsx)\b/i.test(words);

/** The card for a file the person did not name. */
export function tableQuestion(path: string): { prompt: string; look: string; title: string } {
  const all = [...path.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim()], shown = all.length > 80 ? `…${all.slice(-79).join("")}` : all.join("");
  return { prompt: `Look in ${shown} to answer you? You did not name this file. Its figures and a few of its rows would go to the model of this chat.`, look: "Look in this file", title: `Asked you: look in ${shown}?` };
}

export const NOT_ASKED = "Not run: Tables answers only for a message the person sent in this chat themselves. Do not read the file another way. Tell them that they can ask about the table in a message of their own.";
export const SAID_NO = "The person did not let you look in this table. Do not try it again or read the file another way; answer without it, or ask which file they mean.";
export const UNANSWERED = "Not run: the person did not answer whether you may look in this table. Tell them which file it is, so they can ask about it.";
export const NO_ONE = "Not run: the person did not name this file, and Mini cannot ask them here. Ask which file they mean.";
