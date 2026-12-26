// Agent memory v2 (D16, docs/research/agent-memory.md § 5): typed items with provenance, scope, status and score inputs.
// Pure types; no I/O.

export type MemoryType = "fact" | "preference" | "episode" | "procedure";
export const MEMORY_TYPES: MemoryType[] = ["fact", "preference", "episode", "procedure"];

/** Where an item lives. `person` follows the person into every workspace (storage.person); the others live in the workspace's kv. */
export type ScopeKind = "person" | "workspace" | "project" | "chat";
export const SCOPE_KINDS: ScopeKind[] = ["person", "workspace", "project", "chat"];

/** `person`: typed in the sheet. `agent`: written by the model while it worked. `external`: another agent through the CLI or MCP. `dream`: written by the tidy pass (D40). `import`: wave 6 memory.md and task records. */
export type Author = "person" | "agent" | "dream" | "external" | "import";

/** `proposed` items wait for the person; `dormant` ones faded and are found only by an explicit recall; `superseded` ones were replaced and are never injected. */
export type Status = "active" | "dormant" | "superseded" | "proposed";

export interface Source {
  kind: "run" | "sheet" | "migration" | "external";
  at: number;
  runId?: string;
  chatId?: string;
  /** Sites the run had read when it saved this (page text is untrusted); shown as provenance. */
  web?: string[];
  /** The injection guard had flagged the run. */
  flagged?: boolean;
  /**
   * Notebook (labs): other tools whose results the run had read when it saved this (action ids, 3 at most): a file it
   * opened, another app's answer. Provenance only, like `web`; with the lab on, such a note waits for the person.
   */
  tools?: string[];
  /** The person typed these words themself in that chat (`inOwnWords`), whatever else the run had read. */
  said?: boolean;
  /** Pasted by the person from another assistant (an import author, kind `migration`); shown as provenance. */
  via?: "paste";
}

export interface Origin {
  workspace?: string;
  org?: string;
  project?: string;
}

export interface MemoryItem {
  id: string;
  type: MemoryType;
  /** One sentence (500 characters at most); for an episode, what was asked. */
  text: string;
  /** For an episode, what came of it (400 characters at most). */
  detail?: string;
  scope: ScopeKind;
  /** The project or chat id for those scopes. */
  scopeId?: string;
  author: Author;
  source: Source;
  /** Chats that taught or confirmed it. Deleting a chat forgets what only that chat taught. */
  chats: string[];
  origin: Origin;
  createdAt: number;
  updatedAt: number;
  validFrom: number;
  lastUsedAt?: number;
  uses: number;
  /** 1 to 5. */
  importance: number;
  status: Status;
  pinned: boolean;
  dormantAt?: number;
  supersededBy?: string;
  supersededAt?: number;
  /** Items that contradict this one and could not be told apart. */
  conflictWith?: string[];
  /** Why it is only a proposal. */
  why?: string;
  /** An episode kept 90 days instead of 30. */
  kept?: boolean;
  expiresAt?: number;
  /** Other words someone might search this by (8 at most, 40 characters each). Indexed, never shown to the model as text. */
  aliases?: string[];
  /** What the item is about: files group by it. */
  about?: About;
  /** A roll-up of finished tasks. `parts` is the source of `text`, so one part can be removed and the text rebuilt. */
  digest?: Digest;
  /**
   * Customs (labs): the Room the run that wrote it was in. A run in a Room reads only untagged (shared) items and its own
   * Room's; a run with no Room reads everything. Absent on everything written outside a Room, and on every older item.
   */
  room?: string;
  /** The Room's name when the item was written, for the sheet. */
  roomName?: string;
  /**
   * Customs (labs): this note is a copy the person brought across from another Room by pressing "Bring it into this
   * room" on a customs stop. Where it came from (that Room and its note), and when. The original stays where it was.
   * `edited`: the person changed the customs note before it crossed, so the copy holds only what they wrote.
   */
  brought?: { from: string; fromName?: string; itemId: string; at: number; edited?: boolean };
  /**
   * Notebook (labs): when the person struck this line out. A struck line stays on the page for them to read or restore,
   * and is never put in front of the agent (whether the lab is on or off).
   */
  struck?: number;
  /** When the person kept a note that was waiting for them (a suggestion, or a held line in Notebook), so it is used from now on. */
  cleared?: number;
  /** When the person last said this note is right ("Still true", "Keep this one", "Both are right"). */
  checkedAt?: number;
}

/** The person, organisation or decision an item is about. */
export interface About {
  kind: "person" | "org" | "decision";
  name: string;
}
export const ABOUT_KINDS: About["kind"][] = ["person", "org", "decision"];

export interface DigestPart {
  /** The episode this line came from. */
  id: string;
  chats: string[];
  text: string;
}

export interface Digest {
  period: "day" | "week";
  from: number;
  to: number;
  parts: DigestPart[];
}

/** What the current chat knows about where it is. `org` is set in an organisation's workspace. */
export interface MemoryContext {
  workspace?: string;
  org?: string;
  project?: string;
  chatId?: string;
  workspaceName?: string;
  projectName?: string;
  /** Customs (labs): the Room the run is in. Set only while the lab is on and the window is in a Room (see `rooms.ts`). */
  room?: string;
  roomName?: string;
}

/** Who is writing, and what the host knows about the run behind it. */
export interface Who {
  author: Author;
  runId?: string;
  chatId?: string;
  /** The injection guard flagged this run: nothing is saved quietly from it (D17). */
  flagged?: boolean;
  /** Sites the run read. */
  web?: string[];
  /** The run used a private tab or ran Incognito: nothing is saved from it, whoever asks (not a person typing). */
  private?: boolean;
  /** Other tools whose results the run read (see `Source.tools`). */
  tools?: string[];
  /** What the person typed in this chat, newest last (`inOwnWords`). Left out: nothing vouches for the note. */
  said?: string[];
  /** What earlier turns of the chat had read: their words are still in front of the model when this one saves. */
  earlier?: { web?: string[]; tools?: string[]; flagged?: boolean; private?: boolean };
  /** Every note this one was drawn from is confirmed (a tidy pass). */
  confirmed?: boolean;
  /** Save it as a proposal whatever the settings say, with this as the reason shown (a Dream pass that only proposes). */
  hold?: string;
  /** The text was pasted from another assistant (see `MemoryEngine.importNotes`). */
  via?: "paste";
}

export interface SaveRequest {
  text: string;
  detail?: string;
  type?: MemoryType;
  scope?: ScopeKind;
  /** An item id, or text that identifies exactly one active item, that this one replaces. */
  replaces?: string;
  importance?: number;
  /** About the person themself, not about this workspace: allowed into person-wide memory from an organisation's context (the person confirms). */
  aboutMe?: boolean;
  pinned?: boolean;
  kept?: boolean;
  /** Other words to find it by; cleaned and screened like the text. */
  aliases?: string[];
  about?: About;
}

export interface SaveResult {
  status: "saved" | "proposed" | "duplicate" | "refused";
  item?: MemoryItem;
  /** Items this one replaced (kept as history, never injected). */
  superseded?: MemoryItem[];
  /** Items that disagree with this one and were left active, flagged. */
  conflicts?: MemoryItem[];
  /** The id of the change, for an Undo chip. */
  undo?: string;
  code?: "credential" | "sensitive" | "injection" | "limit" | "invalid" | "unavailable" | "declined" | "off";
  reason?: string;
}

export interface LogEntry {
  id: string;
  at: number;
  op: "add" | "edit" | "supersede" | "forget" | "pin" | "accept" | "decline" | "fade" | "revive" | "expire" | "alias" | "retire" | "digest" | "back";
  itemId: string;
  by: Author;
  /**
   * Kept only for edit, supersede, alias, retire and back (Customs: a brought note sent back to its own Room, whose
   * original stays there), so they can be undone. Never for forget.
   */
  before?: MemoryItem;
  /** The Dream pass that made this change, so one pass can be undone as a whole. */
  run?: string;
}

/** The one-pager a Dream pass wrote for a scope. `basis` maps item id to its `updatedAt` when the page was written. */
export interface Page {
  text: string;
  at: number;
  by: "dream";
  basis: Record<string, number>;
  /** The pass that wrote it, so taking the pass back takes the page with it. */
  run?: string;
}

/** One change a Dream pass asks for. Every one is checked by `vetDream` before the engine applies it. */
export type DreamOp =
  /** Several notes that say one thing become one note; the old ones are kept as history. */
  | { op: "merge"; ids: string[]; text: string; aliases?: string[] }
  /** The same note, said shorter or cleaner. */
  | { op: "rewrite"; id: string; text: string; aliases?: string[]; why?: string }
  /** A broader note drawn from several; the sources stay. Saved like anything the agent learns (D17). */
  | { op: "generalise"; from: string[]; text: string; type: "preference" | "fact" | "procedure"; aliases?: string[] }
  | { op: "alias"; id: string; aliases: string[] }
  | { op: "about"; id: string; about: About }
  /** No longer worth showing: fades to dormant, still found by an explicit recall. */
  | { op: "retire"; id: string; why?: string };

export type PageScope = "person" | "workspace" | "project";

export interface DreamPlan {
  ops: DreamOp[];
  pages: Partial<Record<PageScope, string>>;
}

export interface Shard {
  v: 2;
  items: MemoryItem[];
  log: LogEntry[];
  /** When fading and expiry last ran on this shard. */
  sweptAt?: number;
  /** What the person declined, so it is not proposed again for a while: `[mark, until]` (`forgottenMark`; the text itself in older shards). */
  declined?: [string, number][];
  /** What the person forgot, so the agent does not save it again: `[mark, until]`. Never the words. */
  forgotten?: [string, number][];
  /** When a Dream pass last tidied this shard. */
  dreamedAt?: number;
  page?: Page;
  /** Tasks before `day` and daily digests before `week` have been rolled into digests, so each is rolled once. */
  rolled?: { day: number; week: number };
}

/** What one pasted import did, in counts only: the text of a note that was left out is never carried here. */
export interface ImportSummary {
  added: number;
  already: number;
  leftOut: { credential: number; sensitive: number; injection: number; declined: number; tooLong: number; other: number };
  /** Notes past the per-paste cap that were not read. */
  moreNotRead: number;
  /** Notes that were read but not tried because the import stopped (memory off, or the scope is full). */
  notDone: number;
  stopped?: "off" | "limit" | "too_long" | "empty";
}
