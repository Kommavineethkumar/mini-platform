// Coding things that need no switch, in the command bar (state/codingFinds.ts): found by the words a person would type, and a press
// opens the app that has them. The row says where in the app it is. commands.ts spreads both.
import { CODING_FINDS } from "../state/codingFinds";
import { appById, openView, paletteOpen } from "../state/store";

const here = (app: string): boolean => !!appById.value.get(app)?.enabled;

export const CODING_COMMANDS: Record<string, () => void> = Object.fromEntries(CODING_FINDS.map((f) => [`coding.${f.id}`, () => {
  paletteOpen.value = false;
  openView({ appId: f.app });
}]));

export const CODING_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] =
  CODING_FINDS.map((f) => ({ name: `coding.${f.id}`, title: f.title, sub: f.sub, keywords: [...f.words], icon: f.icon, available: () => here(f.app) }));
