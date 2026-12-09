// Settings instant search (G4): each section's name plus the settings it holds, ranked by the palette's scorer.
// Pure, so the filter and its keyboard model are tested without the page.
import { scoreItem, type PaletteItem } from "../../state/rank";

export interface SettingsHit { value: string; label: string; icon: string; match?: string; /** The row to scroll to and light up once the section is open. */ row?: string; score: number }
export interface SearchableSection { value: string; label: string; icon: string; keywords?: string[] }

/** The settings inside each built-in section, in the words their rows use. */
export const SECTION_KEYWORDS: Record<string, string[]> = {
  appearance: ["Theme", "Appearance", "Dark mode", "Light mode", "Accent color", "Accent colour", "Theme pack", "Colour theme", "Color theme","Density", "Compact", "Reduce transparency", "Increase contrast", "High contrast", "Contrast", "Per-app looks", "Per-app accent", "App look", "Look", "Looks", "Auto rules", "Auto look", "Automatic dark mode", "Dark at night", "Schedule", "Sundown", "Display rules", "Window width rules", "Motion", "Reduce motion", "Text size", "Font size", "Larger text", "Sidebar", "Sidebar color", "Sidebar transparency", "Sidebar layout", "Sidebar hover reveal", "Detached window sidebar", "detached sidebar", "window sidebar context", "app context", "Top-bar island", "Island", "Top bar", "Liquid Glass", "Classic", "Glass", "Wallpaper", "Reflections", "Glass on this machine", "Mica", "Frosted", "Fog", "Text contrast"],
  general: ["Start page", "Reopen windows and tabs", "Layout mode", "Focus mode", "Single surface", "My layout", "Edit layout", "Revert layout", "Quicklinks", "Palette", "Welcome tour", "Replay tour", "Background", "Keep Mini running", "Start Mini at login", "Login", "Island", "Notch", "Dynamic Island"],
  shortcuts: ["Shortcuts", "Keyboard shortcuts", "Keys", "Hotkeys", "Key bindings", "Find an action", "Record a shortcut", "Change a key", "Conflicts", "Reset every key", "Hyper key", "Caps Lock is Hyper", "Hold Hyper", "Hyper map", "Keep the map lit"],
  notifications: ["Show notifications", "Show details", "Do Not Disturb", "Follow Do Not Disturb", "Alerts", "Top bar alerts", "Banners"],
  lasso: ["Lasso", "Selection", "Shortcuts", "Show Lasso", "Answers appear", "Summarize", "Translate", "Explain", "Highlight", "Search the web", "Save to Notes", "Ask the Agent", "Add shortcut", "Restore built-in shortcuts", "Only on these sites"],
  voice: ["Talk shortcut", "Voice shortcut", "Microphone", "Input device", "Speech engine", "Recognition", "Speak replies", "Voice", "Text to speech", "Speaking rate", "Noise gate", "Echo", "Say what it is doing", "Send after I stop talking", "Preview voice"],
  workspaces: ["Local workspaces", "New workspace", "Folders", "On this Mac"],
  engine: ["Browser engine", "Default engine", "WebKit", "Chromium", "CEF", "Engine packs", "Download engine", "Ask before opening in another engine"],
  handoff: ["Hand-off", "Handoff", "Cairn", "Stones", "Keep my stones", "Kept stones", "Paired devices", "Devices", "Revoke a device"],
  relay: ["Cloudflare", "DNS", "1.1.1.1", "Tunnel", "Remote access", "Pairing", "HTTP/3", "QUIC"],
  diagnostics: ["System Monitor", "Memory", "Processor", "CPU", "Disk space", "Logs", "Verbose logs", "Reveal log folder", "Copy logs", "Widget costs", "Services and background tasks"],
  running: ["Services", "Background tasks", "Keep running", "Stop", "Pause", "Resume", "Run now"],
  about: ["Version", "Licence", "Notice", "Third-party software", "Engine packs", "System components", "Updates"],
  agent: ["Default mode", "Ask mode", "Trust", "Ledger", "Lasting yes", "Strike a yes", "Rules", "Add rule", "Approvals", "Permissions"],
  models: ["Detected", "Rescan", "Detected on this Mac", "Coding agents", "Environment key", "Agent providers", "Local runtime", "ACP Registry", "Codex", "ChatGPT", "Claude", "Antigravity", "Pi", "OpenCode", "Hermes", "Providers", "API key", "Routing", "Ollama", "Anthropic", "OpenAI", "Add provider", "Chat model", "Agent model", "Code model", "Private model"],
  agents: ["Connected agents", "Outside agents", "MCP clients", "Connect an agent", "CLI", "Claude Code", "Streamable HTTP", "Requests", "Revoke"],
  "mcp-servers": ["MCP servers", "Tools", "Servers", "Add server", "Keys and tokens"],
  vault: ["Passwords", "Logins", "Keys", "Secrets", "Notes"],
  privacy: ["Encryption", "Protection", "Passphrase", "Recovery key", "Lock", "Lock now", "Auto-lock", "Lock when I am away", "Lock on sleep", "Presenting", "Widgets on the lock screen", "Suggest widgets", "Who can receive private content", "Command line access", "External agents", "Retention", "How long Mini keeps things", "Delete browsing data", "Delete history", "Time range", "Clear history since", "What is sealed", "Backup", "Restore", "Export my data", "Data", "Keep my entries", "Journal entries", "Kept entries last", "Forget the journal"],
  accounts: ["Portal", "Connect a portal", "Organisation", "Organization", "Join", "Sign in", "Sign out", "Leave", "Required apps", "Agent rules"],
  labs: ["Labs", "Stain", "Visible hands", "Grab to steer", "Kin", "Pull a thread", "Change it by pointing", "Point to change", "Passing paper", "Lend a pane", "Customs", "What it can touch", "The bar knows the pane", "Pre-mended", "Look again", "Half-remembered", "Living seams", "Gravity", "Ask from where it asked", "Replay", "Tide", "Copy as call", "Hyper key", "Cairn", "Stones", "Journal", "Pair", "Stream", "Gathered highlights", "Highlights", "Talk and point", "Point while you talk", "Shades", "Message box", "Tag a bot on the board", "Board bots", "Crew", "Sub-agents at once", "Experiments"],
  developer: ["Developer mode", "Install from file", "Link a dev app", "Publish", "Host", "Installed versions", "Call an action"],
};

/**
 * The rows that exist on a page, by the keyword that finds them (lower case) -> the row's id (`data-setting`, SettingsUi.tsx). A hit on one
 * of these opens the section and scrolls to the row, which lights up. Keywords with no row here open the section only.
 */
export const ROW_IDS: Record<string, Record<string, string>> = {
  appearance: { theme: "theme", "dark mode": "theme", "light mode": "theme", appearance: "theme", "accent color": "accent", "accent colour": "accent", "theme pack": "theme-pack", "colour theme": "theme-pack", "color theme": "theme-pack",density: "density", compact: "density", "reduce transparency": "transparency", "increase contrast": "contrast", "high contrast": "contrast", contrast: "contrast", "per-app looks": "app-looks", "per-app accent": "app-looks", "app look": "app-looks", look: "look", looks: "look", "auto rules": "auto-rules", "auto look": "auto-look", "automatic dark mode": "auto-look", "dark at night": "auto-look", schedule: "auto-rules", sundown: "auto-look", "display rules": "auto-rules", "window width rules": "auto-rules", motion: "motion", "reduce motion": "motion", "text size": "text-size", "font size": "text-size", "larger text": "text-size", sidebar: "sidebar", "sidebar color": "sidebar-color", "sidebar transparency": "sidebar-transparency", "sidebar layout": "sidebar-layout", "sidebar hover reveal": "sidebar-hover", "detached window sidebar": "detached-sidebar", "detached sidebar": "detached-sidebar", "window sidebar context": "detached-sidebar", "app context": "detached-sidebar", "top-bar island": "island", island: "island", "top bar": "island", "liquid glass": "look", classic: "look", glass: "look", wallpaper: "look", reflections: "look", "glass on this machine": "glass-here", mica: "glass-here", frosted: "glass-here", fog: "look", "text contrast": "look" },
  general: { "start page": "start-page", "reopen windows and tabs": "reopen-windows", "layout mode": "layout-mode", "focus mode": "layout-mode", "single surface": "layout-mode", "my layout": "my-layout", "edit layout": "my-layout", "revert layout": "my-layout", quicklinks: "quicklinks", palette: "quicklinks", "welcome tour": "welcome-tour", "replay tour": "welcome-tour", background: "background", "keep mini running": "keep-running", "start mini at login": "login-start", "island": "island-notch", "notch": "island-notch", "dynamic island": "island-notch", login: "login-start" },
  shortcuts: { shortcuts: "shortcuts-list", "keyboard shortcuts": "shortcuts-list", keys: "shortcuts-list", hotkeys: "shortcuts-list", "key bindings": "shortcuts-list", "find an action": "find-action", "record a shortcut": "shortcuts-list", "change a key": "shortcuts-list", conflicts: "shortcuts-list", "reset every key": "shortcuts-reset-all", "hyper key": "hyper-key", "caps lock is hyper": "hyper-caps", "hold hyper": "hyper-hold", "hyper map": "hyper-hold", "keep the map lit": "hyper-lit" },
  notifications: { "show notifications": "show-notifications", "show details": "notification-details", "do not disturb": "dnd", "follow do not disturb": "follow-dnd", alerts: "topbar-alerts", "top bar alerts": "topbar-alerts", banners: "show-notifications" },
  lasso: { lasso: "lasso-enabled", selection: "lasso-enabled", "show lasso": "lasso-enabled", "answers appear": "lasso-answer", shortcuts: "lasso-shortcuts", summarize: "lasso-shortcuts", translate: "lasso-shortcuts", explain: "lasso-shortcuts", highlight: "lasso-shortcuts", "search the web": "lasso-shortcuts", "save to notes": "lasso-shortcuts", "ask the agent": "lasso-shortcuts", "add shortcut": "lasso-shortcuts", "restore built-in shortcuts": "lasso-shortcuts", "only on these sites": "lasso-shortcuts" },
  voice: { "talk shortcut": "voice-shortcut", "voice shortcut": "voice-shortcut", microphone: "voice-input", "input device": "voice-input", "speech engine": "voice-engine", recognition: "voice-engine", "speak replies": "voice-speak", voice: "voice-voice", "text to speech": "voice-voice", "speaking rate": "voice-rate", "noise gate": "voice-noise", echo: "voice-noise", "say what it is doing": "voice-narrate", "send after i stop talking": "voice-autosend", "preview voice": "voice-rate" },
  workspaces: { "local workspaces": "local-workspaces", "new workspace": "new-workspace", folders: "new-workspace", "on this mac": "local-workspaces" },
  engine: { "browser engine": "default-engine", "default engine": "default-engine", webkit: "engines-list", chromium: "engines-list", cef: "engines-list", "engine packs": "engines-list", "download engine": "engines-list", "ask before opening in another engine": "engine-ask" },
  handoff: { "hand-off": "keep-stones", handoff: "keep-stones", cairn: "keep-stones", stones: "kept-stones", "keep my stones": "keep-stones", "kept stones": "kept-stones", "paired devices": "paired-devices", devices: "paired-devices", "revoke a device": "paired-devices" },
  diagnostics: { "system monitor": "system-monitor", memory: "system-monitor", processor: "system-monitor", cpu: "system-monitor", "disk space": "system-monitor", logs: "logs", "verbose logs": "logs", "reveal log folder": "logs", "copy logs": "logs", "services and background tasks": "open-running" },
  running: { services: "running-list", "background tasks": "running-list", "keep running": "running-how", stop: "running-list", pause: "running-list", resume: "running-list", "run now": "running-list" },
  about: { licence: "licence", notice: "notice", "third-party software": "third-party", "engine packs": "engine-packs", "system components": "system-components" },
  agent: { "default mode": "agent-mode", "ask mode": "agent-mode", trust: "trust", ledger: "trust", "lasting yes": "trust", "strike a yes": "trust", rules: "rules", "add rule": "add-rule", approvals: "rules", permissions: "rules" },
  models: { detected: "detected-rescan", rescan: "detected-rescan", "detected on this mac": "detected-rescan", "coding agents": "detected-rescan", "environment key": "detected-rescan", "agent providers": "add-acp", "local runtime": "add-acp", "acp registry": "add-acp", codex: "add-acp", chatgpt: "add-acp", claude: "add-acp", antigravity: "add-acp", pi: "add-acp", opencode: "add-acp", hermes: "add-acp", providers: "providers", "api key": "add-provider", routing: "routing", ollama: "providers", anthropic: "providers", openai: "providers", "add provider": "add-provider", "chat model": "routing-chat", "agent model": "routing-agent", "code model": "routing-code", "private model": "routing-private" },
  agents: { "connected agents": "connected-agents", "outside agents": "connected-agents", "mcp clients": "connect-mcp-stdio", "connect an agent": "connect-agent", cli: "connect-agent", "claude code": "connect-claude-code", "streamable http": "connect-mcp-http", requests: "agent-requests", revoke: "connected-agents" },
  "mcp-servers": { "mcp servers": "mcp-servers-list", tools: "mcp-servers-list", servers: "mcp-servers-list", "add server": "add-server", "keys and tokens": "mcp-secrets" },
  vault: { passwords: "vault-items", logins: "vault-items", keys: "vault-items", secrets: "vault-items", notes: "vault-items" },
  privacy: { encryption: "protection", protection: "protection", passphrase: "passphrase", "recovery key": "recovery-key", lock: "lock", "lock now": "lock-now", "auto-lock": "lock-idle", "lock when i am away": "lock-idle", "lock on sleep": "lock-sleep", presenting: "presenting", "widgets on the lock screen": "widgets-locked", "suggest widgets": "widget-suggestions", "who can receive private content": "release", "command line access": "release-cli", "external agents": "release-mcp", retention: "retention", "how long mini keeps things": "retention", "delete browsing data": "delete-history", "delete history": "delete-history", "time range": "delete-history-range", "clear history since": "delete-history-range", "what is sealed": "sealed", backup: "backup-make", restore: "backup-restore", "export my data": "export-data", "keep my entries": "journal-keep", "journal entries": "journal-keep", "kept entries last": "journal-keep-for", "forget the journal": "journal-forget" },
  accounts: { portal: "connect-portal", "connect a portal": "connect-portal", organisation: "account", organization: "account", join: "connect-portal", "sign in": "connect-portal", "sign out": "account-status", leave: "account-status", "required apps": "org-apps", "agent rules": "org-rules" },
  labs: { labs: "labs", experiments: "labs", stain: "lab-stain", "visible hands": "lab-hands", "grab to steer": "lab-hands", kin: "lab-kin", "pull a thread": "lab-kin", "change it by pointing": "lab-point", "point to change": "lab-point", "passing paper": "lab-paper", "lend a pane": "lab-paper", customs: "lab-customs", "what it can touch": "lab-touch", "the bar knows the pane": "lab-bar", "pre-mended": "lab-premended", "look again": "lab-lookagain", "half-remembered": "lab-recall", "living seams": "lab-seams", gravity: "lab-gravity", "ask from where it asked": "lab-askwhere", replay: "lab-replay", tide: "lab-tide", "copy as call": "lab-copycall", "hyper key": "lab-hyper", cairn: "lab-cairn", stones: "lab-cairn", journal: "lab-journal", pair: "lab-pair", stream: "lab-stream", "gathered highlights": "lab-gathered", highlights: "lab-gathered", "talk and point": "lab-talkpoint", "point while you talk": "lab-talkpoint", shades: "lab-shades", "message box": "lab-shades", "tag a bot on the board": "lab-tagbots", "board bots": "lab-tagbots" , crew: "lab-crew", "sub-agents at once": "lab-crew" },
  developer: { "developer mode": "developer-mode", "install from file": "install-file", "link a dev app": "link-dev-app", publish: "install-file", host: "host-status", "installed versions": "installed-versions", "call an action": "call-action" },
};

/** Matching sections, best first; each says which of its settings matched (when it was not the name). */
export function searchSettings(sections: readonly SearchableSection[], q: string): SettingsHit[] {
  const query = q.trim();
  if (!query) return [];
  const out: SettingsHit[] = [];
  for (const s of sections) {
    const kws = s.keywords ?? SECTION_KEYWORDS[s.value] ?? [];
    const byName = scoreItem({ id: s.value, kind: "setting", title: s.label } as PaletteItem, query);
    let best = { score: byName, match: undefined as string | undefined };
    for (const k of kws) {
      const sc = Math.round(scoreItem({ id: k, kind: "setting", title: k } as PaletteItem, query) * 0.9);
      if (sc > best.score) best = { score: sc, match: k };
    }
    if (best.score > 0) out.push({ value: s.value, label: s.label, icon: s.icon, match: best.match, ...(best.match && ROW_IDS[s.value]?.[best.match.toLowerCase()] ? { row: ROW_IDS[s.value]![best.match.toLowerCase()] } : {}), score: best.score });
  }
  return out.sort((a, b) => b.score - a.score);
}

/** Arrow-key movement through the results: wraps, and starts at the top. */
export function stepIndex(cur: number, count: number, dir: 1 | -1): number {
  if (count <= 0) return -1;
  if (cur < 0) return dir > 0 ? 0 : count - 1;
  return (cur + dir + count) % count;
}
