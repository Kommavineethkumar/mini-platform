// The shapes Builder works with. A Draft is everything the person edits; the manifest and the exported files are computed from it.

/** Where the app shows up. Each one adds a piece to the manifest (views, widgets, actions, skills, background). */
/** `bot` ships a bot definition (persona, triggers, handoffs) as a file beside the skill; it adds nothing to the manifest. */
export type SurfaceId = "main" | "widget" | "command" | "skill" | "background" | "bot";

/** One capability the app asks for, as the person edits it. The extra fields exist only for the capabilities that take them. */
export interface CapDraft {
  id: string;
  reason: string;
  /** net.fetch: the hosts the app may reach. */
  hosts?: string[];
  /** host.fs: the folders it may touch (`${workspace}`, `${home}`, or an absolute path). */
  roots?: string[];
  /** host.fs: read only (`r`, the default) or read and change (`rw`). */
  mode?: "r" | "rw";
}

/** The files the person edits in the code editor. */
export interface Files {
  view: string;
  styles: string;
  worker: string;
  skill: string;
  /** The bot pack (JSON): persona, triggers and handoffs. Empty for a blueprint that ships no bot. */
  bot: string;
}

export type FileKey = keyof Files;

/**
 * How "Draft with Agent" fitted a blueprint to what the person described. The manifest pieces and the starting files are the
 * blueprint's, with these substitutions (blueprints.ts `partsOf`, `tailoredFiles`), so a tailored draft stays a pure function of
 * the blueprint and this record.
 */
export interface Tailor {
  /** The action namespace that replaces the blueprint's: `release` gives `release.items.list.v1`. */
  ns: string;
  /** The app name when it was tailored: the view's title and the bot's name. */
  title: string;
  /** Folder-safe form of the name: the skill's name and the bot's id. */
  slug: string;
  /** Widget id → the title it shows on the Dashboard. */
  widgetTitles?: Record<string, string>;
}

export interface Draft {
  projectId?: string;
  visual?: import("./visual").VisualProject;
  /** Which blueprint this started from (and which parts the manifest builder adds for each surface). */
  blueprint: string;
  id: string;
  name: string;
  version: string;
  description: string;
  publisherId: string;
  publisherName: string;
  surfaces: SurfaceId[];
  capabilities: CapDraft[];
  files: Files;
  tailor?: Tailor;
  /** First look (Labs): the note members see the first time they open this version. Goes into the manifest as `intro` (core/intro.ts). */
  intro?: IntroDraft;
  /** BLD-05: per widget id, the data action and sizes the author chose in the Widget tab (core/widgetDesign.ts). */
  widgetDesign?: Record<string, import("./widgetDesign").WidgetDesign>;
}

/** One step of a First look note: plain text only. `view`: show it only on that view of the app (absent: any view). */
export interface IntroNoteDraft { title: string; body: string; view?: string }
/** A First look note as the author edits it: a small badge ("New") and one to three steps. */
export interface IntroDraft { badge?: string; notes: IntroNoteDraft[] }

export type Severity = "error" | "warn" | "hint";

/** A one-click repair. Applied by `applyFix` (validate.ts). */
export type Fix =
  | { kind: "set"; field: "id" | "name" | "version" | "description" | "publisherId" | "publisherName"; value: string; label: string }
  | { kind: "addCapability"; id: string; label: string }
  | { kind: "removeCapability"; id: string; label: string }
  | { kind: "setReason"; id: string; value: string; label: string }
  | { kind: "setHosts"; id: string; hosts: string[]; label: string }
  | { kind: "setMode"; id: string; mode: "r" | "rw"; label: string }
  | { kind: "addSurface"; surface: SurfaceId; label: string };

export interface Issue {
  /** Stable code for tests and for keeping a row in place while the text changes. */
  code: string;
  severity: Severity;
  message: string;
  /** The field it is about, like `capabilities[1].reason`. */
  path?: string;
  fix?: Fix;
}

/** What a blueprint adds to the manifest for one surface. Arrays are appended, objects merged. */
export interface ManifestPart {
  views?: unknown[];
  actions?: unknown[];
  widgets?: unknown[];
  background?: Record<string, unknown>;
  topbar?: Record<string, unknown>;
  skills?: string;
  /** Capabilities this surface works with. Builder offers them as "needed by …" and warns when they are missing. */
  needs?: string[];
}

export interface Blueprint {
  id: string;
  /** The first part of every action id (`focus` in `focus.today.v1`). */
  ns: string;
  title: string;
  /** One line under the title in the picker. */
  tagline: string;
  /** A kit icon name. */
  icon: string;
  /** The surfaces that are on to begin with. */
  surfaces: SurfaceId[];
  /** Which surfaces the person may turn on. */
  offers: SurfaceId[];
  /** Short, plain words about what the blueprint does and what it needs. */
  highlights: string[];
  draft: Omit<Draft, "blueprint" | "files"> & { files: Files };
  /** Manifest pieces that are always there: the worker actions every surface builds on. */
  core: ManifestPart;
  /** Manifest pieces per surface. */
  parts: Partial<Record<SurfaceId, ManifestPart>>;
}
