// What the UI needs from its surroundings. `main.tsx` builds these from the Mini SDK; tests pass in-memory fakes.
import type { MoldableExport } from "./core/builderExport";
import type { Session } from "./core/session";
import type { MiniShared } from "@mini/sdk";
import type { FolderGate } from "./folderGate";
import type { OpenPages } from "./openPages";
import type { TeamBook } from "./teamBook";
import type { TeamPins } from "./teamPins";
import type { TeamValue } from "./teamValue";
import type { TeamViews } from "./teamViews";

/** A capability call: `mini.cap` in the UI, `ctx.cap` in the worker. */
export type Cap = <T = any>(capability: string, op: string, args?: unknown) => Promise<T>;

/**
 * Persistence (storage.kv). Keys: `page:<id>`, `tool:<id>`, small UI preferences (`pref:*`, `nb:page`, `nb:made`, `play:source`, `play:history`, `play:tables`, `coach`),
 * `seen:*` and `seen-names:*` (the shared pages as they were last seen here, seenPages.ts), and `folder:taken` only while the person has taken the workspace folder back (accessTaken.ts `WORD_KEY`).
 */
export interface Store {
  get<T>(key: string): Promise<T | undefined>;
  getPrefix?<T>(prefix: string, limit?: number): Promise<{ key: string; value: T }[]>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  list(prefix: string): Promise<string[]>;
}

export interface DirEntry { name: string; kind: "file" | "dir"; size: number }

/** The person's workspace folder, read only (host.fs). `available` is false when there is no folder; `gitAvailable` is not true while the host cannot run git with repository config isolated. */
export interface Workspace {
  available: boolean;
  gitAvailable?: boolean;
  list(path: string): Promise<DirEntry[]>;
  read(path: string): Promise<string>;
  git(args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }>;
}

export interface Services {
  session: Session;
  store: Store;
  workspace: Workspace;
  /** Copies text to the clipboard; false when the sandbox refuses. */
  copy(text: string): Promise<boolean>;
  /** Saves the sample notebook pages (three linked pages with two examples) so the Notebook shows them. */
  loadSample(): Promise<void>;
  /** Actions of all installed Mini apps, for search. */
  listActions(): Promise<{ id: string; title: string; app?: string }[]>;
  /**
   * "Keep in Notes": hands a page's markdown to Notes as a notebook note (the `create.note` intent, the person's press).
   * True once Notes has it; false when it was cancelled or there is no Notes. Absent where there is no Mini to hand it to.
   */
  keepInNotes?(markdown: string): Promise<boolean>;
  /**
   * "Export to Builder…": hands a local script, view or notebook page to Builder as a runnable Mini app draft
   * (`builder.moldable.export` intent). True once Builder accepts it; false when cancelled or Builder is not installed.
   */
  exportToBuilder?(data: MoldableExport): Promise<boolean>;
  /**
   * The workspace folder taken back on the map (accessTaken.ts): the gate every read of `workspace` passes, and the way to
   * Moldable's page in the Library. Absent where Mini sends no word.
   */
  folder?: FolderAccess;
  /** The pages, code files and script open in Mini's sidebar (openPages.ts). Absent where there is no sidebar. */
  openPages?: OpenPages;
  /** What the team shares: notebook pages, results pinned to them, and views. Absent outside Mini. */
  team?: TeamAccess;
  /**
   * Tells which storage key another view, the worker or this view changed; no key when any may have (words were missed). Returns
   * a function that stops it. Absent where storage sends no word.
   */
  onStored?(fn: (key?: string) => void): () => void;
  /** Which views here are newer than what is stored, because a save did not go through (tools.ts). */
  views?: { onUnsaved(f: (titles: string[]) => void): () => void; again(): void };
}

export interface FolderAccess {
  gate: FolderGate;
  /** Opens Moldable's own page in the Library. It only opens the page; nothing is asked or granted. */
  openLibrary(): void;
  /** Opens Settings where a workspace gets its folder. */
  chooseFolder?(): void;
}

export interface TeamAccess {
  /** The team this Moldable is open in, or null in a personal workspace. */
  where(): { key: string; name: string } | null;
  onWhere(f: () => void): () => void;
  /** The notebook pages it shares. */
  open(): Promise<TeamBook>;
  /** The views it shares (teamViews.ts). */
  openViews(): Promise<TeamViews>;
  /** What the team put in the shared view with this key, when it is one to use together (teamValue.ts). */
  openValue(viewKey: string): Promise<TeamValue>;
  /** The results people pinned to its pages (teamPins.ts). */
  openPins(): Promise<TeamPins>;
  /**
   * A workbench for scripts others wrote, apart from the person's own: such a script sees none of the variables from Play, puts no
   * example among theirs, and a view it defines is not saved as a tool until they add it.
   */
  session(): Session;
  /** Naming what is on show to Mini, for who has it open, its discussion and "What changed" (`mini.shared`). Absent where Mini has none of that. */
  items?: Pick<MiniShared, "show" | "onOpen" | "onInfo" | "discuss"> & Partial<Pick<MiniShared, "did">> & { /** Tells whether this view is on screen, now and when it changes. */ onActive(f: (on: boolean) => void): () => void };
}

/** Moldable's Labs switches (its own manifest settings), followed live. */
export interface Labs {
  /** Moldable by talking: describe a change to a saved table view and accept it part by part (core/molds.ts). */
  moldTalk: boolean;
}

/** What every surface (Play, Notebook, Examples, Code, Tools) receives from the app shell. */
export interface SurfaceProps {
  services: Services;
  /** Absent means every lab is off. */
  labs?: Labs;
  /** Opens a value in the inspector dock. `label` names the pane (defaults to a preview of the value). */
  inspect(value: unknown, label?: string): void;
  /** Opens a script in the Play surface (used by "Open in Play"). */
  openInPlay(source: string): void;
  openSpotter(): void;
}
