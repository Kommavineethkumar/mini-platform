// A pad on the paired phone (CONTRACT § 5, "A pad on the phone"): an app puts a few buttons and words on the person's own phone
// while its view does something they would rather steer from their hand, such as presenting. Shared by `@mini/sdk` (`mini.phone`),
// the shell and Remote, which each check it with `parsePhonePad`.
//
// It is for the person's own paired phone only and is never drawn on the computer's screen, so words meant for the speaker alone
// can go here. A press comes back as one id the app offered; the phone sends no words of its own.

/** The most a title, the line under it and a button's label may hold, in characters; longer ones are cut. */
export const PAD_TITLE_MAX = 80;
export const PAD_LINE_MAX = 80;
export const PAD_LABEL_MAX = 24;
/** The most notes a pad carries, in characters. */
export const PAD_NOTES_MAX = 2000;
/** The most buttons beside back and next. */
export const PAD_BUTTONS_MAX = 6;

export interface PhonePadButton {
  /** What the app hears when it is pressed. `back` and `next` are the pad's own. */
  id: string;
  label: string;
  /** A button that is on or off: how it stands now. Leave it out for a plain button. */
  on?: boolean;
}

export interface PhonePad {
  /** What the pad steers: a deck's name, a session's name. */
  title: string;
  /** One more line, such as the name of this slide. */
  line?: string;
  /** Where it is: the 3rd of 12. */
  step?: { at: number; of: number };
  /** Offer Back and Next. A pad that has either shows both, and the one that is not true cannot be pressed. */
  back?: boolean;
  next?: boolean;
  /** Words for the person alone, such as speaker notes. Line breaks are kept. */
  notes?: string;
  buttons?: PhonePadButton[];
}

const BUTTON_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
// Direction overrides and invisible characters, which could make words read as something they are not.
const HIDDEN = /[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it looks for
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: every control character but the line break
const CONTROL_IN_NOTES = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/g;

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const cut = (text: string, max: number): string => {
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : text;
};
const line = (raw: unknown, max: number): string =>
  typeof raw === "string" ? cut(raw.slice(0, max * 4).replace(CONTROL, " ").replace(HIDDEN, "").replace(/\s+/g, " ").trim(), max) : "";
const notes = (raw: unknown): string =>
  typeof raw === "string" ? cut(raw.slice(0, PAD_NOTES_MAX * 2).replace(/\r\n?/g, "\n").replace(CONTROL_IN_NOTES, " ").replace(HIDDEN, "").replace(/\n{3,}/g, "\n\n").trim(), PAD_NOTES_MAX) : "";

/** A button's id, or null when it is not one. */
export const parsePadPress = (raw: unknown): string | null => (typeof raw === "string" && BUTTON_ID.test(raw) ? raw : null);

/** A pad from an app or off the wire, or null when it has no title. What is wrong inside it is left out; any other field is dropped. */
export function parsePhonePad(raw: unknown): PhonePad | null {
  if (!isObj(raw)) return null;
  const title = line(raw.title, PAD_TITLE_MAX);
  if (!title) return null;
  const pad: PhonePad = { title };
  const under = line(raw.line, PAD_LINE_MAX);
  if (under) pad.line = under;
  const s = raw.step;
  if (isObj(s) && Number.isSafeInteger(s.at) && Number.isSafeInteger(s.of) && (s.at as number) >= 1 && (s.of as number) >= (s.at as number) && (s.of as number) <= 99_999)
    pad.step = { at: s.at as number, of: s.of as number };
  if (typeof raw.back === "boolean") pad.back = raw.back;
  if (typeof raw.next === "boolean") pad.next = raw.next;
  const words = notes(raw.notes);
  if (words) pad.notes = words;
  const seen = new Set(["back", "next"]);
  const buttons = (Array.isArray(raw.buttons) ? raw.buttons.slice(0, PAD_BUTTONS_MAX) : []).flatMap((b): PhonePadButton[] => {
    if (!isObj(b)) return [];
    const id = parsePadPress(b.id), label = line(b.label, PAD_LABEL_MAX);
    if (!id || !label || seen.has(id)) return [];
    seen.add(id);
    return [{ id, label, ...(typeof b.on === "boolean" ? { on: b.on } : {}) }];
  });
  if (buttons.length) pad.buttons = buttons;
  return pad;
}

/** Whether the pad offers this press now. */
export const padOffers = (pad: PhonePad, press: string): boolean =>
  press === "back" ? pad.back === true : press === "next" ? pad.next === true : !!pad.buttons?.some((b) => b.id === press);
