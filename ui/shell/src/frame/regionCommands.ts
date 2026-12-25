// "Choose your country" in the command bar: opens Settings, General, Where you are (pages/settings/WhereYouAre.tsx), where the country
// decides how days, times, numbers and weeks are written, and the currency an app begins with. Spread into frame/commands.ts.
import { openSetting } from "./layoutEdit/point";
import { paletteOpen } from "../state/store";

export const REGION_CHOOSE = "region.choose";

export const REGION_COMMANDS: Record<string, () => void> = { [REGION_CHOOSE]: () => { paletteOpen.value = false; openSetting({ section: "general", row: "region" }); } };

export const REGION_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = [
  { name: REGION_CHOOSE, title: "Choose your country", sub: "How dates, times, numbers and weeks are written", keywords: ["country", "region", "where you are", "currency", "date format", "time format", "24 hour clock", "12 hour clock", "week starts on", "first day of the week", "number format"], icon: "globe", available: () => true },
];
