// "Record a slow moment" in the command bar (Settings › Diagnostics › More options, pages/settings/SlowMomentRow.tsx). Spread into
// frame/commands.ts. It only opens the row: a recording always starts with a deliberate press on the row's own button.
import { openSetting } from "./layoutEdit/point";
import { paletteOpen } from "../state/store";

export const SLOW_MOMENT_OPEN = "diagnostics.slowMoment";

export const SLOW_MOMENT_COMMANDS: Record<string, () => void> = {
  [SLOW_MOMENT_OPEN]: () => { paletteOpen.value = false; openSetting({ section: "diagnostics", row: "slow-moment" }); },
};

export const SLOW_MOMENT_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string }[] = [
  { name: SLOW_MOMENT_OPEN, title: "Record a slow moment", sub: "Save 30 seconds of Mini's processor and memory use as a file for support", keywords: ["slow", "lag", "laggy", "performance", "record", "recording", "support", "diagnostics", "freeze", "stuck"], icon: "clock", available: () => true },
];
