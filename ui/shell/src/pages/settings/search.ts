// Settings instant search (G4): each section's name plus the settings it holds, ranked by the palette's scorer.
// Pure, so the filter and its keyboard model are tested without the page.
import { scoreItem, type PaletteItem } from "../../state/rank";

export interface SettingsHit { value: string; label: string; icon: string; match?: string; /** The row to scroll to and light up once the section is open. */ row?: string; score: number }
export interface SearchableSection { value: string; label: string; icon: string; keywords?: string[] }

/** The settings inside each built-in section, in the words their rows use. */
export const SECTION_KEYWORDS: Record<string, string[]> = {
  appearance: ["Theme", "Appearance", "Dark mode", "Light mode", "Motion", "Reduce motion", "Text size", "Font size", "Larger text", "Sidebar", "Sidebar color", "Sidebar transparency", "Sidebar layout", "Sidebar hover reveal", "Detached window sidebar", "detached sidebar", "window sidebar context", "app context", "Top-bar island", "Island", "Top bar"],
  general: ["Start page", "Layout mode", "Focus mode", "Single surface", "Quicklinks", "Palette", "Welcome tour", "Background", "Keep Mini running", "Start Mini at login", "Login"],
  notifications: ["Show notifications", "Show details", "Do Not Disturb", "Follow Do Not Disturb", "Alerts", "Top bar alerts", "Banners"],
  voice: ["Talk shortcut", "Voice shortcut", "Microphone", "Input device", "Speech engine", "Recognition", "Speak replies", "Voice", "Text to speech", "Speaking rate", "Noise gate", "Echo", "Say what it is doing", "Send after I stop talking", "Preview voice"],
  workspaces: ["Local workspaces", "New workspace", "Folders", "On this Mac"],
  engine: ["Browser engine", "WebKit", "Chromium", "CEF", "Engine packs", "Download engine"],
  relay: ["Cloudflare", "DNS", "1.1.1.1", "Tunnel", "Remote access", "Pairing", "HTTP/3", "QUIC"],
  diagnostics: ["System Monitor", "Memory", "Processor", "CPU", "Disk space", "Logs"],
  running: ["Services", "Background tasks", "Keep running", "Stop"],
  about: ["Version", "Licence", "Third-party software", "Engine packs", "System components", "Updates"],
  agent: ["Default mode", "Ask mode", "Rules", "Approvals", "Permissions"],
  models: ["Providers", "API key", "Routing", "Ollama", "Anthropic", "OpenAI", "Add provider"],
  agents: ["Connected agents", "Outside agents", "MCP clients", "Connect an agent", "CLI"],
  "mcp-servers": ["MCP servers", "Tools", "Servers"],
  vault: ["Passwords", "Logins", "Keys", "Secrets", "Notes"],
  privacy: ["Encryption", "Passphrase", "Recovery key", "Lock", "Data"],
  accounts: ["Portal", "Organisation", "Organization", "Join", "Sign in", "Sign out"],
  developer: ["Developer mode", "Install from file", "Link a dev app", "Publish", "Host", "Installed versions", "Call an action"],
};

/**
 * The rows that exist on a page, by the keyword that finds them (lower case) -> the row's id (`data-setting`, SettingsUi.tsx). A hit on one
 * of these opens the section and scrolls to the row, which lights up. Keywords with no row here open the section only.
 */
export const ROW_IDS: Record<string, Record<string, string>> = {
  appearance: { theme: "theme", "dark mode": "theme", "light mode": "theme", appearance: "theme", motion: "motion", "reduce motion": "motion", "text size": "text-size", "font size": "text-size", "larger text": "text-size", sidebar: "sidebar", "sidebar color": "sidebar-color", "sidebar transparency": "sidebar-transparency", "sidebar layout": "sidebar-layout", "sidebar hover reveal": "sidebar-hover", "detached window sidebar": "detached-sidebar", "detached sidebar": "detached-sidebar", "window sidebar context": "detached-sidebar", "app context": "detached-sidebar", "top-bar island": "island", island: "island", "top bar": "island" },
  general: { "start page": "start-page", "layout mode": "layout-mode", "focus mode": "layout-mode", "single surface": "layout-mode", quicklinks: "quicklinks", palette: "quicklinks", "welcome tour": "welcome-tour", background: "background", "keep mini running": "keep-running", "start mini at login": "login-start", login: "login-start" },
  notifications: { "show notifications": "show-notifications", "show details": "notification-details", "do not disturb": "dnd", "follow do not disturb": "follow-dnd", alerts: "topbar-alerts", "top bar alerts": "topbar-alerts", banners: "show-notifications" },
  voice: { "talk shortcut": "voice-shortcut", "voice shortcut": "voice-shortcut", microphone: "voice-input", "input device": "voice-input", "speech engine": "voice-engine", recognition: "voice-engine", "speak replies": "voice-speak", voice: "voice-voice", "text to speech": "voice-voice", "speaking rate": "voice-rate", "noise gate": "voice-noise", echo: "voice-noise", "say what it is doing": "voice-narrate", "send after i stop talking": "voice-autosend", "preview voice": "voice-rate" },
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
