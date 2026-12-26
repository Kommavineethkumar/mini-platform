// A right click on the bar's bare ground: which of the bar's own buttons show, where the person is looking at them, and the way to the
// rest in Settings › Appearance › Top bar. On Windows that right click is the window's own menu (windowDrag.ts), so this one stays away.
import { MenuItem, MenuSep, Popover } from "@mini/kit";
import { openCore, topbarRelayChip, topbarSearchEntry, topbarVoiceButton } from "../state/store";
import { openNow } from "../state/now";
import { openBarsPicker } from "./bars/barsCommands";
import { chordLabel } from "../state/shortcuts";
import { BARS_PICKER } from "../state/shortcutsModel";
import { voiceAvailable } from "./voice/start";

/** The bar's bare ground: not a button, a title or anything else that answers a right click itself. */
export const onBareBand = (target: EventTarget | null): boolean =>
  target instanceof Element && !target.closest('button, input, a, [role="toolbar"], .tb-title, .tb-center, .bb-left, .island-card');

export function TopbarMenu({ x, y, relay, from, onClose }: { x: number; y: number; /** Remote access runs, or its button was hidden: a button nobody has met is not offered. */ relay: boolean; /** The bar, so no button in it reads as the one that opened this. */ from: HTMLElement | null; onClose: () => void }) {
  const row = (icon: string, name: string, s: { value: boolean }) => <MenuItem icon={icon} onClick={() => { onClose(); s.value = !s.value; }}>{`${s.value ? "Hide" : "Show"} ${name}`}</MenuItem>;
  return (
    <Popover x={x} y={y} width={220} label="Top bar" from={from} onClose={onClose}>
      {row("search", "search button", topbarSearchEntry)}
      {voiceAvailable() && row("mic", "Voice button", topbarVoiceButton)}
      {relay && row("link", "remote access button", topbarRelayChip)}
      <MenuSep />
      <MenuItem icon="sidebar" shortcut={chordLabel(BARS_PICKER)} onClick={() => { onClose(); openBarsPicker(); }}>Sidebar and top bar…</MenuItem>
      <MenuItem icon="sliders" onClick={() => { onClose(); openNow({ choose: true }); }}>Choose what the bar shows…</MenuItem>
      <MenuItem icon="gear" onClick={() => { onClose(); openCore("settings", "appearance", { section: "appearance", row: "topbar-search" }); }}>Top bar settings</MenuItem>
    </Popover>
  );
}
