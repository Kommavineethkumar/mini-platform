// What People keeps and what its parts say to each other. No imports: the worker, the view and the tests all read it.
// docs/design/people.md says why it is shaped this way.

export const PEOPLE_APP = "dev.mini.people";

/** Limits, so one odd file cannot fill the store. A longer value is cut on import (and counted), refused on save. */
export const LIMITS = { people: 5000, name: 200, short: 200, details: 20, detail: 500, about: 10_000, tags: 20, tag: 40, dates: 10, changes: 10, changeDays: 30 } as const;

/** One phone, email, link or address, with the person's word for it ("work", "home"), if there is one. */
export interface Detail { value: string; label?: string }

/** A day of the year. The year is left out when it is not known: a birthday without an age is still a birthday. */
export interface YearDay { month: number; day: number; year?: number }
export interface NamedDay extends YearDay { label: string }

/** "Talk again by". Set only by the person: nothing is worked out from messages or meetings. */
export interface KeepUp {
  /** The day to talk again by, YYYY-MM-DD, local. */
  by: string;
  /** Repeat: once they have talked, the next day is this many days on. */
  everyDays?: number;
  /** The day the person last pressed "We talked", YYYY-MM-DD. */
  lastTalked?: string;
}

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
  keepUp?: KeepUp;
  starred?: boolean;
  /** Where the card came from: typed here, or a file by name. */
  from?: { kind: "typed" } | { kind: "file"; name: string };
  createdAt: number;
  updatedAt: number;
}

/** A contact before it is kept: no id and no times. What a file or a typed line is read as. */
export type Draft = Omit<Contact, "id" | "createdAt" | "updatedAt">;

// ---------------------------------------------------------------- reading files (core/vcard.ts, core/csv.ts)
export interface FileRead {
  drafts: Draft[];
  /** Cards that hold no name, email, phone or company: nothing to keep. */
  empty: number;
  /** Cards with a part People does not keep (a photo, a sound), by plain word: { photo: 12 }. */
  left: Record<string, number>;
  /** Values cut to the limits above. */
  shortened: number;
  /** A sentence for the person when the file cannot be read at all. */
  problem?: string;
}

// ---------------------------------------------------------------- duplicates and merging (core/same.ts)
/** Why two cards look like one person, strongest first. "name" alone is offered, never merged without a look. */
export type SameReason = "email" | "phone" | "name";
export interface SamePair { a: string; b: string; reason: SameReason; /** The value they share, as shown. */ value: string }

/** What importing `drafts` would do, worked out before anything is written. */
export interface ImportPlan {
  /** Not here yet. */
  add: Draft[];
  /** Here already, and the file knows something new: what the kept card would become, and the new parts in words. */
  fill: { id: string; name: string; next: Contact; gains: string[] }[];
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
  kind: "birthday" | "date" | "talk";
  /** YYYY-MM-DD, local. */
  day: string;
  /** Days from today: 0 today, 1 tomorrow; negative for a "talk again by" that has passed. */
  inDays: number;
  /** "Birthday", "Turns 40", "Wedding day", "Talk again". */
  label: string;
}

// ---------------------------------------------------------------- the worker's actions (worker.ts)
/** One change that can be taken back: an import, a merge, a removal, an edit, a tag on several cards. */
export interface Change { id: string; at: number; /** "Imported 36 people from contacts.vcf". */ label: string; count: number }
/** The person's own card, marked by them, and what they last ticked to show of it (core/card.ts, `CardPart.key`). */
export interface Mine { id: string; show?: string[] }
export interface PeopleActions {
  "people.list.v1": { input: Record<string, never> | undefined; output: { people: Contact[] } };
  /** Adds (no `id`) or replaces one contact. `was` is the `updatedAt` the view last saw: an older one is refused as a conflict. */
  "people.save.v1": { input: { contact: Draft & { id?: string }; was?: number }; output: { contact: Contact; change: Change } };
  "people.remove.v1": { input: { ids: string[] }; output: { change: Change } };
  /**
   * Adds a tag to these contacts, takes one off, or both. Tags are the same whatever their case. `changed`: cards written;
   * `same`: cards that were so already; `full`: cards where the new tag did not fit (LIMITS.tags). `change` is null when nothing had to be written.
   */
  "people.tag.v1": { input: { ids: string[]; add?: string; remove?: string }; output: { changed: number; same: number; full: number; change: Change | null } };
  /** Writes a plan the person has seen. Cards are checked again here. */
  "people.import.v1": { input: { fileName: string; add: Draft[]; fill: Contact[] }; output: { added: number; filled: number; change: Change } };
  /** `keep` takes `result`; `drop` goes. */
  "people.merge.v1": { input: { keep: string; drop: string; result: Draft }; output: { contact: Contact; change: Change } };
  /** Two cards that are two people: stop offering to merge them. */
  "people.notsame.v1": { input: { a: string; b: string }; output: { ok: true } };
  "people.notsame.list.v1": { input: Record<string, never> | undefined; output: { pairs: string[] } };
  /** Takes a change back. A contact edited since is left as it is and counted in `kept`. */
  "people.undo.v1": { input: { change: string }; output: { undone: number; kept: number } };
  "people.changes.v1": { input: Record<string, never> | undefined; output: { changes: Change[] } };
  /** "We talked": today is the last time, and the next day follows from `everyDays` (without it, the reminder goes). */
  "people.talked.v1": { input: { id: string; on: string }; output: { contact: Contact; change: Change } };
  /** The card the person marked as their own, or null. */
  "people.me.v1": { input: Record<string, never> | undefined; output: { me: Mine | null } };
  /** Marks one card as the person's own in place of any other; null takes the mark off. */
  "people.me.set.v1": { input: { me: Mine | null }; output: { me: Mine | null } };
  /** The coming days for a widget of the person's own. */
  "people.widget.soon.v1": { input: { today?: string } | undefined; output: Record<string, unknown> };
  "people.launcher.find.v1": { input: { query?: string } | undefined; output: Record<string, unknown> };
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
