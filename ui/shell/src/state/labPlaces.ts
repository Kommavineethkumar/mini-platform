// Where each lab sits in Settings › Labs: under the mini app it belongs to, or under a part of Mini itself. No imports, so the
// Labs page, Settings search and the tests can all read it. A lab whose switch lives in an app is in that app's group
// already; a lab whose switch is Mini's own (`switch.kind` "core") says its place in state/labs.ts, because its "where"
// words are for people and not a thing to guess from. docs/design/labs-page.md says how to choose.

/** The parts of Mini itself, in the order the page shows them. Plain words: these are headings on the screen. */
export const LAB_PARTS = {
  sidebar: { name: "Sidebar and rooms", icon: "sidebar" },
  panes: { name: "Panes and layout", icon: "columns" },
  history: { name: "Start page and history", icon: "history" },
  commands: { name: "Command bar and shortcuts", icon: "search" },
  topbar: { name: "Top bar and focus", icon: "clock" },
  notices: { name: "Notices and errors", icon: "bell" },
  look: { name: "Look and motion", icon: "sun" },
  library: { name: "Library and app updates", icon: "grid" },
  privacy: { name: "Privacy and what apps can reach", icon: "shield" },
  start: { name: "Setup and first steps", icon: "flag" },
} as const;
export type LabPart = keyof typeof LAB_PARTS;

/** Apps with labs whose switches are all Mini's own, so they are not in `LAB_APP_NAMES` (state/labs.ts). */
export const LAB_GUEST_APPS = {} as const;
export type LabGuestApp = keyof typeof LAB_GUEST_APPS;

/** The apps with labs, by the last word of their id, for Settings search, which cannot read state/labs.ts (it needs a window). */
const APPS_WITH_LABS = {
  agent: "Agent", articles: "Articles", teamboard: "Board", browser: "Browser", builder: "Builder", canvas: "Canvas", capital: "Capital", checkin: "Check-ins", creative: "Creative",
  dashboard: "Dashboard", editor: "Editor", files: "Files", focus: "Focus", moldable: "Moldable", notes: "Notes", portal: "Portal", reader: "Reader",
  recipes: "Recipes", remote: "Remote", schedule: "Schedule", sysmon: "System Monitor", terminal: "Terminal", testing: "Tests", voice: "Voice",
} as const;

/** What Settings search finds each group of labs by ("Canvas experiments"), and the row it opens. An app's are also found by "What Notes can do", as its own menu calls the page. A test keeps it whole. */
export const LAB_GROUP_WORDS: Readonly<Record<string, string>> = Object.fromEntries([
  ...Object.entries(LAB_PARTS).map(([id, p]) => [`${p.name} experiments`, `labs-in-${id}`]),
  ...Object.entries(APPS_WITH_LABS).map(([id, name]) => [`${name} experiments`, `labs-in-${id}`]),
  ...Object.entries(APPS_WITH_LABS).map(([id, name]) => [`What ${name} can do`, `labs-in-${id}`]),
]);
