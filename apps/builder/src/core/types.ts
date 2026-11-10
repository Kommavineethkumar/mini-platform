// The shapes Builder works with. A Draft is everything the person edits; the manifest and the exported files are computed from it.

/** Where the app shows up. Each one adds a piece to the manifest (views, widgets, actions, skills, background). */
export type SurfaceId = "main" | "widget" | "command" | "skill" | "background";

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

/** The four files the person edits in the code editor. */
export interface Files {
  view: string;
  styles: string;
  worker: string;
  skill: string;
}

export type FileKey = keyof Files;

export interface Draft {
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
}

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
