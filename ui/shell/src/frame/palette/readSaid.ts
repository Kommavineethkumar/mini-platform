// What the person hears after a read-only command from the search bar ("List invoices", "Read the team part of the Dashboard").
// Its toast used to say only that it was done, so what it found was nowhere to be seen. Now it says what was read when that fits a
// line, and has a button to open the app that knows it.
import type { ActionInfo } from "@mini/types";
import { saidOf } from "../../state/actionSaid";
import { appById, openView } from "../../state/store";
import { focusFrontView } from "../focusReturn";
import { againInput, answerOf } from "./barAnswers";

/** The longest line a toast can hold and still be read before it goes. */
const SAID_MAX = 140;

export interface ReadSaid { text: string; more: { icon: string; private: true; action?: string; onAction?: () => void } }

/** What was read, in a line; null when it has no words of its own, or may not be shown again (a secret, a private app's answer). */
function lineOf(a: ActionInfo, input: Record<string, unknown>, output: unknown): string | null {
  if (!againInput(a, input)) return null;
  const o = output && typeof output === "object" ? output as Record<string, unknown> : {};
  // An app that has its own words for what it read, beside the lists, says it best.
  const own = typeof o.message !== "string" && typeof o.text === "string" ? o.text.trim().split("\n")[0] : undefined;
  const said = answerOf(own ? { message: own } : output)?.text;
  if (!said) return null;
  // Bare fields are for a program to read; words and a list of names are for a person.
  const lists = Object.values(o).filter(Array.isArray).length;
  if (typeof output !== "string" && typeof o.message !== "string" && !own && lists !== 1) return null;
  return said.length > SAID_MAX ? `${said.slice(0, SAID_MAX - 1).trimEnd()}…` : said;
}

/** The toast after `a` read something; null for a command that does something, which says so itself. */
export function readSaid(a: ActionInfo, input: Record<string, unknown>, output: unknown): ReadSaid | null {
  if (a.sideEffect !== "none") return null;
  const app = appById.peek().get(a.appId), views = app?.manifest.views?.length ?? 0;
  return {
    text: lineOf(a, input, output) ?? saidOf(output) ?? `${a.title}: done.`,
    more: { icon: "check", private: true, ...(app && views > 0 ? { action: `Open ${app.manifest.name}`, onAction: () => { if (openView({ appId: app.id })) focusFrontView(); } } : {}) },
  };
}
