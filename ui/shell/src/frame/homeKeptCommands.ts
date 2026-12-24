// "Keep this on Home" in the palette (labs.keptOnHome): the row in front, as its menu in the sidebar has it. Spread into frame/commands.ts;
// with the lab off it is not listed.
import { homeMenuFor } from "../state/homeKeptStore";
import { entries } from "../state/sidebar";
import { isRuntimeWindow, paletteOpen } from "../state/store";

const front = () => { const e = isRuntimeWindow ? undefined : entries.value.find((x) => x.selected); return e ? homeMenuFor(e) : null; };

export const KEPT_COMMANDS: Record<string, () => void> = { "home.keep": () => { paletteOpen.value = false; front()?.run(); } };

export const KEPT_PALETTE_COMMANDS = [
  { name: "home.keep", get title() { return front()?.name ?? "Keep this on Home"; }, sub: "Your own list on the home page. Only you see it", keywords: ["home", "home page", "keep", "pin", "kept", "take off"], icon: "star", available: () => !!front() },
];
