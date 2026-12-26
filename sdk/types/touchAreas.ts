// "What it can touch" (docs/design/mini-vision/portal.html#touch): the fixed tiles of the access map, grouped by the area of
// Mini or the computer they reach. One table read by the shell's map (install, update, Library, Settings, Publish) and the
// Portal's listing review, so an approver reads the same map a person reads when they install. Plain data only; no UI, no
// state. Tiles are fixed: a new capability needs a new tile here (until then it shows under "Other").

/** One fixed tile: a capability id, its short name on the map and its icon. */
export interface TouchTileDef { id: string; name: string; icon: string }
export interface TouchAreaDef { id: string; name: string; tiles: readonly TouchTileDef[] }

export const TOUCH_AREAS: readonly TouchAreaDef[] = [
  { id: "files", name: "Files and data", tiles: [
    { id: "host.fs", name: "Files", icon: "folder" },
    { id: "host.git", name: "Git", icon: "branch" },
    { id: "storage.kv", name: "Its own storage", icon: "db" },
    { id: "storage.docs", name: "Its own search", icon: "search" },
  ] },
  { id: "computer", name: "This computer", tiles: [
    { id: "host.pty", name: "Terminal", icon: "term" },
    { id: "host.process", name: "Run programs", icon: "play" },
    { id: "device.microphone", name: "Microphone", icon: "mic" },
    { id: "speech", name: "Speech models", icon: "speaker" },
    { id: "system.read", name: "Resource use", icon: "chart" },
    { id: "host.metrics", name: "Mini's resource use", icon: "cpu" },
    { id: "host.desktop", name: "Other programs", icon: "window" },
    { id: "net.listen", name: "Answer other programs", icon: "send" },
  ] },
  { id: "network", name: "Out there", tiles: [
    { id: "net.fetch", name: "Network", icon: "globe" },
    { id: "host.webview", name: "Web pages", icon: "window" },
    { id: "shared.data", name: "Data from other apps", icon: "layers" },
    { id: "web.data", name: "Website data", icon: "table" },
    { id: "web.api", name: "Website APIs", icon: "plug" },
    { id: "web.pdf", name: "PDFs from the web", icon: "doc" },
    { id: "model", name: "AI models", icon: "wand" },
    { id: "condense", name: "Shorten or translate text", icon: "wand" },
    { id: "portal.api", name: "Portal", icon: "org" },
  ] },
  { id: "people", name: "People and messages", tiles: [
    { id: "collab.messages", name: "Team messages", icon: "mail" },
    { id: "collab.room", name: "Its own team rooms", icon: "users" },
    { id: "notify", name: "Notifications", icon: "bell" },
  ] },
  { id: "mini", name: "Inside Mini", tiles: [
    { id: "vault", name: "Vault", icon: "key" },
    { id: "browser.data", name: "Browser data", icon: "bookmark" },
    { id: "activity.read", name: "Activity log", icon: "history" },
    { id: "actions.invoke", name: "Other apps", icon: "puzzle" },
    { id: "skills.write", name: "Saved skills", icon: "puzzle" },
    { id: "shell.views", name: "Open other apps", icon: "layers" },
    { id: "shell.launcher", name: "Command bar", icon: "search" },
    { id: "shell.settings", name: "Everyday settings", icon: "gear" },
    { id: "schedule", name: "Schedule", icon: "clock" },
  ] },
];
