// Settings instant search (G4): each section's name plus the settings it holds, ranked by the palette's scorer.
// Pure, so the filter and its keyboard model are tested without the page.
import { linuxDesktop, rowHere } from "../../state/desktopWords";
import { hasDamaged } from "../../state/keepDamaged";
import { scoreItem, type PaletteItem } from "../../state/rank";
import { slips as slipsBetween } from "../../state/words";
import { CODING_FINDS } from "../../state/codingFinds";
import { LAB_MORE_WORDS } from "../../state/labMoreWords";
import { LAB_PLAIN_NAMES } from "../../state/labPlainNames";
import { LAB_GROUP_WORDS as GROUP_WORDS } from "../../state/labPlaces";
import { LAB_SET_WORDS, labSetId } from "../../state/labSets";
import { LAB_WORDS, LAB_WORDS_ORDER } from "../../state/labWords";
import { LAYOUTS } from "../../state/sidebarModel";
import { navTabOf, sectionNames } from "./nav";
import { ROW_NAMES } from "./rowNames";

/** The words that find a group of labs, and a lab by the plain name on its row. The older names are listed with the others below. */
/** The one switch for all of them (LabsAll.tsx). */
const ALL_LABS_WORDS = Object.fromEntries(["All Labs features", "Turn on all Labs features", "Enable all labs", "Turn on every experiment"].map((words) => [words, "labs-all"]));
const LAB_GROUP_WORDS: Readonly<Record<string, string>> = { ...ALL_LABS_WORDS, ...GROUP_WORDS, ...LAB_PLAIN_NAMES, ...LAB_MORE_WORDS };
/** Words that open Labs and light no row. */
const LABS_ONLY = ["Inspect and comment on shapes", "People arriving and leaving", "People arriving and leaving in Creative", "Pictures, links and files on the board", "Design crit", "Hack day", "See what a page asks its server for", "Cover details in a PDF", "Present from your phone", "Wrap-up when a session ends", "Newspaper look", "Bubbles look"];
const EXPERIMENTS = ["Experiments", "All experiments"];
/** The words of every lab, best first: before the plain names, and behind them. */
const labWords = (() => {
  const [front, rest] = LAB_WORDS_ORDER.split(" | ").map((ids) => ids.split(" ")), known = new Set([...front, ...rest]);
  const words = (ids: readonly string[]) => ids.flatMap((id) => LAB_WORDS[id] ?? []);
  return { first: words([...Object.keys(LAB_WORDS).filter((id) => !known.has(id)), ...front]), then: words(rest) };
})();
/** A lab's word -> the first of its words, which is the name on its row or close to it. */
const LAB_SAYS: ReadonlyMap<string, string> = new Map(Object.values(LAB_WORDS).flatMap((list) => list.map((w) => [w, list[0]] as const)));
const lowered = (words: Readonly<Record<string, string>>) => Object.fromEntries(Object.entries(words).map(([w, row]) => [w.toLowerCase(), row]));

export interface SettingsHit { value: string; label: string; icon: string; match?: string; /** The row to scroll to and light up once the section is open. */ row?: string; score: number }
export interface SearchableSection { value: string; label: string; icon: string; keywords?: string[] }

/**
 * The names a section is found by, besides the label it is listed with: for a built-in section its tab and its side-list
 * item, read from the nav model (nav.ts), so a renamed tab or item is found by its new name with nothing to update here.
 */
export function searchNames(s: SearchableSection): string[] {
  return [...new Set([s.label, ...sectionNames(s.value)])];
}

/**
 * The sidebar layouts that were renamed (Thread + Lens is now Classic, Tab Zero is now To do), by their old names and their
 * new ones, read from `LAYOUTS` so a later rename needs nothing here. "Classic" alone already means the Look row, so the new
 * name is found as "Classic layout".
 */
/** Settings renamed to plainer words, old name → the name on the screen now. The old name stays in the lists below, so it is still found. */
const RENAMED: Readonly<Record<string, string>> = {
  "Forget the journal": "Delete the journal",
  "Forget the tape": "Delete the tape",
  "Forget this hour": "Delete recent moments",
  "Forget today": "Delete recent moments",
  "Forget layout history": "Delete layout history",
  "What is sealed": "What is encrypted",
  "Connect a portal": "Join an organisation",
  "Try the demo": "Try a demo organisation",
  "Trust ledger": "What you've allowed",
  "Trust": "What you've allowed",
  "Ledger": "What you've allowed",
  "Lasting yes": "What you've allowed",
  "Strike a yes": "Remove a permission",
  "Restore a yes": "Restore a permission",
  "Renew a yes": "Renew a permission",
  "Add a line": "Add a permission",
  "Blocks": "Blocked",
  "Export lines": "Export this list",
  "Providers": "AI services",
  "Add provider": "Connect an AI service",
  "Blocked or yanked, in words": "Why a version was blocked",
  "Blocked or yanked": "Why a version was blocked",
  "Relay chip": "Remote access button",
  "Search entry": "Search button",
  "Relay running": "Remote access button",
  "Host and shell": "Mini right now",
  "Notifications from each app": "What each app may show",
  // renamed-end
};
/** An old name finds its setting, but the result shows the name it has now ("Tab Zero" → "To do layout"). */
const NAME_NOW: ReadonlyMap<string, string> = new Map([...Object.entries(RENAMED), ...LAYOUTS.flatMap((l) => (l.aka ?? []).map((old) => [old, `${l.label} layout`] as const)), ["12 hour clock", "12-hour clock"], ["24 hour clock", "24-hour clock"]]);
const LAYOUT_WORDS: readonly string[] = LAYOUTS.flatMap((l) => (l.aka?.length ? [`${l.label} layout`, ...l.aka] : []));

/**
 * Other words that were renamed outside Settings in round 1 and still lead to the setting behind them: the account menu's
 * old rows, the relay chip's old wording, the browser's old "Engine options" and its retired Labs switch for the engine's colour ring, and the System Monitor controls that moved
 * into its More menu (it is drawn inside Diagnostics).
 */
const ACCOUNT_OLD = ["Account settings"];
const JOIN_WORDS = ["Join an organisation", "Join an organization"];
const RELAY_OLD = ["Relay running", "Sessions running"];
const ENGINE_OLD = ["Engine options", "How Mini browses", "Engine as a lens", "Engine lens", "Engine colour ring", "See which engine draws a tab"];
const SYSMON_WORDS = ["Clear caches", "Open cache folder", "Show as table", "Measure disk", "Technical details", "Processes", "Event loop lag"];
const rowsFor = (words: readonly string[], row: string): Record<string, string> => Object.fromEntries(words.map((w) => [w.toLowerCase(), row]));

/** The settings inside each built-in section, in the words their rows use. */
export const SECTION_KEYWORDS: Record<string, string[]> = {
  appearance: ["Theme", "Appearance", "Theme maker", "Make a theme", "App icons", "Icon pack", "Icons", "Jelly", "Classic icons", "Your packs", "Add theme.json", "Drop a theme file", "Dark mode", "Light mode", "Dark theme", "Light theme", "Night mode", "Color", "Colour", "Accent color", "Accent colour", "Theme pack", "Colour theme", "Color theme", "Density", "Compact", "Reduce transparency", "Blur", "Increase contrast", "High contrast", "Contrast", "Per-app looks", "Per-app accent", "App look", "Look", "Looks", "Auto rules", "Auto look", "Automatic dark mode", "Dark at night", "Schedule", "Sundown", "Display rules", "Window width rules", "Motion", "Reduce motion", "Animation", "Animations", "Text size", "Zoom", "Zoom in", "Font size", "Larger text", "Bigger text", "Sidebar", "When hidden", "When collapsed", "Collapse sidebar", "Hide sidebar", "Sidebar icons", "Sidebar toggle style", "Sidebar animation", "Overlay sidebar", "Instant sidebar", "Side panel", "Right sidebar", "Inspector", "Tools panel", "Panel position", "Sidebar color", "Sidebar transparency", "Sidebar layout", "Sidebar hover reveal", "Detached window sidebar", "detached sidebar", "Row details", "Sidebar rows", "Sidebar row details", "window sidebar context", "app context", "Top-bar island", "Search entry", "Search in the top bar", "Relay chip", "Voice button", "Hide the voice button", "Running in the top bar", "Status items", "Timers in the top bar", "Next event in the top bar", "Island", "Top bar", "Liquid Glass", "Classic", "Glass", "Material", "Chrome material", "Slate", "Linen", "Wallpaper", "Reflections", "Glass on this machine", "Mica", "Frosted", "Fog", "Text contrast", "Accessibility", "Preview accessibility", "Bigger targets", "Hit targets", "Larger buttons", "Colour filter", "Color filter", "Greyscale", "Grayscale", "Check colour vision", "Colour blindness", "Color blindness", "Colour blind", "Color blind", "Window backdrop", "Acrylic", "Backdrop", "Font", "Typeface", "System font", "Edge reveal", "Sidebar peek", "Sidebar in separate windows", "What each row shows", "Live activity in the top bar", "Remote access button", ...LAYOUT_WORDS, ...RELAY_OLD, "Search button", "Remote access button", "Dark"],
  general: ["Spoken commands", "Voice commands", "Speak a command", "Say a command", "Where you are", "Country", "Region", "Currency", "Date format", "Time format", "12-hour clock", "24-hour clock", "12 hour clock", "24 hour clock", "Clock", "First day of the week", "Week starts on", "Number format", "Decimal comma", "Bring your things from other apps", "Bring my things", "Import from another app", "Import files", "Google Takeout", "Reset", "Factory reset", "Start page", "Start over", "Import", "Help", "Your launcher", "Pick up again", "Opened from the launcher", "Recent things in the launcher", "What is next", "Next event in the launcher", "Missed reminders", "Launcher commands", "Commands of your own", "Your commands", "New command", "Aliases", "Your own words", "Own words for commands", "Hidden from the launcher", "Reset the launcher", "Reopen windows and tabs", "Layout mode", "Focus mode", "Single surface", "My layout", "Edit layout", "Revert layout", "Quicklinks", "Palette", "Welcome tour", "Replay tour", "Background", "Keep Mini running", "Start Mini at login", "Open at login", "Autostart", "Quit", "Close the window", "Startup", "Login", "Island", "Notch", "Dynamic Island", "Move in from another browser", "Import from another browser", "Import bookmarks", "Edit seasons", "Season schedule", "Show tips", "Don't show tips", "Tips", "Tips so far", "Past tips", "Find a tip again", "Hints", "First-run hints", "First week", "Suggested steps", "Command bar suggestions", "Window", "Start in the launcher strip", "Start in the strip", "Launcher strip", "Strip", "Open as a strip", "Pinned in the command bar", "Pinned results", "Pin to the top", "Unpin", "Unpin all", "Palette pins", "New tab start page", "Links from other apps", "Open links with", "Link handler", "Which app opens links", "Ask every time", "Start with the sidebar only", "Changed from default", "Changed settings", "What I changed", "Put settings back", "Reset settings", "Reset all settings", "Restore defaults", "Default settings", "Import quicklinks", "Export quicklinks", "Homepage", "Home page", "Save my settings", "Export settings", "Settings file", "Back up settings", "Copy settings to another computer", "Bring settings back", "Import settings", "Restore settings", "Load settings", "Undo settings file", "Settings profile", "Profiles", "Make a profile", "New profile", "Switch profile", "Work and evening", "Undo the switch", "Recent answers"],
  tabs: ["Tabs", "Tab layout", "Horizontal tabs", "Sidebar tabs", "Top bar tabs", "Open new tabs at the top", "New tabs in the current group", "Group new tabs", "Sleep idle tabs", "Tab sleep", "Inactive tabs", "Tidy tabs", "Tidy inactive tabs automatically", "Tabs kept awake", "Tab memory limit", "Offer to tidy untouched tabs", "Tidy offer", "Untouched tabs"],
  shortcuts: ["Shortcuts", "Launcher shortcuts", "Gestures", "Swipe", "Trackpad", "Pinch", "Double-click", "Middle-click", "Reset gestures", "Keyboard shortcuts", "Keys", "Hotkeys", "Key bindings", "Find an action", "Find by key", "What a key does", "Record a shortcut", "Change a key", "Conflicts", "Reset every key", "Hyper key", "Caps Lock is Hyper", "Hold Hyper", "Hyper map", "Keep the map lit", "Spare key for shortcuts", "Show the shortcut map", "Mouse"],
  menubar: ["Menu bar", "Tray", "Popover", "Customize menu bar", "Menu bar widgets", "Widgets in the popover", "Quick actions", "Pin an action", "Activities and status", "Hide an app's activities", "Status items", "Reset menu bar", "Menu bar shortcut", "Open the menu bar from any app"],
  notifications: ["what an app sends you", "app updates", "everything an app sends", "records you follow", "tell me what is new", "stop following", "Show notifications", "Show details", "Do Not Disturb", "Mute notifications", "Follow Do Not Disturb", "Count only what waits on you", "Inbox bell", "Badge", "Unread count", "Team updates", "Alerts", "Top bar alerts", "Banners", "Notifications from each app", "Sound when an agent finishes", "Chime", "Turn off all alerts", "Notifications off", "Turn notifications off", "What each app may show", "Alerts in the top bar", "Mute an app"],
  lasso: ["Lasso", "Selection shortcuts", "Selection", "Shortcuts", "Show Lasso", "Answers appear", "Summarize", "Translate", "Explain", "Highlight", "Search the web", "Save to Notes", "Ask the Agent", "Add shortcut", "Restore built-in shortcuts", "Only on these sites", "Show shortcuts when I select something"],
  voice: ["Talk shortcut", "Voice shortcut", "Microphone", "Input device", "Speech engine", "Recognition", "Speak replies", "Voice", "Text to speech", "Speaking rate", "Voice speed", "Noise gate", "Echo", "Say what it is doing", "Send after I stop talking", "Preview voice", "How much to say", "Test the microphone", "Mic test", "Microphone level", "Speech recognition", "Ignore noise and echo", "When a session starts", "Listen at once", "Wait for a tap", "After Mini answers", "Keep listening", "Mic"],
  workspaces: ["Personal workspaces", "Local workspaces", "New workspace", "Folders", "Team folder", "Shared folder", "On this Mac", "Remove workspace", "Delete workspace", "Removed workspaces", "Add back a workspace", "On this computer"],
  engine: ["Browser engine", "Default engine", "WebKit", "Chromium", "CEF", "Engine packs", "Download engine", "Engine per site", "Site engine rules", "Always open this site in", "Engine out of date", "Engine too old", "Update engine", "Check for engine updates", "Ask before opening in another engine", "Ways Mini can browse", ...ENGINE_OLD],
  handoff: ["Hand-off", "Handoff", "Cairn", "Stones", "Keep my stones", "Kept stones", "Paired devices", "Devices", "Revoke a device"],
  relay: ["Mini Relay", "Relay", "Use Mini remotely", "Cloudflare", "DNS", "1.1.1.1", "Tunnel", "Pairing", "HTTP/3", "QUIC", "Remembered devices", "Forget a device", "Paired devices", "Tunnel details", "Follow host apps", "Quick tunnel", "Named tunnel", "Choose your connection", "Advanced connection options", "Open Mini", "Public URL", "Paired sessions", "Start Relay when Mini starts", "Keep this computer awake", "Tunnel transport", "IPv6 resolvers", "DNS transport", "Test DNS", "WARP endpoint", "Open full Mini", "Remote control", "Device access", "Pairing link", "Reconnect without a new code", "Persistent link", "Your link", "Remote access", "Turn on remote access", "Temporary address", "Your own domain", "Your own server", "Address of this Mini", "Devices now", "Turn on remote access when Mini starts", "Test WARP endpoint", "Phone", "Use Mini on my phone"],
  channels: ["Telegram", "Bot token", "BotFather", "Chat app", "Messaging", "Pair an account"],
  diagnostics: ["Host and shell", "Copy diagnostics", "System Monitor", "Memory", "Processor", "CPU", "Disk space", "Logs", "Verbose logs", "Reveal log folder", "Copy logs", "Widget costs", "Services and background tasks", "Record a slow moment", "Slow", "Lag", "Performance recording", ...SYSMON_WORDS, "Mini right now"],
  running: ["Running", "Services", "Background tasks", "Keep running", "Stop", "Pause", "Resume", "Run now"],
  about: ["Version", "Licence", "Notice", "Third-party software", "Engine packs", "System components", "Updates", "Mini updates", "Check for updates", "Check automatically", "Where your data lives", "Data folder", "Profile folder", "MINI_HOME", "Copy path", "Log folder", "Uninstall", "Uninstalling Mini", "Delete data", "Delete my data", "Remove Mini's data", "Copy version", "Build number", "Shell build", "Host version", "Engine version", "This build", "How updates install", "Open release page", "Release page", "Install an update", "Copy details for a report", "Report a problem", "Bug report", "Feedback", "Technical details", "Licences and credits"],
  agent: ["Default mode", "Apps agents may use", "App limits", "Limit an app", "Block an app", "Read only app", "Ask mode", "Trust", "Ledger", "Lasting yes", "Strike a yes", "Rules", "Add rule", "Approvals", "Permissions", "Advanced rules", "Trust ledger", "Restore a yes", "Renew a yes", "Give them 30 days", "Keep 30 days", "Forgive a rewind", "Export lines", "Add a line", "Blocks", "What you've allowed", "What the agent may do without asking", "Remove a permission", "Add a permission", "Restore a permission", "Renew a permission", "Allowed", "Blocked", "Export this list"],
  models: ["Runtime", "Detected agents", "Registered agents", "ACP", "Agent harness", "Harness", "Built-in loop", "Which engine runs", "Set up another harness", "Detected", "Rescan", "Detected on this computer", "Coding agents", "Environment key", "Agent providers", "Local runtime", "ACP Registry", "Codex", "ChatGPT", "Claude", "Antigravity", "Pi", "OpenCode", "Hermes", "Providers", "API key", "Routing", "Ollama", "Anthropic", "OpenAI", "Add provider", "Change key", "Change API key", "Replace a key", "Edit models", "Add a model", "Remove a model", "Chat model", "Agent model", "Code model", "Private model", "Which model does what", "Which assistant runs your chats", "Mini's own assistant", "Set up another assistant", "Found on this computer", "Other assistants", "Add an assistant", "Register agent", "Register agent provider", "Remove an assistant", "Turn on in Agent", "Turn off in Agent", "Enable in Agent", "Disable in Agent", "Sign in to an assistant", "AI services", "AI service", "Connect an AI service", "Spending limit", "Spending limit per run", "Cost limit", "Budget", "What a run costs", "Cheaper model", "Use a cheaper model for easy steps", "Easy steps", "Save money", "Backup model", "Fallback model", "If a model is down", "Model is down", "Model is busy", "Get a key", "LM Studio", "Check a service", "Is my AI service working"],
  agents: ["Connected agents", "Outside agents", "MCP clients", "Connect an agent", "CLI", "Claude Code", "Streamable HTTP", "Requests", "Revoke", "Codex config", "Connect Codex", "Cursor", "Connect Cursor", "Any MCP client", "Claude Code over HTTP", "Agent token", "Agent tools", "Tools it can use", "Calls this week", "Connected agent detail", "Set up another agent", "What agents can do", "Capabilities", "Agent abilities", "Platform tools", "Add Platform tools", "Mini asks first"],
  changes: ["Settings history", "Changes", "What changed", "Recent changes", "Undo a setting", "Undo a change", "Reset a section", "Reset an app's settings", "Previous value", "Clear the list of changes"],
  apps: ["Apps", "App permissions", "What each app may use", "App access", "Permissions of apps", "Space used by apps", "App storage", "App size", "Storage", "Which apps can use the microphone", "Which apps can use files", "Take back a permission", "Revoke"],
  vault: ["Passwords", "Logins", "Keys", "Secrets", "Notes", "Make a strong password", "Password generator"],
  privacy: ["Where your data lives", "Encryption", "Protection", "Passphrase", "Recovery key", "Lock", "Lock now", "Auto-lock", "Lock when I am away", "Lock on sleep", "Touch ID", "Use Touch ID", "Computer password", "Fingerprint", "Presenting", "Widgets on the lock screen", "Suggest widgets", "Who can receive private content", "Command line access", "External agents", "Scripts on this computer", "Other AI assistants", "Retention", "How long Mini keeps things", "Delete browsing data", "Delete history", "Time range", "Whose visits", "Agent's history", "What is deleted", "Cookies", "Agent storage", "Delete agent storage", "Clear history since", "What is sealed", "Backup", "Restore", "Import", "Export my data", "Data", "Keep my entries", "Journal entries", "Kept entries last", "Forget the journal", "Today's data receipt", "Data receipt", "What Mini keeps", "Receipt when it's ready", "Desk tape", "Forget the tape", "Forget this hour", "Forget today", "Show teammates what I have open", "Here now", "Who is here", "Teammates online", "Share my time zone", "Who's looking", "All widgets", "Glance-safe", "Someone beside me", "Treat no input as away", "Clipboard history", "Keep clipboard history", "Clear clipboard history", "Clipboard", "Pasteboard", "How your data is protected", "What is encrypted", "Layout history", "Forget layout history", "Keep titles in layout history", "Back up", "Last backup", "What is in a backup", "Import a backup", "Bring back a backup", "Look inside a backup", "Move to a new computer", "Undo a restore", "Export", "Delete the journal", "Delete the tape", "Delete recent moments", "Delete layout history", "Key check", "What your apps can touch", "What apps can reach", "How long to keep", "Automatic backup", "Automatic backups", "Back up automatically", "Scheduled backup", "Daily backup", "Weekly backup", "Backup every day", "Backup folder", "How many backups to keep", "Backup failed", "Kept copies", "Could not read", "Missing snippets", "Missing rooms", "Missing layouts"],
  accounts: ["Portal", "Connect a portal", "Organisation", "Organization", "Join", "Sign in", "Sign out", "Log out", "Logout", "Leave", "Required apps", "Agent rules", "Members share their own apps", "Share apps", "App approval", "Try the demo", "Demo organisation", "Demo organization", "Acme demo", "Demo portal", "Password", "Change password", "Sign out everywhere else", "Sign out other devices", "Other devices", "Lost device", ...JOIN_WORDS, ...ACCOUNT_OLD, "Try a demo organisation", "Signed in", "Who am I", "Your organisation decides these", "Audit log"],
  "mcp-servers": ["MCP servers", "MCP", "Tools for the agent", "Tools", "Servers", "Services and programs", "Add tools", "Add server", "What it can do", "Turn a tool off", "Sign in to a service", "Sign out of a service", "Keys and tokens", "Slack", "Figma", "Connect Slack", "Connect Figma", "Agent IDs", "Issuer address", "Discovery document", "Public keys", "Signing key", "IDs alive now", "Recent IDs"],
  labs: ["Labs", ...labWords.first, ...Object.keys(LAB_SET_WORDS), ...Object.keys(LAB_GROUP_WORDS), ...EXPERIMENTS, ...labWords.then, ...LABS_ONLY],
  developer: ["Developer mode", "Install from file", "Drop a package", "Choose a package file", "Link a dev app", "Publish", "Host", "Installed versions", "Call an action"],
};

/**
 * The rows that exist on a page, by the keyword that finds them (lower case) -> the row's id (`data-setting`, SettingsUi.tsx). A hit on one
 * of these opens the section and scrolls to the row, which lights up. Keywords with no row here open the section only.
 */
export const ROW_IDS: Record<string, Record<string, string>> = {
  appearance: { "theme maker": "theme-pack-builder", "make a theme": "theme-pack-builder", "bigger text": "text-size", zoom: "text-size", "zoom in": "text-size", "dark theme": "theme", "light theme": "theme", "night mode": "theme", theme: "theme", "dark mode": "theme", "light mode": "theme", appearance: "theme", color: "accent", colour: "accent", "accent color": "accent", "accent colour": "accent", "app icons": "icon-pack", "icon pack": "icon-pack", icons: "icon-pack", jelly: "icon-pack", "classic icons": "icon-pack", "theme pack": "theme-pack", "your packs": "theme-pack-add", "add theme.json": "theme-pack-add", "drop a theme file": "theme-pack-add", "colour theme": "theme-pack", "color theme": "theme-pack", density: "density", compact: "density", "reduce transparency": "transparency", blur: "transparency", "increase contrast": "contrast", "high contrast": "contrast", contrast: "contrast", "per-app looks": "app-looks", "per-app accent": "app-looks", "app look": "app-looks", look: "look", looks: "look", "auto rules": "auto-rules", "auto look": "auto-look", "automatic dark mode": "auto-look", "dark at night": "auto-look", schedule: "auto-rules", sundown: "auto-look", "display rules": "auto-rules", "window width rules": "auto-rules", motion: "motion", animation: "motion", animations: "motion", "reduce motion": "motion", "text size": "text-size", "font size": "text-size", "larger text": "text-size", sidebar: "sidebar", "when collapsed": "sidebar-collapse", "when hidden": "sidebar-collapse", "collapse sidebar": "sidebar-collapse", "hide sidebar": "sidebar-collapse", "sidebar icons": "sidebar-collapse", "sidebar toggle style": "sidebar-motion", "sidebar animation": "sidebar-motion", "overlay sidebar": "sidebar-motion", "instant sidebar": "sidebar-motion", "side panel": "side-panel", "right sidebar": "side-panel", inspector: "side-panel", "tools panel": "side-panel", "panel position": "side-panel", "sidebar color": "sidebar-color", "sidebar transparency": "sidebar-transparency", "sidebar layout": "sidebar-layout", "sidebar hover reveal": "sidebar-hover", "detached window sidebar": "detached-sidebar", "detached sidebar": "detached-sidebar", "row details": "sidebar-rows", "sidebar rows": "sidebar-rows", "sidebar row details": "sidebar-rows", "window sidebar context": "detached-sidebar", "app context": "detached-sidebar", "top-bar island": "island", island: "island", "top bar": "island", "search entry": "topbar-search", "search in the top bar": "topbar-search", "relay chip": "topbar-relay", "voice button": "topbar-voice", "hide the voice button": "topbar-voice", "running in the top bar": "topbar-now", "status items": "topbar-now", "timers in the top bar": "topbar-now", "next event in the top bar": "topbar-now", "liquid glass": "look", classic: "look", glass: "look", wallpaper: "theme-pack", reflections: "look", material: "material", "chrome material": "material", slate: "material", linen: "material", "glass on this machine": "glass-here", mica: "glass-here", frosted: "glass-here", fog: "look", "text contrast": "look", accessibility: "accessibility", "preview accessibility": "accessibility", "bigger targets": "targets", "hit targets": "targets", "larger buttons": "targets", "colour filter": "color-filter", "color filter": "color-filter", greyscale: "color-filter", grayscale: "color-filter", "check colour vision": "color-vision", "colour blindness": "color-vision", "color blindness": "color-vision", "colour blind": "color-vision", "color blind": "color-vision", "window backdrop": "window-backdrop", acrylic: "window-backdrop", backdrop: "window-backdrop", font: "font", typeface: "font", "system font": "font", "edge reveal": "sidebar-hover", "sidebar peek": "sidebar-hover", "sidebar in separate windows": "detached-sidebar", "what each row shows": "sidebar-rows", "live activity in the top bar": "island", "remote access button": "topbar-relay", ...rowsFor(LAYOUT_WORDS, "sidebar-layout"), ...rowsFor(RELAY_OLD, "topbar-relay"), "search button": "topbar-search", "dark": "theme" },
  general: { "spoken commands": "spoken-commands", "voice commands": "spoken-commands", "speak a command": "spoken-commands", "say a command": "spoken-commands", "where you are": "region", country: "region", region: "region", currency: "region", "date format": "region", "number format": "region", "decimal comma": "region", "time format": "region-clock", "12-hour clock": "region-clock", "24-hour clock": "region-clock", "12 hour clock": "region-clock", "24 hour clock": "region-clock", clock: "region-clock", "first day of the week": "region-week", "week starts on": "region-week", "open at login": "login-start", autostart: "login-start", quit: "background", "close the window": "background", reset: "changed-settings", "factory reset": "changed-settings", "start over": "changed-settings", import: "bring-in", help: "welcome-tour", startup: "login-start", "start page": "start-page", "reopen windows and tabs": "reopen-windows", "layout mode": "layout-mode", "focus mode": "layout-mode", "single surface": "layout-mode", "my layout": "my-layout", "edit layout": "my-layout", "revert layout": "my-layout", quicklinks: "quicklinks", palette: "quicklinks", "welcome tour": "welcome-tour", "replay tour": "welcome-tour", background: "background", "keep mini running": "keep-running", "start mini at login": "login-start", "island": "island-notch", "notch": "island-notch", "dynamic island": "island-notch", login: "login-start", "bring your things from other apps": "bring-in", "bring my things": "bring-in", "import from another app": "bring-in", "import files": "bring-in", "google takeout": "bring-in", "move in from another browser": "move-in", "import from another browser": "move-in", "import bookmarks": "move-in", "edit seasons": "seasons", "season schedule": "seasons", "show tips": "tips", "don't show tips": "tips", tips: "tips", "tips so far": "tips-so-far", "past tips": "tips-so-far", "find a tip again": "tips-so-far", hints: "tips", "first-run hints": "tips", "first week": "tips", "suggested steps": "tips", "command bar suggestions": "tips", window: "start-in-strip", "start in the launcher strip": "start-in-strip", "start in the strip": "start-in-strip", "launcher strip": "start-in-strip", strip: "start-in-strip", "open as a strip": "start-in-strip", "your launcher": "launcher", "reset the launcher": "launcher-reset", "pick up again": "launcher-pick-up", "opened from the launcher": "launcher-pick-up", "what is next": "launcher-next-up", "next event in the launcher": "launcher-next-up", "missed reminders": "launcher-next-up", "recent things in the launcher": "launcher-pick-up", "launcher commands": "launcher", "commands of your own": "launcher-make", "your commands": "launcher-make", "new command": "launcher-make", "hidden from the launcher": "launcher", aliases: "launcher", "pinned in the command bar": "palette-pins", "pinned results": "palette-pins", "pin to the top": "palette-pins", unpin: "palette-pins", "unpin all": "palette-pins", "palette pins": "palette-pins", "new tab start page": "start-page", "links from other apps": "link-apps", "open links with": "link-apps", "link handler": "link-apps", "which app opens links": "link-apps", "ask every time": "link-apps", "start with the sidebar only": "start-in-strip", "changed from default": "changed-settings", "save my settings": "settings-save", "export settings": "settings-save", "settings file": "settings-save", "back up settings": "settings-save", "copy settings to another computer": "settings-save", "bring settings back": "settings-bring", "import settings": "settings-bring", "restore settings": "settings-bring", "load settings": "settings-bring", "undo settings file": "settings-bring", "settings profile": "profile-new", "profiles": "profile-new", "make a profile": "profile-new", "new profile": "profile-new", "switch profile": "profile-new", "work and evening": "profile-new", "undo the switch": "profile-new", "recent answers": "launcher-answers", "changed settings": "changed-settings", "what i changed": "changed-settings", "put settings back": "changed-settings", "reset settings": "changed-settings", "reset all settings": "changed-settings", "restore defaults": "changed-settings", "default settings": "changed-settings", "import quicklinks": "quicklinks", "export quicklinks": "quicklinks", "homepage": "start-page", "home page": "start-page" },
  tabs: {tabs: "tab-layout", "tab layout": "tab-layout", "horizontal tabs": "tab-layout", "sidebar tabs": "tab-layout", "top bar tabs": "tab-layout", "open new tabs at the top": "tab-new-top", "new tabs in the current group": "tab-new-group", "group new tabs": "tab-new-group", "sleep idle tabs": "tab-sleep", "tab sleep": "tab-sleep", "inactive tabs": "tab-tidy-days", "tidy tabs": "tab-tidy-auto", "tidy inactive tabs automatically": "tab-tidy-auto", "tabs kept awake": "tab-memory", "tab memory limit": "tab-memory", "offer to tidy untouched tabs": "tab-tidy-offer", "tidy offer": "tab-tidy-offer", "untouched tabs": "tab-tidy-offer"},
  shortcuts: { gestures: "gestures", swipe: "gestures", trackpad: "gestures", pinch: "gestures", "double-click": "gestures", "middle-click": "gestures", "reset gestures": "gestures-reset", shortcuts: "shortcuts-list", "keyboard shortcuts": "shortcuts-list", keys: "shortcuts-list", hotkeys: "shortcuts-list", "key bindings": "shortcuts-list", "find an action": "find-action", "find by key": "find-action", "what a key does": "find-action", "record a shortcut": "shortcuts-list", "change a key": "shortcuts-list", conflicts: "shortcuts-list", "reset every key": "shortcuts-reset-all", "hyper key": "hyper-key", "caps lock is hyper": "hyper-caps", "hold hyper": "hyper-hold", "hyper map": "hyper-hold", "keep the map lit": "hyper-lit", "spare key for shortcuts": "hyper-key", "show the shortcut map": "hyper-hold", "mouse": "gestures" },
  menubar: { "menu bar": "menubar", tray: "menubar", popover: "menubar", "customize menu bar": "menubar", "menu bar widgets": "menubar-widgets", "widgets in the popover": "menubar-widgets", "quick actions": "menubar-actions", "pin an action": "menubar-actions", "activities and status": "menubar-apps", "hide an app's activities": "menubar-apps", "status items": "menubar-apps", "reset menu bar": "menubar", "menu bar shortcut": "menubar-key", "open the menu bar from any app": "menubar-key" },
  notifications: { "mute notifications": "dnd", "show notifications": "show-notifications", "show details": "notification-details", "do not disturb": "dnd", "follow do not disturb": "follow-dnd", "count only what waits on you": "inbox-waiting", "what an app sends you": "inbox-apps", "app updates": "inbox-apps", "everything an app sends": "inbox-apps", "records you follow": "inbox-records", "tell me what is new": "inbox-records", "stop following": "inbox-records", "inbox bell": "inbox-waiting", badge: "inbox-waiting", "unread count": "inbox-waiting", "team updates": "inbox-waiting", alerts: "topbar-alerts", "top bar alerts": "topbar-alerts", banners: "show-notifications", "notifications from each app": "notification-apps", "sound when an agent finishes": "agent-finished-sound", chime: "agent-finished-sound", "turn off all alerts": "topbar-alerts", "notifications off": "show-notifications", "turn notifications off": "show-notifications", "what each app may show": "notification-apps", "alerts in the top bar": "topbar-alerts", "mute an app": "notification-apps" },
  lasso: { lasso: "lasso-enabled", selection: "lasso-enabled", "show lasso": "lasso-enabled", "answers appear": "lasso-answer", shortcuts: "lasso-shortcuts", summarize: "lasso-shortcuts", translate: "lasso-shortcuts", explain: "lasso-shortcuts", highlight: "lasso-shortcuts", "search the web": "lasso-shortcuts", "save to notes": "lasso-shortcuts", "ask the agent": "lasso-shortcuts", "add shortcut": "lasso-shortcuts", "restore built-in shortcuts": "lasso-shortcuts", "only on these sites": "lasso-shortcuts", "show shortcuts when i select something": "lasso-enabled" },
  voice: { "voice speed": "voice-rate", "talk shortcut": "voice-shortcut", "voice shortcut": "voice-shortcut", microphone: "voice-input", "input device": "voice-input", "speech engine": "voice-engine", recognition: "voice-engine", "speak replies": "voice-speak", voice: "voice-voice", "text to speech": "voice-voice", "speaking rate": "voice-rate", "noise gate": "voice-noise", echo: "voice-noise", "say what it is doing": "voice-narrate", "how much to say": "voice-narration", "send after i stop talking": "voice-autosend", "preview voice": "voice-rate", "test the microphone": "voice-test", "mic test": "voice-test", "microphone level": "voice-test", "speech recognition": "voice-engine", "ignore noise and echo": "voice-noise", "when a session starts": "voice-wake", "listen at once": "voice-wake", "wait for a tap": "voice-wake", "after mini answers": "voice-after", "keep listening": "voice-after", "mic": "voice-input" },
  workspaces: { "personal workspaces": "local-workspaces", "local workspaces": "local-workspaces", "new workspace": "new-workspace", folders: "new-workspace", "team folder": "team-folders", "shared folder": "team-folders", "on this mac": "local-workspaces", "remove workspace": "local-workspaces", "delete workspace": "local-workspaces", "removed workspaces": "kept-workspaces", "add back a workspace": "kept-workspaces", "on this computer": "local-workspaces" },
  engine: { "browser engine": "default-engine", "default engine": "default-engine", webkit: "engines-list", chromium: "engines-list", cef: "engines-list", "engine packs": "engines-list", "download engine": "engines-list", "engine per site": "engine-sites", "site engine rules": "engine-sites", "always open this site in": "engine-sites", "engine out of date": "engines-list", "engine too old": "engines-list", "update engine": "engines-list", "check for engine updates": "engines-list", "ask before opening in another engine": "engine-ask", "ways mini can browse": "engines-list", ...rowsFor(ENGINE_OLD, "engines-list") },
  handoff: { "hand-off": "keep-stones", handoff: "keep-stones", cairn: "keep-stones", stones: "kept-stones", "keep my stones": "keep-stones", "kept stones": "kept-stones", "paired devices": "paired-devices", devices: "paired-devices", "revoke a device": "paired-devices" },
  diagnostics: { "host and shell": "diagnostics-summary", "copy diagnostics": "diagnostics-summary", "system monitor": "system-monitor", memory: "system-monitor", processor: "system-monitor", cpu: "system-monitor", "disk space": "system-monitor", logs: "logs", "verbose logs": "logs", "reveal log folder": "logs", "copy logs": "logs", "services and background tasks": "open-running", "record a slow moment": "slow-moment", slow: "slow-moment", lag: "slow-moment", "performance recording": "slow-moment", ...rowsFor(SYSMON_WORDS, "system-monitor"), "mini right now": "diagnostics-summary" },
  running: { services: "running-list", "background tasks": "running-list", "keep running": "running-how", stop: "running-list", pause: "running-list", resume: "running-list", "run now": "running-list" },
  about: { licence: "licence", notice: "notice", "third-party software": "third-party", "engine packs": "engine-packs", "system components": "system-components", "where your data lives": "data-location", "data folder": "data-location", "profile folder": "data-location", mini_home: "data-location", "copy path": "data-location", "log folder": "data-logs", uninstall: "data-uninstall", "uninstalling mini": "data-uninstall", "delete data": "data-delete", "delete my data": "data-delete", "remove mini's data": "data-delete", "mini updates": "app-update", "check for updates": "app-update", updates: "app-update", "check automatically": "app-update-auto", version: "about-version", "copy version": "about-version", "build number": "about-build", "shell build": "about-build", "this build": "about-build", "host version": "about-host", "engine version": "about-engine", "how updates install": "app-update-manual", "open release page": "app-update-manual", "release page": "app-update-manual", "install an update": "app-update-manual", "copy details for a report": "about-version", "report a problem": "about-version", "bug report": "about-version", feedback: "about-version", "technical details": "about-build", "licences and credits": "licence" },
  agent: { "apps agents may use": "agent-apps", "app limits": "agent-apps", "limit an app": "agent-apps", "block an app": "agent-apps", "read only app": "agent-apps", "default mode": "agent-mode", "ask mode": "agent-mode", trust: "trust", ledger: "trust", "lasting yes": "trust", "strike a yes": "trust", rules: "rules", "add rule": "add-rule", approvals: "rules", permissions: "rules", "advanced rules": "rules", "trust ledger": "trust", "restore a yes": "trust", "renew a yes": "trust", "give them 30 days": "trust", "keep 30 days": "trust", "forgive a rewind": "trust", "export lines": "trust", "add a line": "trust", blocks: "trust", "what you've allowed": "trust", "what the agent may do without asking": "trust", "remove a permission": "trust", "add a permission": "trust", "restore a permission": "trust", "renew a permission": "trust", "allowed": "trust", "blocked": "trust", "export this list": "trust" },
  models: { runtime: "add-acp", "detected agents": "detected-rescan", "registered agents": "add-acp", acp: "add-acp", "agent harness": "agent-harness", harness: "agent-harness", "built-in loop": "agent-harness", "which engine runs": "agent-harness", "set up another harness": "agent-harness-add", detected: "detected-rescan", rescan: "detected-rescan", "detected on this computer": "detected-rescan", "coding agents": "detected-rescan", "environment key": "detected-rescan", "agent providers": "add-acp", "local runtime": "add-acp", "acp registry": "add-acp", codex: "add-acp", chatgpt: "add-acp", claude: "add-acp", antigravity: "add-acp", pi: "add-acp", opencode: "add-acp", hermes: "add-acp", providers: "providers", "api key": "add-provider", routing: "routing", ollama: "providers", anthropic: "providers", openai: "providers", "add provider": "add-provider", "change key": "providers", "edit models": "providers", "add a model": "providers", "remove a model": "providers", "change api key": "providers", "replace a key": "providers", "chat model": "routing-chat", "agent model": "routing-agent", "code model": "routing-code", "private model": "routing-private", "which model does what": "routing", "which assistant runs your chats": "agent-harness", "mini's own assistant": "agent-harness", "set up another assistant": "agent-harness-add", "found on this computer": "detected-rescan", "other assistants": "add-acp", "add an assistant": "add-acp", "register agent": "add-acp", "register agent provider": "add-acp", "remove an assistant": "add-acp", "turn on in agent": "add-acp", "turn off in agent": "add-acp", "enable in agent": "add-acp", "disable in agent": "add-acp", "sign in to an assistant": "add-acp", "ai services": "providers", "ai service": "add-provider", "connect an ai service": "add-provider", "spending limit": "run-spending-limit", "spending limit per run": "run-spending-limit", "cost limit": "run-spending-limit", budget: "run-spending-limit", "what a run costs": "run-costs", "cheaper model": "run-easy-steps", "use a cheaper model for easy steps": "run-easy-steps", "easy steps": "run-easy-steps", "save money": "run-costs", "backup model": "backup-model", "fallback model": "backup-model", "if a model is down": "backup-model", "model is down": "backup-model", "model is busy": "backup-model", "get a key": "add-provider", "lm studio": "add-provider", "check a service": "providers", "is my ai service working": "providers" },
  agents: { "connected agents": "connected-agents", "outside agents": "connected-agents", "mcp clients": "connect-mcp-stdio", "connect an agent": "connect-agent", cli: "connect-agent", "claude code": "connect-claude-code", "streamable http": "connect-mcp-http", requests: "agent-requests", revoke: "connected-agents", "codex config": "connect-codex", "connect codex": "connect-codex", cursor: "connect-cursor", "connect cursor": "connect-cursor", "any mcp client": "connect-mcp-stdio", "claude code over http": "connect-claude-code-http", "agent token": "connect-claude-code-http", "agent tools": "connect-agent-tools", "tools it can use": "connect-agent-tools", "calls this week": "connected-agents", "connected agent detail": "connected-agents", "set up another agent": "connect-agent", "what agents can do": "agent-abilities-list", capabilities: "agent-abilities-list", "agent abilities": "agent-abilities", "platform tools": "platform-tools", "add platform tools": "platform-tools", "mini asks first": "agent-abilities-rules" },
  "mcp-servers": { "mcp servers": "mcp-servers-list", tools: "mcp-servers-list", servers: "mcp-servers-list", "services and programs": "mcp-servers-list", "what it can do": "mcp-servers-list", "turn a tool off": "mcp-servers-list", "sign in to a service": "mcp-servers-list", "sign out of a service": "mcp-servers-list", "add tools": "add-server", "add server": "add-server", "keys and tokens": "mcp-secrets", slack: "add-server", figma: "add-server", "connect slack": "add-server", "connect figma": "add-server", "agent ids": "agent-ids-issuer", "issuer address": "agent-ids-issuer", "discovery document": "agent-ids-discovery", "public keys": "agent-ids-keys", "signing key": "agent-ids-rotate", "ids alive now": "agent-ids-live", "recent ids": "agent-ids-recent" },
  changes: { "settings history": "settings-changes", changes: "settings-changes", "what changed": "settings-changes", "recent changes": "settings-changes", "undo a setting": "settings-changes", "undo a change": "settings-changes", "previous value": "settings-changes", "reset a section": "settings-reset-part", "reset an app's settings": "settings-reset-part", "clear the list of changes": "settings-changes-kept" },
  apps: { apps: "apps-use", "app permissions": "apps-use", "what each app may use": "apps-use", "app access": "apps-use", "permissions of apps": "apps-use", "which apps can use the microphone": "apps-use", "which apps can use files": "apps-use", "take back a permission": "apps-use", revoke: "apps-use", "space used by apps": "apps-space", "app storage": "apps-space", "app size": "apps-space", storage: "apps-space" },
  vault: { passwords: "vault-items", logins: "vault-items", keys: "vault-items", secrets: "vault-items", notes: "vault-items", "make a strong password": "vault-items", "password generator": "vault-items" },
  privacy: { import: "backup-restore", cookies: "delete-history-kinds", "show teammates what i have open": "show-open-to-team", "here now": "show-open-to-team", "who is here": "show-open-to-team", "teammates online": "show-open-to-team", "share my time zone": "show-open-to-team", "where your data lives": "data-location-link", encryption: "protection", protection: "protection", passphrase: "passphrase", "recovery key": "recovery-key", lock: "lock", "lock now": "lock-now", "auto-lock": "lock-idle", "lock when i am away": "lock-idle", "lock on sleep": "lock-sleep", "touch id": "lock-touch-id", "use touch id": "lock-touch-id", fingerprint: "lock-touch-id", presenting: "presenting", "widgets on the lock screen": "widgets-locked", "suggest widgets": "widget-suggestions", "who can receive private content": "release", "command line access": "release-cli", "scripts on this computer": "release-cli", "other ai assistants": "release-mcp", "external agents": "release-mcp", retention: "retention", "how long mini keeps things": "retention", "delete browsing data": "delete-history", "delete history": "delete-history", "time range": "delete-history-range", "whose visits": "delete-history-who", "agent's history": "delete-history-who", "what is deleted": "delete-history-kinds", "agent storage": "delete-history-agent-storage", "delete agent storage": "delete-history-agent-storage", "clear history since": "delete-history-range", "what is sealed": "sealed", "what is encrypted": "sealed", backup: "backup-make", restore: "backup-restore", "export my data": "export-data", "keep my entries": "journal-keep", "journal entries": "journal-keep", "kept entries last": "journal-keep-for", "forget the journal": "journal-forget", "today's data receipt": "receipt", "data receipt": "receipt", "what mini keeps": "receipt", "receipt when it's ready": "receipt-daily-note", "desk tape": "tape-forget-recent", "forget the tape": "tape-forget", "forget this hour": "tape-forget-recent", "forget today": "tape-forget-recent", "who's looking": "glance-audience", "glance-safe": "glance-audience", "someone beside me": "glance-audience", "treat no input as away": "glance-away-after", "clipboard history": "clipboard-keep", "keep clipboard history": "clipboard-keep", "clear clipboard history": "clipboard-clear", clipboard: "clipboard-keep", pasteboard: "clipboard-clear", "how your data is protected": "protection", "layout history": "forget-layout-history", "forget layout history": "forget-layout-history", "keep titles in layout history": "layout-history-titles", "back up": "backup-make", "last backup": "backup-make", "automatic backup": "backup-auto", "automatic backups": "backup-auto", "back up automatically": "backup-auto", "scheduled backup": "backup-auto", "daily backup": "backup-auto", "weekly backup": "backup-auto", "backup every day": "backup-auto", "backup folder": "backup-auto", "how many backups to keep": "backup-auto", "backup failed": "backup-auto", "what is in a backup": "backup-make", "import a backup": "backup-restore", "bring back a backup": "backup-restore", "look inside a backup": "backup-restore", "move to a new computer": "backup-restore", "undo a restore": "backup-restore", "kept copies": "backup-kept", "could not read": "backup-kept", "missing snippets": "backup-kept", "missing rooms": "backup-kept", "missing layouts": "backup-kept", export: "export-data", "delete the journal": "journal-forget", "delete the tape": "tape-forget", "delete recent moments": "tape-forget-recent", "delete layout history": "forget-layout-history", "key check": "recovery-key", "what your apps can touch": "touch-across", "what apps can reach": "touch-across", "how long to keep": "retention" },
  accounts: { ...Object.fromEntries(JOIN_WORDS.map((w) => [w.toLowerCase(), "connect-portal"])), "log out": "account-leave", logout: "account-leave", portal: "connect-portal", "connect a portal": "connect-portal", organisation: "account", organization: "account", join: "connect-portal", "sign in": "connect-portal", "sign out": "account-leave", leave: "account-leave", "signed in": "account-status", "who am i": "account-status", "required apps": "org-decides", "agent rules": "org-decides", "your organisation decides these": "org-decides", "audit log": "org-decides", "members share their own apps": "org-sharing", "share apps": "org-sharing", "app approval": "org-sharing", "try the demo": "demo-org", "demo organisation": "demo-org", "demo organization": "demo-org", "acme demo": "demo-org", "demo portal": "demo-org", password: "account-password", "change password": "account-password", "sign out everywhere else": "account-sessions", "sign out other devices": "account-sessions", "other devices": "account-sessions", "lost device": "account-sessions", ...rowsFor(ACCOUNT_OLD, "account"), "try a demo organisation": "demo-org" },
  labs: { ...lowered(LAB_GROUP_WORDS), labs: "labs", ...lowered(Object.fromEntries(EXPERIMENTS.map((w) => [w, "labs-experiments"]))), ...Object.fromEntries(Object.entries(LAB_WORDS).flatMap(([id, list]) => list.map((w) => [w.toLowerCase(), `lab-${id}`]))), ...lowered(LAB_SET_WORDS) },
  relay: { tunnel: "relay-status", "public url": "relay-url", "paired sessions": "relay-protocol", "start relay when mini starts": "relay-autostart", "keep this computer awake": "relay-awake", "tunnel details": "relay-tunnel-details", quic: "relay-transport", "tunnel transport": "relay-transport", cloudflare: "relay-dns-on", "1.1.1.1": "relay-dns-on", "ipv6 resolvers": "relay-dns-v6", "dns transport": "relay-dns-transport", "http/3": "relay-dns-transport", "test dns": "relay-test", "warp endpoint": "relay-warp", "open full mini": "relay-full", "remote control": "relay-remote", "device access": "relay-pair-scope", pairing: "relay-pair-link", "pairing link": "relay-pair-link", "reconnect without a new code": "relay-pair-remember", "persistent link": "relay-link-on", "your link": "relay-link-url", "follow host apps": "relay-follow", "remote access": "relay-status", "turn on remote access": "relay-status", "temporary address": "relay-kind", "your own domain": "relay-kind", "your own server": "relay-kind", "quick tunnel": "relay-kind", "named tunnel": "relay-kind", "choose your connection": "relay-kind", "address of this mini": "relay-url", "devices now": "relay-protocol", "turn on remote access when mini starts": "relay-autostart", "advanced connection options": "relay-transport", "test warp endpoint": "relay-warp", "remembered devices": "relay-devices", "forget a device": "relay-devices", "phone": "relay-status", "use mini on my phone": "relay-status" },
  developer: { "developer mode": "developer-mode", "install from file": "install-file", "drop a package": "install-file", "choose a package file": "install-file", "link a dev app": "link-dev-app", publish: "install-file", host: "host-status", "installed versions": "installed-versions", "call an action": "call-action" },
};

/** "Arrange Home" (state/homeArrange.ts), by what a person would call it. */
const HOME_WORDS = ["Hide sections on Home", "Home cover", "Apps on Home"];
SECTION_KEYWORDS.general?.push(...HOME_WORDS);
Object.assign(ROW_IDS.general ?? {}, rowsFor(HOME_WORDS, "arrange-home"));

// A row this desktop never shows is not findable here either: the words that only lead to it go with it.
if (linuxDesktop()) {
  for (const [section, rows] of Object.entries(ROW_IDS)) {
    const gone = Object.keys(rows).filter((k) => !rowHere(section, rows[k]));
    for (const k of gone) delete rows[k];
    if (gone.length) SECTION_KEYWORDS[section] = (SECTION_KEYWORDS[section] ?? []).filter((k) => !gone.includes(k.toLowerCase()));
  }
}

/**
 * Rows that are on their page only at times: while signed in, on one kind of computer, with a lab on, or once there is something to
 * list. A person who typed their name is still taken to the page; they are never offered beside another row, where nothing would light up.
 */
const AT_TIMES: ReadonlySet<string> = new Set([
  // sorted:begin
  "account",
  "account-leave",
  "account-password",
  "account-sessions",
  "account-status",
  "app-update-auto",
  "backup-kept",
  "backup-model",
  "clipboard-clear",
  "clipboard-keep",
  "engine-ask",
  "engine-sites",
  "forget-layout-history",
  "gestures-reset",
  "glance-audience",
  "glance-away-after",
  "hyper-caps",
  "hyper-hold",
  "hyper-key",
  "hyper-lit",
  "island-notch",
  "journal-forget",
  "journal-keep",
  "journal-keep-for",
  "kept-workspaces",
  "layout-history-titles",
  "link-apps",
  "lock-touch-id",
  "look",
  "material",
  "menubar-key",
  "move-in",
  "org-decides",
  "org-sharing",
  "relay-devices",
  "relay-follow",
  "relay-link-on",
  "relay-link-url",
  "relay-pair-link",
  "relay-pair-remember",
  "relay-pair-scope",
  "relay-protocol",
  "relay-tunnel-details",
  "relay-url",
  "routing",
  "routing-agent",
  "routing-chat",
  "routing-code",
  "routing-private",
  "seasons",
  "settings-reset-part",
  "show-open-to-team",
  "sidebar-transparency",
  "tab-tidy-auto",
  "tape-forget",
  "tape-forget-recent",
  "team-folders",
  "topbar-relay",
  "voice-narration",
  "window-backdrop",
  // sorted:end
]);
/** The words for a section's rows. Those of the kept copies are left out while there is none, since their row is not there then. */
function rowWords(s: SearchableSection): readonly string[] {
  const words = s.keywords ?? [...(SECTION_KEYWORDS[s.value] ?? []), ...namesOf(s.value).words];
  return s.value !== "privacy" || hasDamaged() ? words : words.filter((k) => rowFor("privacy", k) !== "backup-kept");
}
/**
 * The names written on a page's rows (rowNames.ts), so a setting is found by what it is called on the screen and not only by the
 * words kept for it above. One that is a word there already, or the name of the page itself, adds nothing.
 */
const NAMES = new Map<string, { words: readonly string[]; rows: Readonly<Record<string, string>> }>();
function namesOf(section: string): { words: readonly string[]; rows: Readonly<Record<string, string>> } {
  const known = NAMES.get(section);
  if (known) return known;
  const ids = section === "labs" ? {} : ROW_IDS[section] ?? {};
  const taken = new Set([...(SECTION_KEYWORDS[section] ?? []), ...sectionNames(section)].map((w) => w.toLowerCase()));
  const words: string[] = [], rows: Record<string, string> = {};
  for (const row of new Set(Object.values(ids))) {
    const name = ROW_NAMES[row];
    if (!name || taken.has(name.toLowerCase())) continue;
    taken.add(name.toLowerCase());
    words.push(name);
    rows[name.toLowerCase()] = row;
  }
  const made = { words, rows };
  NAMES.set(section, made);
  return made;
}
/** The row a word or a name opens on its page. */
const rowFor = (section: string, word: string): string | undefined => ROW_IDS[section]?.[word.toLowerCase()] ?? namesOf(section).rows[word.toLowerCase()];

/** A name or a word as the ranking reads it, kept from key to key: they are always the same few thousand. */
const SCORED = new Map<string, PaletteItem>();
function scored(title: string): PaletteItem {
  const kept = SCORED.get(title);
  if (kept) return kept;
  const item = { id: title, kind: "setting", title } as PaletteItem;
  SCORED.set(title, item);
  return item;
}

/** Matching sections, best first; each says which of its settings matched (when it was not the name). */
export function searchSettings(sections: readonly SearchableSection[], q: string): SettingsHit[] {
  const query = q.trim();
  if (!query) return [];
  const out: SettingsHit[] = [];
  const score = (title: string) => scoreItem(scored(title), query);
  for (const s of sections) {
    // The hand-kept words for the section's rows, then the few everyday words the nav model lists for it.
    const kws = [...rowWords(s), ...(navTabOf(s.value)?.keywords ?? [])];
    // Its own name counts in full; the name of the item it sits under a little less, so "priv" opens Privacy and data before Vault.
    const own = navTabOf(s.value)?.label;
    const byName = Math.max(0, ...searchNames(s).map((n) => (n === s.label || n === own ? score(n) : Math.round(score(n) * 0.95))));
    let best = { score: byName, match: undefined as string | undefined };
    // An experiment's name is often an everyday word ("Pair"), so the settings that mean it come before the experiment.
    const share = s.value === "labs" ? 0.7 : 0.9;
    const same = (k: string) => k.toLowerCase() === query.toLowerCase();
    // The name on the row it opens has the words typed, so a person sees why it is here: "Your own templates" for "template", not "Welcome home".
    const says = (k: string) => ((s.value === "labs" ? LAB_SAYS.get(k) : NAME_NOW.get(k)) ?? k).toLowerCase().includes(query.toLowerCase());
    for (const k of kws) {
      const sc = Math.round(score(k) * share);
      // As good as another one, but the very words typed ("run tests"): those are the ones meant.
      const tie = sc > 0 && sc === best.score && best.match;
      if (sc > best.score || (tie && !same(tie) && (same(k) || (says(k) && !says(tie))))) best = { score: sc, match: k };
    }
    // A nav word that names no row ("history") only says why the section is here, so it is not shown as if it were a setting.
    const row = best.match ? rowFor(s.value, best.match) : undefined;
    const navOnly = best.match && !(s.keywords ?? SECTION_KEYWORDS[s.value] ?? []).includes(best.match) && !row;
    if (best.score > 0) out.push({ value: s.value, label: s.label, icon: s.icon, match: best.match && !navOnly ? NAME_NOW.get(best.match) ?? best.match : undefined, ...(row ? { row } : {}), score: best.score });
  }
  // As good as each other: the one with the fewest words beyond the typed ones first ("Remote access" before "Remote access button").
  return out.sort((a, b) => b.score - a.score || (a.match && b.match ? a.match.length - b.match.length : 0));
}

/** At most this many settings of one page in the list, so a page with many never hides the next one. */
const ROWS_OF_A_PAGE = 3;
const plainWords = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * What Settings lists for the words typed: each matching page's best setting, as `searchSettings` finds it, and right under it the
 * other settings of that page the words name too ("backup" is Make a backup, Back up automatically and Restore from a backup, not only
 * the first). Every word typed has to start a word of the setting's name or of a word for it; a name that has them comes first.
 * Experiments keep to one: Labs has a search of its own.
 */
export function listSettings(sections: readonly SearchableSection[], q: string, /** At most this many of one page. */ most = ROWS_OF_A_PAGE): SettingsHit[] {
  const typed = plainWords(q);
  return searchSettings(sections, q).flatMap((hit) => {
    const section = sections.find((s) => s.value === hit.value);
    if (hit.value === "labs" || !ROW_IDS[hit.value] || !section || !typed.length) return [hit];
    const names = (text: string) => { const has = plainWords(text); return typed.every((t) => has.some((w) => w.startsWith(t))); };
    const more = new Map<string, SettingsHit>();
    for (const word of rowWords(section)) {
      const row = rowFor(hit.value, word);
      if (!row || row === hit.row || AT_TIMES.has(row) || more.has(row) || !ROW_NAMES[row]) continue;
      const own = names(ROW_NAMES[row]);
      if (own || names(word)) more.set(row, { value: hit.value, label: hit.label, icon: hit.icon, match: word, row, score: own ? 1 : 0 });
    }
    return [hit, ...[...more.values()].sort((a, b) => b.score - a.score).slice(0, most - 1)];
  });
}

// ---------------------------------------------------------------- things Mini has no setting for

/** A set is no lab, so its row has no name of its own to look up. */
const CODING_ROW = labSetId("coding");
/** Words people look for that Mini has no setting for: what to say, and the settings that come closest, as [section, row]. */
const NO_SETTING: readonly { words: readonly string[]; say: string; rows?: readonly (readonly [string, string])[] }[] = [
  { words: ["language", "languages", "translation"], say: "Mini has no language setting yet. It is in English." },
  { words: ["printer", "printers", "printing"], say: "Mini has no printer setting. Your computer's own settings have it." },
  { words: ["print", "print a page", "print page"], say: "There is nothing to set for printing. To print a web page, choose Print in Browser's menu." },
  { words: ["bluetooth", "wifi", "wi-fi", "brightness"], say: "Mini has no setting for this. Your computer's own settings have it." },
  { words: ["proxy", "proxy server", "http proxy", "vpn"], say: "Mini has no setting for this. Your computer's own settings have it." },
  { words: ["download", "downloads", "download folder", "downloads folder", "download location"], say: "Mini has no download setting. Browser saves files to your Downloads folder." },
  { words: ["time zone", "timezone", "time zones", "timezones"], say: "Mini uses your computer's time zone. This one shows a second:", rows: [["labs", "lab-secondclock"]] },
  { words: ["battery", "battery saver", "power", "power saving", "save power"], say: "Mini has no battery setting. This one saves power:", rows: [["tabs", "tab-sleep"]] },
  { words: ["sync", "cloud", "cloud sync", "icloud"], say: "Mini does not sync between computers. These come closest:", rows: [["privacy", "backup-make"], ["relay", "relay-status"]] },
  { words: ["default browser", "make default", "set as default browser"], say: "Mini cannot be your computer's default browser yet. This one sets how Mini opens pages:", rows: [["engine", "default-engine"]] },
  { words: ["search engine", "default search engine", "duckduckgo"], say: "The search engine is in Browser's own settings. Open Library, then Browser." },
  { words: ["pdf", "pdfs", "pdf links"], say: "What happens to a PDF link is in Browser's own settings. Open Library, then Browser." },
  { words: ["incognito", "private window", "private tab", "private browsing"], say: "There is nothing to turn on. Choose New private tab in Browser's menu." },
  { words: ["ad blocker", "ad block", "adblock", "adblocker", "ads", "block ads"], say: "Mini has no ad blocker. This one lists the other sites a page contacts:", rows: [["labs", "lab-xray"]] },
  { words: ["camera", "webcam"], say: "Mini has no camera setting. A website asks you before it uses your camera." },
  { words: ["scroll", "scrolling", "scroll speed", "scroll direction", "natural scrolling"], say: "Mini has no scroll setting. Your computer's own settings have it. This one is for swipes:", rows: [["shortcuts", "gestures"]] },
  { words: ["cursor", "pointer", "mouse pointer", "pointer size", "cursor size"], say: "The pointer's size and colour are in your computer's own settings. For the app named Cursor:", rows: [["agents", "connect-cursor"]] },
  { words: ["spell check", "spellcheck", "spelling", "autocorrect"], say: "Mini has no spell check setting. Your computer's own settings have it. This one fixes words you choose:", rows: [["labs", "lab-reword"]] },
  { words: ["remove app", "remove apps", "remove an app", "delete app", "delete apps", "uninstall app", "uninstall apps", "uninstall an app"], say: "Apps are removed in the Library. Open the app's page there and choose Uninstall." },
  { words: ["beta", "early access"], say: "Mini has no beta setting. New ideas to try are here:", rows: [["labs", "labs-all"]] },
  { words: ["full screen", "fullscreen"], say: "The window's own button makes it full screen. This one gives an app more room:", rows: [["appearance", "sidebar"]] },
];

/**
 * For words Mini has no setting for: one line that says so and the settings that come closest, with what an app's own page
 * lists under those words first. Undefined for everything else. Labs that only share a word are left out.
 */
export function noSettingFor(sections: readonly SearchableSection[], q: string): { say: string; hits: SettingsHit[] } | undefined {
  const query = q.trim().toLowerCase();
  // Always there, so there is nothing to turn on: where it is, and the coding switches that come closest (state/codingFinds.ts).
  // Also while the words are being typed, as long as no setting answers to them.
  const coding = CODING_FINDS.find((f) => f.words.includes(query)) ?? (query.length > 4 ? CODING_FINDS.find((f) => f.words.some((w) => w.startsWith(query)) && !searchSettings(sections, q).length) : undefined);
  const note = coding ? { say: coding.say, rows: [...coding.labs, CODING_ROW].map((row) => ["labs", row] as const) } : NO_SETTING.find((n) => n.words.includes(query));
  if (!note) return undefined;
  const own = searchSettings(sections, q).filter((h) => h.value.startsWith("page:"));
  // An app that has the setting is the answer, so nothing says that there is none.
  if (own.length) return undefined;
  return { say: note.say, hits: (note.rows ?? []).flatMap(([value, row]) => {
    const s = sections.find((x) => x.value === value);
    return s ? [{ value, label: s.label, icon: s.icon, row, ...(row === CODING_ROW ? { match: "Coding set" } : {}), score: 0 }] : [];
  }) };
}

// ---------------------------------------------------------------- close matches, for when nothing matches

/** Words that do not say which setting is meant ("turn off the ..."). */
const SMALL_WORDS: ReadonlySet<string> = new Set(["a", "an", "the", "my", "me", "i", "to", "in", "on", "off", "of", "for", "and", "or", "is", "it", "how", "do", "turn", "set", "change", "make", "use", "with", "from", "setting", "settings"]);
const wordsOf = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** How many typing slips two words are apart: a letter missing, added or changed, or two neighbours swapped. */
export const slips = (a: string, b: string): number => slipsBetween(a, b, Infinity);

/** How close a typed word is to a word of a setting's name, 0 (not) to 1 (the same). A short word has to be typed right. */
export function closeness(typed: string, word: string): number {
  if (typed === word) return 1;
  if (typed.length >= 3 && word.startsWith(typed)) return 0.9;
  if (word.length >= 4 && typed.startsWith(word)) return 0.8;
  const may = typed.length >= 8 ? 2 : typed.length >= 4 ? 1 : 0;
  if (!may || word.length < 4 || Math.abs(typed.length - word.length) > may) return 0;
  const n = slips(typed, word);
  return n <= may ? 0.8 - n * 0.1 : 0;
}

/**
 * The settings closest to words that match nothing ("passwrod", "dark theme"), best first, at most `max`. A word may hold a
 * typing slip, and not every word has to be found. Labs come after everyday settings that are as close.
 */
export function nearSettings(sections: readonly SearchableSection[], q: string, max = 4): SettingsHit[] {
  const typed = wordsOf(q).filter((w) => !SMALL_WORDS.has(w));
  if (!typed.length) return [];
  const best = new Map<string, SettingsHit>();
  for (const s of sections) {
    const names = new Set(searchNames(s));
    for (const text of new Set([...names, ...rowWords(s)])) {
      const has = wordsOf(text);
      const found = typed.map((t) => Math.max(0, ...has.map((w) => closeness(t, w))));
      const share = found.reduce((a, b) => a + b, 0) / typed.length;
      if (share < 0.4) continue;
      const score = share - 0.02 * Math.max(0, has.length - found.filter(Boolean).length) - (s.value === "labs" ? 0.2 : 0);
      const row = names.has(text) ? undefined : rowFor(s.value, text);
      const key = `${s.value} ${row ?? ""}`;
      if (score > (best.get(key)?.score ?? 0)) best.set(key, { value: s.value, label: s.label, icon: s.icon, match: names.has(text) ? undefined : NAME_NOW.get(text) ?? text, ...(row ? { row } : {}), score });
    }
  }
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, max);
}

/** Where the typed words sit in `text`, as [start, end), at the start of a word when there is one there. Null when the match was a looser one. */
export function markRange(text: string, q: string): [number, number] | null {
  const query = q.trim().toLowerCase();
  if (!query) return null;
  const low = text.toLowerCase();
  if (low.length !== text.length) return null;
  const at = low.startsWith(query) ? 0 : low.indexOf(` ${query}`) + 1 || low.indexOf(query);
  return at < 0 ? null : [at, at + query.length];
}

/** Arrow-key movement through the results: wraps, and starts at the top. */
export function stepIndex(cur: number, count: number, dir: 1 | -1): number {
  if (count <= 0) return -1;
  if (cur < 0) return dir > 0 ? 0 : count - 1;
  return (cur + dir + count) % count;
}
