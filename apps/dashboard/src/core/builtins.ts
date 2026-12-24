// The Dashboard's own widgets: what they are called and how big they may be. Their views are in ui/builtins.tsx.
import type { JsonSchema, Size } from "./types";

export interface QuickLink { id: string; title: string; icon?: string; app?: string; view?: string; url?: string }

export interface BuiltinSpec {
  id: string; title: string; description: string; icon: string;
  sizes: Size[]; defaultSize: Size; refreshSec: number;
  /** Per-instance settings: a JSON schema form, or the Dashboard's own link editor. */
  schema?: JsonSchema; settings?: "links";
  /** Holds something another app sent (core/pins.ts): the widget lists do not offer it, and a team's or a shared layout cannot name it. */
  pinned?: true;
}

export const BUILTINS: BuiltinSpec[] = [
  { id: "greeting", title: "Greeting and composer", description: "A hello, the time, and a box for the Agent that also takes a note, a task or an event.", icon: "agent", sizes: ["m", "l", "xl"], defaultSize: "xl", refreshSec: 0, schema: { type: "object", properties: { name: { type: "string", title: "Your name", description: "Used in the greeting. Leave empty to just say hello." } } } },
  { id: "capture", title: "Write it down", description: "One box for whatever is on your mind. Type or paste it, then send it on as a note, a task, an event or a question for the Agent.", icon: "edit", sizes: ["m", "l"], defaultSize: "m", refreshSec: 0 },
  { id: "needs-you", title: "Needs you", description: "Requests waiting for your decision.", icon: "bell", sizes: ["m", "l", "xl"], defaultSize: "l", refreshSec: 30 },
  { id: "activity", title: "Recent activity", description: "What you, your apps and your agents did lately.", icon: "history", sizes: ["m", "l", "xl"], defaultSize: "l", refreshSec: 60 },
  { id: "links", title: "Quick links", description: "Your own shortcuts to views, pages and sites.", icon: "link", sizes: ["s", "m", "l"], defaultSize: "m", refreshSec: 0, settings: "links" },
  { id: "clock", title: "Clock and date", description: "The time and today's date.", icon: "clock", sizes: ["s", "m"], defaultSize: "s", refreshSec: 0 },
  { id: "summary", title: "Workspace summary", description: "Installed apps, widgets and what happened today.", icon: "layers", sizes: ["s", "m", "l"], defaultSize: "m", refreshSec: 60 },
  { id: "today", title: "Today", description: "Your daily briefing: waiting requests, agent runs, the bot fleet, focus, due tasks and next routines.", icon: "cal", sizes: ["m", "l", "xl"], defaultSize: "xl", refreshSec: 60 },
  { id: "note", title: "Note", description: "Words you sent here from another app.", icon: "note", sizes: ["s", "m", "l"], defaultSize: "m", refreshSec: 0, pinned: true },
  { id: "page", title: "Page", description: "A page you sent here from another app.", icon: "globe", sizes: ["s", "m", "l"], defaultSize: "m", refreshSec: 0, pinned: true },
];
/** The Dashboard's own widgets a person can add: all but the ones that hold what was pinned from another app. */
export const OFFERED: BuiltinSpec[] = BUILTINS.filter((b) => !b.pinned);

export const builtinSpec = (id: string): BuiltinSpec | undefined => BUILTINS.find((b) => b.id === id);

export const DEFAULT_LINKS: QuickLink[] = [
  { id: "l1", title: "Agent", icon: "agent", app: "dev.mini.agent", view: "main" },
  { id: "l2", title: "Library", icon: "grid", app: "core", view: "library" },
  { id: "l3", title: "Requests", icon: "bell", app: "core", view: "requests" },
  { id: "l4", title: "Activity", icon: "history", app: "core", view: "activity" },
  { id: "l5", title: "Map", icon: "map", app: "core", view: "map" },
  { id: "l6", title: "Settings", icon: "gear", app: "core", view: "settings" },
];

/** What a first dashboard holds, in order (the apps' own widgets are added after these). */
export const BUILTIN_DEFAULTS: { id: string; size: Size; input?: Record<string, unknown> }[] = [
  { id: "greeting", size: "xl" },
  { id: "needs-you", size: "l" },
  { id: "activity", size: "l" },
  { id: "links", size: "m", input: { links: DEFAULT_LINKS } },
];

/** A sensible size for a freshly made widget of each template. */
export const KIND_DEFAULT_SIZE: Record<string, Size> = { metric: "s", progress: "s", list: "m", timeline: "l", chart: "m", table: "l", markdown: "m", empty: "s" };
