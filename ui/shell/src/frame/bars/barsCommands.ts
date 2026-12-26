// How the sidebar and the top bar sit, by key and from the command bar (state/bars.ts; docs/design/bar-layouts.md). Spread into
// frame/commands.ts. Mini's own arrangements are commands of their own, so a key can be given to any of them in Settings › Shortcuts.
import { barsChoosable, barsName, barsNow, barsPicker, calm, keptBars, setBars, setTop, toggleCalm, topBar } from "../../state/bars";
import { BAR_PRESETS, presetOf } from "../../state/barsModel";
import { BARS_PICKER, CALM_VIEW } from "../../state/shortcutsModel";
import { paletteOpen, toast } from "../../state/store";
import { keyShown } from "../../state/shortcuts";
import { focusFrontView } from "../focusReturn";
import { formatShortcut } from "@mini/kit";

export function openBarsPicker(): void { if (barsChoosable.peek()) barsPicker.value = !barsPicker.peek(); }
/** From the command bar it comes up once the bar has gone and given the keyboard back. */
const later = (go: () => void) => () => { if (paletteOpen.peek()) { paletteOpen.value = false; setTimeout(go, 0); } else go(); };

function calmView(): void {
  barsPicker.value = false;
  const on = !calm.peek();
  toggleCalm();
  focusFrontView(); // what had the keyboard in a bar has gone with it
  if (!on || !calm.peek()) return;
  const key = keyShown(CALM_VIEW);
  toast(key ? `Only your apps. ${formatShortcut(key)}, or the pointer at the top edge, brings the bars back.` : "Only your apps. Move the pointer to the top edge to bring the bars back.", { icon: "window" });
}
const useName = (id: string) => `bars.use.${id}`;
const nextKept = (): void => {
  const all = keptBars.peek(), now = all.findIndex((k) => k.side === barsNow.peek().side && k.top === barsNow.peek().top);
  const k = all[(now + 1) % all.length];
  if (k) { setBars(k); toast(k.name, { icon: "sidebar", ttl: 1600 }); }
};

export const BARS_COMMANDS: Record<string, () => void> = {
  [BARS_PICKER]: later(openBarsPicker),
  [CALM_VIEW]: later(calmView),
  "bars.top": later(() => setTop(topBar.peek() === "hidden" ? "full" : "hidden")),
  "bars.next": later(nextKept),
  ...Object.fromEntries(BAR_PRESETS.map((p) => [useName(p.id), later(() => setBars({ side: p.side, top: p.top }))])),
};

const words = ["bars", "sidebar", "top bar", "topbar", "layout", "hide", "slim", "icons", "compact", "room"];
export const BARS_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = [
  { name: BARS_PICKER, title: "Sidebar and top bar…", get sub() { return `Now: ${barsName.value}`; }, keywords: words, icon: "sidebar", available: () => barsChoosable.value },
  { name: CALM_VIEW, title: "Calm view", sub: "Only your apps, with no bars", keywords: [...words, "zen", "focus", "full screen", "distraction free", "quiet"], icon: "window", available: () => barsChoosable.value && !calm.value },
  { name: CALM_VIEW, title: "Leave the calm view", sub: "Bring the bars back", keywords: [...words, "exit", "zen", "back"], icon: "window", available: () => calm.value },
  { name: "bars.top", title: "Hide the top bar", sub: "It comes back when the pointer reaches the top edge, or with F6", keywords: words, icon: "window", available: () => barsChoosable.value && topBar.value !== "hidden" },
  { name: "bars.top", title: "Keep the top bar in view", sub: "It is hidden until you reach for it", keywords: [...words, "show"], icon: "window", available: () => barsChoosable.value && topBar.value === "hidden" },
  { name: "bars.next", title: "Next kept arrangement of the bars", get sub() { return keptBars.value.map((k) => k.name).join(", "); }, keywords: words, icon: "sidebar", available: () => barsChoosable.value && keptBars.value.length > 1 },
  ...BAR_PRESETS.map((p) => ({ name: useName(p.id), title: `Bars: ${p.name.toLowerCase()}`, sub: p.does, keywords: words, icon: "sidebar", available: () => barsChoosable.value && presetOf(barsNow.value)?.id !== p.id })),
];
