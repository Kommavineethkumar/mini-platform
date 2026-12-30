// "Make an app from this…": what Builder is handed for an event. Its title, when it is in words, how many are invited, and what its
// notes say; an agenda written as a list goes as its items too. An app can be shared, so what lets somebody into the meeting (links,
// codes, passwords, phone numbers) and who is asked stay behind, wherever in the notes they were written. What people answered, and
// what they wrote to talk about, are other people's words and are not looked at. Pure: the button is useMakeAppThis.ts.
import type { AppSeedInput, SeedItem } from "@mini/sdk";
import { othersOn, occurrenceOn } from "./meetingNotes";
import { DAY_MINUTES, MINUTE, addDays, clock, dayFromKey, dayKeyOn, rangeLabel, repeatSaid, startOfDay, type Person, type ScheduleEvent } from "./model";

// ------------------------------------------------------------------ when

const daySaid = (ts: number) => new Date(ts).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });

/** "Tuesday, February 6, 2024, 9 – 11 AM", or both ends for something that runs a day or longer. */
function whenSaid(start: number, end: number, hour12: boolean): string {
  if (start === startOfDay(start) && end === startOfDay(end)) {
    const last = addDays(end, -1);
    return last <= start ? `${daySaid(start)}, all day` : `${daySaid(start)} to ${daySaid(last)}, all day`;
  }
  return end - start < DAY_MINUTES * MINUTE ? `${daySaid(start)}, ${rangeLabel(start, end, hour12)}` : `${daySaid(start)}, ${clock(start, hour12)} to ${daySaid(end)}, ${clock(end, hour12)}`;
}

/** "Repeats every week, until Tuesday, March 5, 2024", or null for a single event. */
function repeats(e: ScheduleEvent): string | null {
  const said = repeatSaid(e);
  if (!said) return null;
  const until = e.until ? dayFromKey(e.until) : null;
  return [said, until !== null ? `until ${daySaid(until)}` : "", e.count ? `${e.count} ${e.count === 1 ? "time" : "times"} in all` : ""].filter(Boolean).join(", ");
}

// ------------------------------------------------------------------ the notes, without the way in

/** `[words](address)`: the words are the person's, the address goes. */
const MD_LINK = /\[([^\]\n]*)\]\(\s*<?[^)\s]*>?[^)\n]*\)/g;
/** Any web address, with or without its https. Also one to a document: whoever has the link may be able to open it. */
const LINK = /<?(?:\b[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\b(?:tel|sip|sips|mailto):)[^\s<>]+>?|<?\b(?:[a-z0-9-]+\.)+[a-z]{2,}\/[^\s<>]*>?/gi;
const EMAIL = /<?[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[^\s@<>()[\],;:".]+>?/g;
/** A phone number, or a meeting's number: long, and in groups or after a plus. A date or a year is neither. */
const PHONE = /\+\d[\d\s().-]{6,}\d|\(\d{2,5}\)[\s.-]?\d{3,}[\s.-]?\d{2,}|\b\d{3,5}[\s.-]\d{3,4}[\s.-]\d{3,4}\b|\b0\d{2,4}[\s-]\d{6,8}\b|\b\d{9,}\b/;
/** What a code or a number to get in is called, and what it is for. */
const SECRET = "\\b(?:pass ?(?:word|code|phrase|key)|pwd|pin(?: code)?|(?:access|security|host|join|entry|door|gate|dial[- ]?in|participant|meeting|conference|webinar|event)[ -](?:code|key|id|pin|number)|dial[- ]?in|one[- ]tap(?: mobile)?|phone(?: number)?|tel(?:ephone)?|vc id)s?\\b(?:\\s*\\([^)]*\\))?(?:\\s+(?:for|to)\\b[^:=\\n]{1,40}?)?";
/**
 * Called so, and then given: after a colon or "is", with a digit in it, or as the one word that ends the line. The last also takes
 * "Agree the password policy" out. A line too few can be typed again; a password that left can't be taken back.
 */
const SECRET_GIVEN = new RegExp(`${SECRET}\\s*(?:[:=#–—]|-\\s|is\\b|\\S*\\d|\\S+\\s*$)`, "i");
/** Only the name of a code, or a line that ends on it: the code itself is on the next one. */
const SECRET_NEXT = new RegExp(`^\\W*(?:\\w+\\s+){0,2}${SECRET}\\W*$|${SECRET}\\s*(?:is\\b)?\\s*[:=#]\\s*$`, "i");
/** A line that lists who is asked. "Guests: 40" is a number, and stays. */
const WHO = /^\W*(?:guests?|guest list|attendees|invitees|invited|participants|organi[sz]ers?|cc)\s*:\D*$/i;
/** What stands around a call's address and says nothing without it. */
const WAY_IN = /^\W*(?:(?:please\s+)?(?:click|tap|press)\b.*|join\b.*|(?:video )?(?:call|meeting|zoom|teams|meet|webex)(?: link| url)?|link|url|find your local number|more phone numbers|meeting options|dial by your location)?\W*$/i;
/** The lines call services put into an invitation by themselves. */
const FURNITURE = /^\W*(?:join (?:zoom|(?:microsoft )?teams|webex|google meet|the)?\s*(?:meeting|call)(?: now)?|join with google meet|microsoft teams(?: meeting)?|(?:join|dial in) (?:by|with) phone|join on your .*|or dial|dial by your location|find (?:your|a) local number|more phone numbers|.* is inviting you to a scheduled zoom meeting\.?)\W*$/i;
const BLANK = /^[^\p{L}\p{N}]*$/u;

const withoutAddresses = (s: string): string => s.replace(MD_LINK, "$1").replace(LINK, "").replace(EMAIL, "").replace(/\(\s*\)|\[\s*\]/g, "");
/** Pieces taken out leave no double spaces, and the space a list item is set in by stays. */
const closed = (s: string): string => s.replace(/(\S)[^\S\n]{2,}/g, "$1 ").replace(/(\S) +([,.;:!?])/g, "$1$2").trimEnd();

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Names written as they are on the event, the longest first, so that "Asha Rao" does not leave "Rao" behind. */
function namesIn(names: readonly string[]): RegExp | null {
  const said = names.map((n) => n.trim()).filter((n) => [...n].length > 1).sort((a, b) => b.length - a.length);
  return said.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${said.map(escaped).join("|")})(?![\\p{L}\\p{N}])`, "gu") : null;
}

/** The notes as they may leave: line by line, without the lines that hold a code or a number to get in, and without addresses and guests' names. */
export function withoutTheWayIn(notes: string, names: readonly string[]): string {
  const who = namesIn(names), out: string[] = [];
  let codeNext = false;
  for (const raw of notes.split(/\r\n?|[\n\u2028\u2029]/)) {
    if (!raw.trim()) { if (out.length && out[out.length - 1]) out.push(""); continue; }
    const wasCode = codeNext;
    codeNext = SECRET_NEXT.test(raw);
    if (wasCode && !codeNext) continue;
    // Looked for with the addresses still there and once they are gone: either can hide the other.
    // "Read first: https://…" keeps its words, without the colon that led to the address.
    const left = withoutAddresses(raw), bare = left === raw ? raw : left.replace(/\s*[:–—-]\s*$/, "");
    if (codeNext || SECRET_GIVEN.test(raw) || SECRET_GIVEN.test(bare) || PHONE.test(bare) || WHO.test(raw) || FURNITURE.test(raw)) continue;
    if (BLANK.test(bare) || (bare !== raw && WAY_IN.test(bare))) continue;
    out.push(closed(who ? bare.replace(who, (_n, at: number) => (/[\p{L}\p{N}]/u.test(bare.slice(0, at)) ? "someone" : "Someone")) : bare));
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

// ------------------------------------------------------------------ the agenda

const ITEM = /^\s*(?:[-*+•‣◦–]|\d{1,3}[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/;
/** "Agenda:" or "# Agenda" is the name of a list, not something beside it. */
const NAMES_A_LIST = /^\s*#{1,6}\s|:\s*$/;

/** The agenda's items, when they are most of what the notes say. */
function agendaIn(notes: string): SeedItem[] | null {
  const items: SeedItem[] = [];
  let others = 0;
  for (const line of notes.split("\n")) {
    if (!line.trim()) continue;
    const m = ITEM.exec(line);
    if (m?.[2]?.trim()) items.push({ text: m[2].trim(), ...(m[1] ? { done: m[1] !== " " } : {}) });
    else if (!NAMES_A_LIST.test(line)) others++;
  }
  return items.length >= 2 && items.length > others ? items : null;
}

/**
 * The event on the day that was opened, as Builder is to have it; null when it does not happen that day any more. `back` is what
 * openAt.ts reads: the event's id and a day, so a repeating event opens again at this very time of it. `me` is not a guest.
 */
export function eventSeed(id: string, e: ScheduleEvent, day: string, me: Person, hour12: boolean): AppSeedInput | null {
  const at = occurrenceOn(e, day);
  if (!at) return null;
  const invited = e.attendees.length, notes = withoutTheWayIn(e.notes ?? "", othersOn(e, me)), list = agendaIn(notes);
  const facts = [whenSaid(at.start, at.end, hour12), repeats(e), invited ? `${invited} ${invited === 1 ? "person" : "people"} invited` : null].filter(Boolean).join("\n");
  return {
    kind: "event", title: closed(withoutAddresses(e.title)).trim(), text: notes ? `${facts}\n\n${notes}` : facts, ...(list ? { list } : {}),
    back: { view: "main", params: { eventId: id, day: dayKeyOn(e, at.start) } },
  };
}
