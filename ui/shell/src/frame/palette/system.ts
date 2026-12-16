import type { TileOp } from "../../state/desktopBridge";
import type { PaletteItem } from "../../state/rank";

export interface TilingPreset {
  op: TileOp;
  title: string;
  sub: string;
  keywords: string[];
  icon: string;
}

export const TILING_PRESETS: readonly TilingPreset[] = [
  { op: "left", title: "Tile Window Left Half", sub: "Snap active window to the left half", keywords: ["tile", "snap", "window", "left", "half", "split"], icon: "split" },
  { op: "right", title: "Tile Window Right Half", sub: "Snap active window to the right half", keywords: ["tile", "snap", "window", "right", "half", "split"], icon: "split" },
  { op: "top", title: "Tile Window Top Half", sub: "Snap active window to the top half", keywords: ["tile", "snap", "window", "top", "half"], icon: "dock" },
  { op: "bottom", title: "Tile Window Bottom Half", sub: "Snap active window to the bottom half", keywords: ["tile", "snap", "window", "bottom", "half"], icon: "dock" },
  { op: "maximize", title: "Maximize Window", sub: "Fill the current display work area", keywords: ["tile", "maximize", "zoom", "fill", "screen", "window"], icon: "window" },
  { op: "center", title: "Center Window", sub: "Center the active window on its display", keywords: ["tile", "center", "middle", "window"], icon: "window" },
  { op: "nextScreen", title: "Move Window to Next Display", sub: "Move active window to the next monitor", keywords: ["tile", "monitor", "screen", "display", "next", "move", "window"], icon: "move" },
];

export type SystemCommandId = "lockMini" | "clipboardClear" | "toggleTheme" | "quitMini";

export interface SystemCommand {
  id: SystemCommandId;
  title: string;
  sub: string;
  keywords: string[];
  icon: string;
}

export const SYSTEM_COMMANDS: readonly SystemCommand[] = [
  { id: "lockMini", title: "Lock Mini", sub: "Lock Mini and clear sensitive session state", keywords: ["system", "lock", "screen", "privacy", "seal"], icon: "lock" },
  { id: "clipboardClear", title: "Clear Clipboard History", sub: "Wipe clipboard history and clear the pasteboard", keywords: ["system", "clear", "clipboard", "history", "pasteboard", "wipe"], icon: "trash" },
  { id: "toggleTheme", title: "Toggle Light / Dark Appearance", sub: "Switch between Light and Dark theme", keywords: ["system", "theme", "dark", "light", "appearance"], icon: "wand" },
  { id: "quitMini", title: "Quit Mini", sub: "Quit the Mini desktop application", keywords: ["system", "quit", "exit", "close", "app"], icon: "logout" },
];

export function formatRelativeTime(epochMs: number, nowMs = Date.now()): string {
  if (!epochMs) return "";
  const deltaSec = Math.max(0, Math.floor((nowMs - epochMs) / 1000));
  if (deltaSec < 45) return "Just now";
  // 45 to 59 seconds is no longer "Just now": it reads as one minute, not "0m ago".
  const mins = Math.max(1, Math.floor(deltaSec / 60));
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export function buildTilingItems(): PaletteItem[] {
  return TILING_PRESETS.map((t) => ({
    id: `tile:${t.op}`,
    kind: "tiling",
    title: t.title,
    sub: t.sub,
    keywords: t.keywords,
    icon: t.icon,
    data: { op: t.op },
  }));
}

export function buildSystemItems(includeSensitive = true): PaletteItem[] {
  return SYSTEM_COMMANDS.filter((c) => includeSensitive || c.id !== "clipboardClear").map((c) => ({
    id: `system:${c.id}`,
    kind: "system",
    title: c.title,
    sub: c.sub,
    keywords: c.keywords,
    icon: c.icon,
    data: { systemId: c.id },
  }));
}
