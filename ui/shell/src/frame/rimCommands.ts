// Ambient rim in the palette (labs.rim; state/rimStore.ts): "Ambient rim: whisper" and "Ambient rim: clear", the current one left
// out. Spread into frame/commands.ts. Listed only while the lab is on; run by name while it is off (a stale menu or shortcut), each
// does nothing.
import { RIM_STRENGTHS, RIM_STRENGTH_LABEL, type RimStrength } from "../state/rim";
import { rimPrefs, setRimStrength } from "../state/rimStore";
import { labRim } from "../state/labs";
import { paletteOpen, toast } from "../state/store";

export const rimCommandName = (s: RimStrength) => `rim.${s}`;

const SUB: Record<RimStrength, string> = {
  whisper: "A thin, faint light on the busy pane's edge",
  clear: "A wider, brighter light on the busy pane's edge",
};

export const RIM_COMMANDS: Record<string, () => void> = Object.fromEntries(
  RIM_STRENGTHS.map((s) => [rimCommandName(s), () => {
    if (!labRim.peek()) return;
    paletteOpen.value = false;
    setRimStrength(s);
    toast(`Light on busy panes: ${RIM_STRENGTH_LABEL[s]}.`, { icon: "check" });
  }]),
);

export const RIM_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = RIM_STRENGTHS.map((s) => ({
  name: rimCommandName(s),
  title: `Light on busy panes: ${RIM_STRENGTH_LABEL[s].toLowerCase()}`,
  sub: SUB[s],
  keywords: ["ambient rim", "rim", "whisper", "glow", "edge", "pane light", "busy pane", "labs", RIM_STRENGTH_LABEL[s].toLowerCase(), s === "whisper" ? "quieter" : "brighter"],
  icon: "eye",
  available: () => labRim.value && rimPrefs.value.strength !== s,
}));
