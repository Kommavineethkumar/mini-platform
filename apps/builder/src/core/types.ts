// The shapes Builder works with. A Draft is everything the person edits; the manifest and the exported files are computed from it.
import type { AppHeader } from "./app/format";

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
  /** The visual studio's project. Never set together with `app` (core/app/history.ts `withApp`, core/visual.ts `applyVisual`). */
  visual?: import("./visual").VisualProject;
  /** An html app the model writes (build plan §1.11). Never set together with `visual` or `addon`. */
  app?: AppDraft;
  /** A Mini add-on (`kind: "plugin"`) built in Builder (core/addonApp.ts). Never set together with `app` or `visual`. */
  addon?: import("./addonApp").AddonDraft;
  /** What an agent asked for on the person's behalf (`builder.draft.create.v1`), in its own words: Start offers it in the box, and
   *  the app is built in this project once the person presses Make it. Means nothing once there is an `app`. */
  asked?: string;
  /** What the person asked for on Start when this app was begun: its row goes by these words until there is an `app`, and opening it
   *  puts them in the box again (core/neverMade.ts). Means nothing once there is one. */
  wanted?: string;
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
  /** Try another way (Labs): the project this draft was copied from, so Start can keep the copies together (core/ways.ts). */
  copyOf?: string;
  /** The teammate's app, and its version, that this one is a copy of, so that it can be suggested back (core/teamSuggest.ts). */
  fromTeam?: import("./teamBase").TeamOrigin;
  /** The app that this one is built together with, and the version of it that this one has (core/teamOwn.ts). */
  build?: import("./teamBase").BuildOrigin;
  /** The app in another workspace that this one was copied from, and its version then (core/carry.ts). */
  carried?: import("./carried").CarriedFrom;
  /** App notes (Labs): short lines the person keeps with this app, sent with every ask (core/appnotes.ts). */
  notes?: string[];
  /** Ideas for this app that the person turned down, by what they are about (core/nextIdeas.ts). They are not offered again. */
  passed?: string[];
  /** This app doesn't keep to the rules that the team has for its apps (core/teamRules.ts). */
  noTeamRules?: true;
  /** The app style it is made in (core/vibe/styles.ts), until there is an app: its page says it from then on. */
  style?: string;
  /** The icon the person chose (core/appIcon.ts). What it leaves out follows the app. */
  icon?: import("./appIcon").IconChoice;
  /** The tour that someone new to the app gets, as its maker wants it (core/app/tour.ts). Absent: the app works one out. */
  tour?: import("./app/tour").Tour;
  /** An icon drawn for this app before it was built, by the Agent in a chat (core/draftCreate.ts). The first build puts it in the app. */
  drawn?: import("@mini/draw").IconArt;
  /** What this app's shared records are kept under (core/app/team.ts). Made once and never changed: another key is another set of records. */
  teamKey?: string;
  /** What was sent to this Mini or shared lately, newest first: the package's version, what it held (`key`, core/sending.ts), and the change (`Turn.id`) it was made from, so
   *  Publish can say which version of the chat is installed. A sent package counts as installed only once Mini lists that version.
   *  `look`: what it was called and drawn as (core/naming.ts `lookOf`), so Publish can tell when either has changed since. */
  sent?: SentVersion[];
  /** BLD-05: per widget id, the data action and sizes the author chose in the Widget tab (core/widgetDesign.ts). */
  widgetDesign?: Record<string, import("./widgetDesign").WidgetDesign>;
}

/** Where a version went: this person's own Mini, people it was shared with, or a file. `asked`: an admin has it and has not said yes, so nobody else has it yet. */
export type SentTo = "mini" | "shared" | "file" | "asked";
/** One version that left Builder (core/published.ts). What it was made of is kept, so it can be put back whatever the chat did since. */
export interface SentVersion {
  version: string;
  turn: string;
  key?: string;
  look?: string;
  /** When it was sent (ms since epoch). */
  at?: number;
  /** Its page, a key of `AppDraft.snapshots` that is kept while this entry is (`AppDraft.kept`). */
  sha?: string;
  header?: AppHeader;
  /** The name and the icon choice it had. */
  naming?: import("./naming").Naming;
  /** Where it is known to have gone. Absent: it was made ready, and nobody is known to have it. */
  out?: SentTo[];
  /** What its maker says is new in it, and in the ones before (core/app/news.ts). Absent: not asked yet, as for one only added here. */
  news?: import("./app/news").Note[];
}

export type TurnStatus = "done" | "failed" | "stopped";

/** One ask of the person and what came of it. Undo and redo walk these; the chat shows them. */
export interface Turn {
  id: string;
  /** When it finished (ms since epoch). */
  at: number;
  ask: string;
  /** The model's one-line `@@SAY`, if it gave one. */
  say?: string;
  /** sha-256 (hex) of the html this turn left, a key of `AppDraft.snapshots` unless it was pruned. */
  sha: string;
  /** Older turns stored only the page, not its capability declarations. */
  header?: AppHeader;
  /** The sha the turn started from. Absent on the first turn. */
  parent?: string;
  status: TurnStatus;
  /** How many repair turns it took. */
  fixes: number;
  /** Capabilities this turn added. */
  added: string[];
  /** What does not work yet, though the app runs: faults Builder found by using it (core/app/flows.ts) and could not put right. */
  left?: import("./app/leftover").Leftover[];
  /** How the app's own tests came out for this version (core/app/jobTests.ts). Absent: it has none, or they were not run. */
  tests?: import("./app/jobTests").JobTally;
  /**
   * Plan first: what was planned for this turn. On the first turn it is the build brief the app was written from; on a
   * later, large change it is that change's short plan. The brief sent with every change is read from these up to `head`
   * (core/app/plan.ts `storedBrief`), so undo and redo carry it with them. Absent on small changes and on apps made
   * without a plan.
   */
  plan?: string;
  /** A turn that changed the app's name or icon: both as they were and as they became, so undo and redo carry them (core/naming.ts). */
  naming?: { from: import("./naming").Naming; to: import("./naming").Naming };
  /** A turn that took in a version of this app from another workspace, as it was or put together with what was here (core/carry.ts). */
  took?: import("./carried").Took;
  /** This page and every one before it was made here, on the person's own ask: no teammate's page and no session's turn is among them
   *  (core/app/realPreview.ts). Absent when that is not known, as on turns kept before there was such a mark. */
  mine?: true;
  /** What the person calls this version in History (core/versionHistory.ts). A named one is the last to go when space runs short. */
  called?: string;
  /** Its number, once older turns were let go and it no longer stands in the place its number says (core/app/history.ts `numberAt`). */
  n?: number;
  /** What went with this change though its ask did not name it, in a few words each (core/app/kept.ts). Said under the change. */
  gone?: string[];
  /** Other people used the app when this change was made: what it means for them and for what they put in (core/app/sayFirst.ts). */
  said?: Said;
}

/** What a change means for the people who use the app. */
export interface Said {
  /** What is different for them, a sentence each. */
  people: string[];
  /** What happens to what they put in. */
  records: string;
  /** Some of what they put in goes, changes or no longer shows. */
  goes?: true;
}

/** A version that a new change took the place of, after an undo. `n` is the number it had. */
export interface PastTurn extends Turn { n: number }

/** An html app draft: the current source, its header, and the history undo moves through. */
export interface AppDraft {
  html: string;
  header: AppHeader;
  turns: Turn[];
  /** Index in `turns` of the turn `html` comes from; -1 with no turns. */
  head: number;
  /** Content-addressed sources: sha-256 hex → html. */
  snapshots: Record<string, string>;
  /** Sources of published versions (`Draft.sent`), newest first: they stay when the history is cut, so one can always be put back. */
  kept?: string[];
  /** Versions a new change took the place of, oldest first: out of the chat, still in History (core/versionHistory.ts). */
  past?: PastTurn[];
  /** The model's last raw reply, kept for a repair turn. The first thing dropped when space runs short. */
  lastReply?: string;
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
