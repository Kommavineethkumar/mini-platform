// Settings instant search (G4): each section's name plus the settings it holds, ranked by the palette's scorer.
// Pure, so the filter and its keyboard model are tested without the page.
import { scoreItem, type PaletteItem } from "../../state/rank";

export interface SettingsHit { value: string; label: string; icon: string; match?: string; score: number }
export interface SearchableSection { value: string; label: string; icon: string; keywords?: string[] }

/** The settings inside each built-in section, in the words their rows use. */
export const SECTION_KEYWORDS: Record<string, string[]> = {
  general: ["Theme", "Appearance", "Dark mode", "Light mode", "Motion", "Reduce motion", "Text size", "Font size", "Larger text", "Start page", "Sidebar", "Sidebar color", "Sidebar transparency", "Sidebar layout", "Detached window sidebar", "detached sidebar", "window sidebar context", "app context", "Layout mode", "Focus mode", "Single surface", "Quicklinks", "Palette", "Top-bar island", "Welcome tour", "Background"],
  notifications: ["Show notifications", "Show details", "Do Not Disturb", "Alerts", "Banners"],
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
    if (best.score > 0) out.push({ value: s.value, label: s.label, icon: s.icon, match: best.match, score: best.score });
  }
  return out.sort((a, b) => b.score - a.score);
}

/** Arrow-key movement through the results: wraps, and starts at the top. */
export function stepIndex(cur: number, count: number, dir: 1 | -1): number {
  if (count <= 0) return -1;
  if (cur < 0) return dir > 0 ? 0 : count - 1;
  return (cur + dir + count) % count;
}
