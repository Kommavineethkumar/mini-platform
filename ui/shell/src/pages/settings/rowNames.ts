// What each row in Settings is called on its page, by the row's id (`data-setting`), so a search result can show that name whatever
// word found it ("dark" shows "Theme"). rowNames.test.ts reads the pages and fails when many rows are renamed there and not here. A row
// that is not here yet is shown by the word that found it.
import type { SettingsHit } from "./search";

export const ROW_NAMES: Readonly<Record<string, string>> = {
  // appearance
  "text-size": "Text size", "theme": "Theme", "accent": "Accent colour", "icon-pack": "App icons", "theme-pack": "Theme pack", "theme-pack-add": "Add theme.json…", "density": "Density", "transparency": "Reduce transparency", "contrast": "Increase contrast", "app-looks": "Per-app looks", "look": "Look", "auto-rules": "Auto rules", "auto-look": "Switch the Look automatically", "motion": "Motion", "sidebar": "Sidebar", "sidebar-collapse": "When hidden", "sidebar-motion": "Sidebar toggle style", "side-panel": "Side panel", "sidebar-color": "Sidebar colour", "sidebar-transparency": "Sidebar transparency", "sidebar-layout": "Sidebar layout", "sidebar-hover": "Sidebar hover reveal", "detached-sidebar": "Sidebar in separate windows", "sidebar-rows": "What each row shows", "island": "Live activity in the top bar", "topbar-search": "Search button", "topbar-relay": "Remote access button", "topbar-voice": "Voice button", "topbar-now": "What is running", "material": "Material", "glass-here": "Glass on this machine", "accessibility": "Accessibility", "targets": "Bigger targets", "color-filter": "Colour filter", "color-vision": "Check colour vision", "window-backdrop": "Window backdrop", "font": "Font",
  // general
  "launcher-opening": "Show these parts", "launcher-next-up": "Next", "launcher-part-own": "For the app in front", "launcher-part-later": "Later today", "launcher-part-kept": "Your searches", "launcher-part-usual": "Usual around now", "login-start": "Start Mini at login", "start-page": "Start page", "reopen-windows": "Reopen windows and tabs", "layout-mode": "Layout mode", "my-layout": "My layout", "quicklinks": "Quicklinks", "welcome-tour": "Welcome tour", "background": "Keep Mini running in the background", "keep-running": "Keep Mini running in the background", "island-notch": "Show the island at the notch", "move-in": "Move in from another browser", "seasons": "Seasons", "tips": "Show tips", "tips-so-far": "Tips so far", "start-in-strip": "Start with the sidebar only", "launcher": "Your command bar", "launcher-reset": "Reset the command bar", "launcher-pick-up": "Pick up again", "palette-pins": "Pinned in the command bar", "link-apps": "Links from other apps", "changed-settings": "Changed from default", "bring-in": "Bring your things from other apps",
  // tabs
  "tab-layout": "Tab layout", "tab-new-top": "Open new tabs at the top", "tab-new-group": "Open new tabs in the current group", "tab-sleep": "Sleep idle tabs after", "tab-tidy-days": "Count tabs as inactive after", "tab-tidy-auto": "Tidy inactive tabs automatically", "tab-memory": "Tabs kept awake", "tab-tidy-offer": "Offer to tidy untouched tabs",
  // shortcuts
  "gestures": "Gestures", "gestures-reset": "Reset gestures", "shortcuts-list": "Keyboard shortcuts", "find-action": "Find an action", "shortcuts-reset-all": "Reset every key", "hyper-key": "A spare key for shortcuts", "hyper-caps": "Caps Lock is Hyper", "hyper-hold": "Show the shortcut map", "hyper-lit": "Keep the map lit",
  // menubar
  "menubar": "Menu bar", "menubar-widgets": "Widgets in the menu bar", "menubar-actions": "Quick actions", "menubar-apps": "Apps in the menu bar", "menubar-key": "Open the menu bar from any app",
  // notifications
  "dnd": "Do Not Disturb", "show-notifications": "Show notifications on this computer", "notification-details": "Show details", "follow-dnd": "Follow Do Not Disturb", "topbar-alerts": "Alerts in the top bar", "notification-apps": "What each app may show", "agent-finished-sound": "Play a sound when an agent finishes", "inbox-waiting": "Count only what waits on you",
  // lasso
  "lasso-enabled": "Show shortcuts when I select something", "lasso-answer": "Answers appear", "lasso-shortcuts": "Shortcuts",
  // voice
  "voice-rate": "Speaking rate", "voice-shortcut": "Talk shortcut", "voice-input": "Input device", "voice-engine": "Speech recognition", "voice-speak": "Speak replies", "voice-voice": "Voice", "voice-noise": "Ignore noise and echo", "voice-narrate": "Say what it is doing", "voice-narration": "How much to say", "voice-autosend": "Send after I stop talking", "voice-test": "Test the microphone", "voice-wake": "When a session starts", "voice-after": "After Mini answers",
  // workspaces
  "local-workspaces": "Workspaces on this computer", "new-workspace": "New workspace", "team-folders": "Team folders", "kept-workspaces": "Removed, kept on this computer",
  // engine
  "default-engine": "Default engine for new tabs", "engines-list": "Ways Mini can browse on this computer", "engine-sites": "Engine per site", "engine-ask": "Ask before opening a tab in another engine",
  // handoff
  "keep-stones": "Keep my pane notes", "kept-stones": "Kept pane notes", "paired-devices": "Paired devices",
  // diagnostics
  "diagnostics-summary": "Mini right now", "system-monitor": "System Monitor", "logs": "Logs", "open-running": "Background tasks", "slow-moment": "Record a slow moment",
  // running
  "running-list": "Services and tasks", "running-how": "When they run",
  // about
  "licence": "Mini licence", "notice": "Notice", "third-party": "Third-party software", "engine-packs": "Engine packs", "system-components": "System components", "data-location": "Where your data lives", "data-logs": "Log files", "data-uninstall": "Uninstalling Mini", "data-delete": "Deleting your data", "app-update": "Updates", "app-update-auto": "Check automatically", "about-version": "Version", "about-build": "Build", "about-host": "Host", "about-engine": "Engine", "app-update-manual": "How updates install",
  // agent
  "agent-mode": "What it may do on its own", "agent-apps": "Apps agents may use", "trust": "What you've allowed", "rules": "Rules", "add-rule": "Add rule",
  // models
  "add-acp": "Add an assistant", "detected-rescan": "Look for assistants again", "agent-harness": "Which assistant runs your chats", "agent-harness-add": "Set up another assistant", "providers": "AI services", "run-costs": "What a run costs", "run-spending-limit": "Spending limit per run", "run-easy-steps": "Use a cheaper model for easy steps", "backup-model": "Backup model", "add-provider": "Connect an AI service", "routing": "Which model does what", "routing-chat": "Chat and quick answers", "routing-agent": "Agent tasks", "routing-code": "Code and review", "routing-private": "Private tabs and vault",
  // agents
  "connected-agents": "Connected agents", "connect-mcp-stdio": "Any other assistant", "connect-agent": "Connect an agent", "connect-claude-code": "Claude Code", "connect-mcp-http": "Any other assistant by web address", "agent-requests": "Requests", "connect-codex": "Codex", "connect-cursor": "Cursor", "connect-claude-code-http": "Claude Code by web address", "connect-agent-tools": "What it can use once you connect it", "agent-abilities-list": "What agents can do", "agent-abilities": "What agents can do with Mini", "platform-tools": "Platform tools", "agent-abilities-rules": "Mini asks first",
  // mcp-servers
  "mcp-servers-list": "Services and programs", "add-server": "Add tools", "mcp-secrets": "Keys and tokens", "agent-ids-issuer": "Issuer address", "agent-ids-discovery": "Discovery document", "agent-ids-keys": "Public keys", "agent-ids-rotate": "Signing key", "agent-ids-live": "IDs alive now", "agent-ids-recent": "Recent IDs",
  // vault
  "vault-items": "Your items",
  // privacy
  "delete-history-kinds": "What is deleted", "show-open-to-team": "Show teammates what I have open", "data-location-link": "Where your data lives", "protection": "How your data is protected", "passphrase": "Passphrase", "recovery-key": "Recovery key", "lock": "Lock", "lock-now": "Lock Mini now", "lock-idle": "Lock when I am away", "lock-sleep": "Lock when the computer sleeps", "lock-touch-id": "Touch ID or your computer password", "presenting": "Presenting", "widgets-locked": "Widgets on the lock screen", "widget-suggestions": "Suggest widgets from how I use Mini", "release": "Who can receive private content", "release-cli": "Scripts on this computer", "release-mcp": "Other AI assistants", "retention": "How long Mini keeps things", "delete-history": "Delete browsing data", "delete-history-range": "Time range", "delete-history-who": "Whose visits", "delete-history-agent-storage": "Agent storage", "sealed": "What is encrypted", "backup-make": "Make a backup", "backup-auto": "Back up automatically", "touch-across": "What your apps can touch", "backup-restore": "Restore from a backup", "backup-kept": "Kept copies", "export-data": "Export my data", "journal-keep": "Keep my entries", "journal-keep-for": "Kept entries last", "journal-forget": "Delete the journal", "receipt": "Today's data receipt", "receipt-daily-note": "Tell me when it's ready", "tape-forget-recent": "Delete recent moments", "tape-forget": "Delete the desk history", "glance-audience": "Who's looking", "glance-away-after": "Treat no input as away", "clipboard-keep": "Keep clipboard history", "clipboard-clear": "Clear clipboard history", "forget-layout-history": "Delete layout history", "layout-history-titles": "Keep titles too",
  // accounts
  "account-status": "Signed in", "connect-portal": "Join an organisation", "account": "Your account", "org-decides": "Your organisation decides these", "account-leave": "Sign out and leave", "org-sharing": "Members share their own apps", "demo-org": "Acme demo organisation", "account-password": "Password", "account-sessions": "Sign out everywhere else",
  // relay
  "relay-status": "Remote access", "relay-url": "Address", "relay-protocol": "Devices now", "relay-autostart": "Turn on remote access when Mini starts", "relay-awake": "Keep this computer awake while remote access is on", "relay-tunnel-details": "Tunnel details", "relay-transport": "Tunnel transport", "relay-dns-on": "Use Cloudflare DNS in Mini", "relay-dns-v6": "Use Cloudflare IPv6 resolvers", "relay-dns-transport": "DNS transport", "relay-test": "Test DNS", "relay-warp": "WARP endpoint", "relay-full": "Full Mini", "relay-remote": "Remote Control", "relay-pair-scope": "Device access", "relay-pair-link": "Pairing link", "relay-pair-remember": "Let this device reconnect without a new code", "relay-link-on": "Keep a persistent link for this computer", "relay-link-url": "Your link", "relay-follow": "Follow host apps", "relay-kind": "How devices reach this computer", "relay-devices": "Remembered devices",
  // developer
  "developer-mode": "Developer mode", "install-file": "Install from file", "link-dev-app": "Link a dev app", "host-status": "Host", "installed-versions": "Installed versions", "call-action": "Call an action from a terminal",
};

/** The name to show under a result: the row's own, or the words that found it where the row has none here (a lab, an app's page). */
export const hitName = (hit: Pick<SettingsHit, "row" | "match">, labName?: (row: string) => string | undefined): string | undefined =>
  (hit.row && (ROW_NAMES[hit.row] ?? labName?.(hit.row))) || hit.match;
