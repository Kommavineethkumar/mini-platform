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
  { op: "left", title: "Move window to the left half", sub: "Fills the left half of the screen", keywords: ["tile", "snap", "window", "left", "half", "split"], icon: "split" },
  { op: "right", title: "Move window to the right half", sub: "Fills the right half of the screen", keywords: ["tile", "snap", "window", "right", "half", "split"], icon: "split" },
  { op: "top", title: "Move window to the top half", sub: "Fills the top half of the screen", keywords: ["tile", "snap", "window", "top", "half"], icon: "dock" },
  { op: "bottom", title: "Move window to the bottom half", sub: "Fills the bottom half of the screen", keywords: ["tile", "snap", "window", "bottom", "half"], icon: "dock" },
  { op: "maximize", title: "Maximize window", sub: "Fills the whole screen", keywords: ["tile", "maximize", "zoom", "fill", "screen", "window"], icon: "window" },
  { op: "center", title: "Center window", sub: "Puts it in the middle of the screen", keywords: ["tile", "center", "middle", "window"], icon: "window" },
  { op: "nextScreen", title: "Move window to the next screen", sub: "For when you have more than one screen", keywords: ["tile", "monitor", "screen", "display", "next", "move", "window"], icon: "move" },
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
  { id: "lockMini", title: "Lock Mini", sub: "Hides everything until you unlock it", keywords: ["system", "lock", "screen", "privacy", "seal"], icon: "lock" },
  { id: "clipboardClear", title: "Clear clipboard history", sub: "Forgets everything you copied, the last copy too", keywords: ["system", "clear", "clipboard", "history", "pasteboard", "wipe"], icon: "trash" },
  { id: "toggleTheme", title: "Toggle light or dark theme", sub: "Switches how Mini looks now", keywords: ["system", "theme", "dark", "light", "appearance"], icon: "sunmoon" },
  { id: "quitMini", title: "Quit Mini", sub: "Closes Mini on this computer", keywords: ["system", "quit", "exit", "close", "app", "shut down", "shutdown", "turn off"], icon: "logout" },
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
