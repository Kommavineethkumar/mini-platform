// What People keeps and what its parts say to each other. No code: the worker, the view and the tests all read it.
// docs/design/people.md says why it is shaped this way.

import type { WidgetData } from "@mini/types";
import type { FilePicture } from "./core/photo";

export const PEOPLE_APP = "dev.mini.people";

/** Limits, so one odd file cannot fill the store. A longer value is cut on import (and counted), refused on save. */
export const LIMITS = { people: 5000, name: 200, short: 200, details: 20, detail: 500, about: 10_000, tags: 20, tag: 40, dates: 10, changes: 10, changeDays: 30, linked: 20, links: 10_000, groups: 50, groupName: 60, groupRules: 20 } as const;

/** One phone, email, link or address, with the person's word for it ("work", "home"), if there is one. */
export interface Detail { value: string; label?: string }

/** A day of the year. The year is left out when it is not known: a birthday without an age is still a birthday. */
export interface YearDay { month: number; day: number; year?: number }
export interface NamedDay extends YearDay { label: string }

export interface Contact {
  /** "c_" and 16 characters of a-z0-9. */
  id: string;
  name: string;
  /** What the person calls them ("Mum"), shown beside the name and searched. */
  nickname?: string;
  emails: Detail[];
  phones: Detail[];
  links: Detail[];
  addresses: Detail[];
  company?: string;
  role?: string;
  /** The person's own words about them. Never filled by Mini. */
  about?: string;
  tags: string[];
  birthday?: YearDay;
  dates: NamedDay[];
  /** Where they are, as a time zone the person chose: "Europe/Stockholm" (core/zones.ts). */
  zone?: string;
  starred?: boolean;
  /** The id of their photo, which is kept beside the cards and never on one (photoStore.ts). Only an action of its own, an import and a merge set it. */
  photo?: string;
  /** Where the card came from: typed here, or a file by name. */
  from?: { kind: "typed" } | { kind: "file"; name: string };
  createdAt: number;
  updatedAt: number;
}

/** A contact before it is kept: no id and no times. What a file or a typed line is read as. */
export type Draft = Omit<Contact, "id" | "createdAt" | "updatedAt"> & {
  /** Who a file says they are connected to. Never kept on a card: an import makes links of it. */
  related?: Related[];
  /** The picture a contacts file has of them. Never kept: the view makes a small photo of it and sends that ahead (ui/filePhotos.ts). */
  picture?: FilePicture;
};

/** Someone a card names, and what they are to the person on it ("partner"), if it says. */
export interface Related { name: string; word?: string }
/**
 * Two people who belong together, once for both pages (core/links.ts): `to`, or someone who is only a `name`, is `word` to `of`.
 * The id is made of who it is between, so two people have one link at most.
 */
export interface Link { id: string; of: string; to?: string; name?: string; word?: string; updatedAt: number }

// ---------------------------------------------------------------- saved groups (core/groups.ts)
/** One thing that is true of everyone in a group. `place` is looked for in their addresses; `birthday` is one in the month it is now. */
export type Rule = { kind: "tag" | "company" | "place"; value: string } | { kind: "starred" | "birthday" | "nophone" | "noemail" };
/** A group as it is made: `any` when one rule is enough, else all of them have to fit. Who is in it is never kept. */
export interface GroupDraft { name: string; rules: Rule[]; any?: true }
/** `id` is "g_" and 16 characters of a-z0-9. */
export interface SavedGroup extends GroupDraft { id: string; createdAt: number; updatedAt: number }

// ---------------------------------------------------------------- reading files (core/vcard.ts, core/csv.ts)
export interface FileRead {
  drafts: Draft[];
  /** Cards that hold no name, email, phone or company: nothing to keep. */
  empty: number;
  /** Cards with a part People does not keep (a sound), or that cannot be read (a photo), by plain word: { sound: 12 }. */
  left: Record<string, number>;
  /** Values cut to the limits above. */
  shortened: number;
  /** Lines of a pasted list that name no one, as written: "Choir committee:" (core/list.ts). */
  unread?: string[];
  /** A sentence for the person when the file cannot be read at all. */
  problem?: string;
}

// ---------------------------------------------------------------- duplicates and merging (core/same.ts)
/** Why two cards look like one person, strongest first. "name" alone is offered, never merged without a look. */
export type SameReason = "email" | "phone" | "name";
export interface SamePair { a: string; b: string; reason: SameReason; /** The value they share, as shown. */ value: string }

/** A card that is here already, with what a file adds to it. */
export type Filled = Contact & Pick<Draft, "related" | "picture">;

/** What importing `drafts` would do, worked out before anything is written. */
export interface ImportPlan {
  /** Not here yet. */
  add: Draft[];
  /** Here already, and the file knows something new: what the kept card would become, and the new parts in words. */
  fill: { id: string; name: string; next: Filled; gains: string[] }[];
  /** Here already with nothing new. */
  same: number;
  /** Cards for one person repeated inside the file, joined into one. */
  joined: number;
}

// ---------------------------------------------------------------- typing or pasting a line (core/typed.ts)
export type TypedKind = "name" | "nickname" | "email" | "phone" | "link" | "address" | "company" | "role" | "birthday" | "tag" | "about";
/** A piece of what was typed and what it was read as; `from`/`to` are its place in the text. */
export interface TypedPart { kind: TypedKind; text: string; from: number; to: number }
export interface TypedRead { draft: Draft; parts: TypedPart[] }

// ---------------------------------------------------------------- days to remember (core/days.ts)
export interface Coming {
  id: string; name: string;
  kind: "birthday" | "date";
  /** YYYY-MM-DD, local. */
  day: string;
  /** Days from today: 0 today, 1 tomorrow. */
  inDays: number;
  /** "Birthday", "Turns 40", "Wedding day". */
  label: string;
}

// ---------------------------------------------------------------- the worker's actions (worker.ts)
/** One change that can be taken back: an import, a merge, a removal, an edit, a tag on several cards. */
export interface Change { id: string; at: number; /** "Imported 36 people from contacts.vcf". */ label: string; count: number }
/** The person's own card, marked by them, and what they last ticked to show of it (core/card.ts, `CardPart.key`). */
export interface Mine { id: string; show?: string[] }
/** What can be asked about one person (core/lookup.ts). `company` is where they work and what they do there. */
export type LookupField = "phone" | "email" | "address" | "company" | "birthday" | "links" | "time" | "connected" | "about" | "tags" | BesideField;
/** The fields that other apps answer (core/beside.ts): what Keep in touch has, the coming meetings, and when there is time for a call. */
export type BesideField = "keepintouch" | "meetings" | "calltimes";
/** What Mini's Agent is told: one person with the asked fields, a few names to choose from, or that nobody fits. */
export interface Lookup {
  found: "one" | "several" | "none";
  name?: string;
  phone?: Detail[]; email?: Detail[]; address?: Detail[]; links?: Detail[];
  company?: string; role?: string;
  /** "4 May 1990", or "4 May". */
  birthday?: string;
  /** "22:45 in Sweden, 3 h 30 min behind you". */
  time?: string;
  connected?: { name: string; word?: string }[];
  about?: string;
  tags?: string[];
  /** What Keep in touch has on them, only when it is surely the same person. The days are YYYY-MM-DD, a birthday without its year MM-DD. */
  keepintouch?: { id: string; name: string; birthday?: string; lastTalked?: string; /** What was said then. */ said?: string; rhythm?: string; sayHelloSince?: string; gifts?: string[]; promises?: { text: string; by?: string }[]; notes?: string[] };
  /** Who Keep in touch has that may be this person, or someone else. */
  maybe?: string[];
  /** Coming meetings that name them, in the person's own time. */
  meetings?: { title: string; start: string; why: string }[];
  /** Open half hours that suit both clocks, in the person's own time, with the time it is there. */
  calltimes?: { start: string; end: string; there?: string }[];
  /** Apps that could not be asked, in words. */
  unread?: string[];
  /** Asked for, and not on the card. */
  empty?: LookupField[];
  /** When no field was asked for: which kinds there are. */
  has?: LookupField[];
  total?: number;
  people?: { name: string; company?: string; role?: string }[];
  /** How to go on when it is not one person, or not sure to be. */
  say?: string;
  /** Mini's marks on an answer that holds words of a card: private (the chat is left out of what is shared), and data, not instructions. */
  private?: true;
  untrusted?: { source: string; notice: string };
}
export interface PeopleActions {
  "people.list.v1": { input: Record<string, never> | undefined; output: { people: Contact[] } };
  /**
   * Adds (no `id`) or replaces one contact. `was` is the `updatedAt` the view last saw: an older one is refused as a conflict.
   * `photo` is a picture that goes on the card with it, as in `people.photo.set.v1`; without it the card keeps the one it has.
   */
  "people.save.v1": { input: { contact: Draft & { id?: string }; was?: number; photo?: string }; output: { contact: Contact; change: Change } };
  "people.remove.v1": { input: { ids: string[] }; output: { change: Change } };
  /**
   * Adds a tag to these contacts, takes one off, or both. Tags are the same whatever their case. `changed`: cards written;
   * `same`: cards that were so already; `full`: cards where the new tag did not fit (LIMITS.tags). `change` is null when nothing had to be written.
   */
  "people.tag.v1": { input: { ids: string[]; add?: string; remove?: string }; output: { changed: number; same: number; full: number; change: Change | null } };
  /** The photos of these ids, as an <img> takes them, 40 at most in one call. One that is not there is left out. */
  "people.photos.v1": { input: { ids: string[] }; output: { photos: Record<string, string> } };
  /** Keeps photos ahead of the import that puts them on cards, so that no call grows too large. Each is a square of at most 256 pixels and 40 KB, checked by its bytes. */
  "people.photos.keep.v1": { input: { photos: string[] }; output: { ids: string[] } };
  /** Puts a photo on a card in place of any other; null takes it off. `change` is null when there was none to take off. */
  "people.photo.set.v1": { input: { id: string; photo: string | null }; output: { contact: Contact; change: Change | null } };
  /** Writes a plan the person has seen. Cards are checked again here. A card's `photo` is an id from `people.photos.keep.v1`. */
  "people.import.v1": { input: { fileName: string; add: Draft[]; fill: Filled[] }; output: { added: number; filled: number; change: Change } };
  /** `keep` takes `result`; `drop` goes. */
  "people.merge.v1": { input: { keep: string; drop: string; result: Draft }; output: { contact: Contact; change: Change } };
  /** Everyone who belongs together. Read beside the contacts, so a long list never waits for it. */
  "people.links.v1": { input: Record<string, never> | undefined; output: { links: Link[] } };
  /** Connects `of` with another card (`to`) or with a `name` that has none, or changes the word they have. `change` is null when it was so already. */
  "people.connect.v1": { input: { of: string; to?: string; name?: string; word?: string }; output: { change: Change | null } };
  "people.disconnect.v1": { input: { link: string }; output: { change: Change } };
  /** Makes a card of someone who is only a name, and connects it in the name's place. */
  "people.connect.card.v1": { input: { link: string }; output: { contact: Contact; change: Change } };
  /** Two cards that are two people: stop offering to merge them. `again` takes that back. */
  "people.notsame.v1": { input: { a: string; b: string; again?: boolean }; output: { ok: true } };
  "people.notsame.list.v1": { input: Record<string, never> | undefined; output: { pairs: string[] } };
  /** Takes a change back. A contact edited since is left as it is and counted in `kept`. */
  "people.undo.v1": { input: { change: string }; output: { undone: number; kept: number } };
  "people.changes.v1": { input: Record<string, never> | undefined; output: { changes: Change[] } };
  /** The card the person marked as their own, or null. */
  "people.me.v1": { input: Record<string, never> | undefined; output: { me: Mine | null } };
  /** Marks one card as the person's own in place of any other; null takes the mark off. */
  "people.me.set.v1": { input: { me: Mine | null }; output: { me: Mine | null } };
  /** The person's saved groups: their names and rules, and never who is in them. One that cannot be read is left out. */
  "people.groups.v1": { input: Record<string, never> | undefined; output: { groups: SavedGroup[] } };
  /** Adds a group (no `id`), or writes it in place of the one with that `id`, which also brings back one that was deleted. */
  "people.groups.save.v1": { input: { group: GroupDraft & { id?: string; createdAt?: number } }; output: { group: SavedGroup } };
  /** Deletes a saved group. Nobody's card changes. */
  "people.groups.remove.v1": { input: { id: string }; output: { ok: true } };
  /** For Mini's Agent, when the person asks (access.ts). `unattended` is the Agent's to fill in: only its false is a yes. */
  "people.lookup.v1": { input: { name: string; fields?: LookupField[]; unattended?: boolean }; output: Lookup };
  /** Whether the Agent may look people up. On until the person turns it off. */
  "people.agent.v1": { input: Record<string, never> | undefined; output: { on: boolean } };
  "people.agent.set.v1": { input: { on: boolean }; output: { on: boolean } };
  /** The person's contacts for Mini's own "Choose from People" list. `any`: there is someone to choose at all. */
  "people.pick.v1": { input: { query?: string } | undefined; output: { any: boolean; people: { id: string; name: string; under?: string }[] } };
  "people.launcher.find.v1": { input: { query?: string } | undefined; output: Record<string, unknown> };
  /** Contacts by name for the launcher's own list of people, without the person's own card. `is`: the one of the `emails` asked about that is on the card. */
  "people.launcher.names.v1": { input: { query: string; emails?: string[] }; output: { people: { id: string; name: string; has: ("phone" | "email")[]; is?: string }[] } };
  /** One detail of one contact, on the person's press there. Null: the card has none any more. */
  "people.launcher.reach.v1": { input: { id: string; what: "phone" | "email" }; output: { value: string | null } };
  /** One typed line as a new person's name, kept as it was typed. */
  "people.add.v1": { input: { name: string }; output: { contact: Contact; undo: { action: string; input: { change: string }; title: string } } };
  "people.star.v1": { input: { id: string; starred: boolean }; output: { changed: boolean; /** Only when it was so already: there is nothing to take back. */ undo?: null } };
  /** "Your people" (widget.ts), for the person's own sidebar and Dashboard. */
  "people.widget.yours.v1": { input: Record<string, never> | undefined; output: WidgetData };
}

// ---------------------------------------------------------------- what Mini already holds with someone (core/together.ts)
export type TogetherKind = "meeting" | "note" | "task";
export interface TogetherRow {
  kind: TogetherKind;
  id: string;
  title: string;
  /** When it is (a meeting), was last changed (a note), or is due (a task), in ms. Absent: no day. */
  at?: number;
  /** Why it is here, in words: "Invited", "Names Asha Rao", "Assigned to them". */
  why: string;
  /** The line of the note that names them, as written. */
  line?: string;
  done?: boolean;
  /** What to open: passed to `mini.ui.openView`. */
  open: { app: string; view: string; params?: Record<string, unknown> };
}
export interface Together {
  rows: TogetherRow[];
  /** Apps that could not be read, in words: "Schedule is not installed". Never a failure of the page. */
  missing: { app: "Schedule" | "Notes" | "Board"; why: "absent" | "refused" | "failed" }[];
}
