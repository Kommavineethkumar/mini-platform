// Labs, Ask from where it asked (browse.html#ask-where), the four-cell form: the permission card answers What, Where, Cost and
// Undo in that order, like the one approval card (TRUST-SPEC § 1, CRITIQUE item 6: Browse's card had no cost or undo cell).
// Pure words, worked out from the engine's request and the tab, never from anything the page wrote about itself (the control's
// name in the Where cell comes from askAnchor.ts, as before). The cells decide nothing: the three answers are unchanged.
import type { PermissionPrompt } from "./prompts";

/** What each permission is, as a noun for the What cell. */
const NOUNS: Record<string, string> = {
  geolocation: "location",
  location: "location",
  camera: "camera",
  microphone: "microphone",
  notifications: "notifications",
  clipboard: "reading what you copy",
  "clipboard-read": "reading what you copy",
  "clipboard-write": "changing your clipboard",
  midi: "MIDI devices",
  "display-capture": "screen sharing",
  screen: "screen sharing",
};

/** What the asking site gets once it is allowed, for the Cost cell. `{s}` is the asking site. */
const COSTS: Record<string, string> = {
  geolocation: "{s} learns where you are, as closely as this device can tell.",
  location: "{s} learns where you are, as closely as this device can tell.",
  camera: "{s} sees live video from your camera while the page uses it.",
  microphone: "{s} hears your microphone while the page uses it.",
  notifications: "{s} can show you alerts, also while this tab is in the background.",
  clipboard: "{s} can read what you copy.",
  "clipboard-read": "{s} can read what you copy.",
  "clipboard-write": "{s} can change what is on your clipboard.",
  midi: "{s} can talk to your MIDI devices.",
  "display-capture": "{s} sees the screen or window you pick next.",
  screen: "{s} sees the screen or window you pick next.",
};

/** A permission name the Browser has no words for, as the engine sent it, made readable and kept short. */
const unknownName = (p: string) => {
  const t = p.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);
  return `“${t || "something"}”`;
};

const allOf = (p: Pick<PermissionPrompt, "permission" | "includes">): string[] =>
  [...new Set((p.includes && p.includes.length > 1 ? p.includes : [p.permission]).map((x) => x.toLowerCase()))];

const joinAnd = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** What: "Camera and microphone for ads.example". `asker` is the asking origin's host, as the card's label names it. */
export function askWhatCell(p: Pick<PermissionPrompt, "permission" | "includes">, asker: string): string {
  const nouns = [...new Set(allOf(p).map((x) => NOUNS[x] ?? unknownName(x)))];
  const list = joinAnd(nouns);
  return `${list.charAt(0).toUpperCase()}${list.slice(1)} for ${asker}`;
}

/** Cost: what the asking site gets, one sentence per permission, named by the site that asked (an embedded frame's own). */
export function askCostCell(p: Pick<PermissionPrompt, "permission" | "includes">, asker: string): string {
  const lines = allOf(p).map((x) => (COSTS[x] ?? `{s} gets access to ${unknownName(x)}.`).replace("{s}", asker));
  return [...new Set(lines)].join(" ");
}

/** Where, when the page could not say which part asked (no control, no single frame): the tab, and that it is not known. */
export const ASK_WHERE_UNKNOWN = "This tab. Mini couldn't tell which part of the page asked.";

/**
 * Undo: how long each yes lasts and how to end it, true to what the Browser can do. Allow once can't be taken back (the engines
 * have no revoke) and is never applied to a later request; a task's yes ends by itself when the tab leaves the site (or the run
 * stops) and sooner with Stop in site information. Saying no is never kept on the card.
 */
export function askUndoCell(taskSite: string, run: boolean): string {
  return `Allow once can't be taken back, and the site asks again next time. “For this task” lasts while this tab stays on ${taskSite}${run ? " and this task runs" : ""}; Stop in site information ends it sooner.`;
}

// ---------------------------------------------------------------- a page asking for a file (round thirty-nine)
// The file chooser is the other page request that grows out of a button ("Upload photo"). With the lab on it is the same compact
// card, pointed at the control that asked; the two answers (Cancel, Choose file) and what the engine is told are unchanged.

/** The kinds a file chooser accepts, as the page wrote them, kept short: " (.png, .jpg)", or nothing. */
export function fileKinds(accept: readonly string[]): string {
  const xs = [...new Set(accept.map((a) => a.trim()).filter(Boolean))];
  if (xs.length === 0) return "";
  return ` (${xs.slice(0, 4).join(", ")}${xs.length > 4 ? ", …" : ""})`;
}

/** What: "A file you pick, for news.example (.png, .jpg)". `host` is the page's own site, the one that gets the file. */
export function fileWhatCell(multiple: boolean, accept: readonly string[], host: string): string {
  return `${multiple ? "Files" : "A file"} you pick, for ${host || "this page"}${fileKinds(accept)}`;
}

/** Cost: what the page gets once the person picks. */
export function fileCostCell(multiple: boolean, host: string): string {
  return `${host || "This page"} gets only what you pick in the next window, and can upload ${multiple ? "them" : "it"}.`;
}

/** Undo: Cancel sends nothing; what the page has received can't be taken back by Mini. */
export const FILE_UNDO_CELL = "Cancel sends nothing. Once the page has a file, Mini can't take it back.";
