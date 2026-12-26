// Settings profiles in the command bar (state/settingsProfiles.ts): switch to one by its name, go on to the next one, undo the last switch,
// and the way to Settings to make one. Read by frame/commands.ts. The switch itself is read when it is asked for.
import { followProfiles, settingsProfiles } from "../state/settingsProfiles";
import { openCore, paletteOpen, toast } from "../state/store";

export const PROFILE_PREFIX = "settingsprofile:";
export const PROFILE_NEXT = `${PROFILE_PREFIX}~next`, PROFILE_UNDO = `${PROFILE_PREFIX}~undo`, PROFILE_NEW = `${PROFILE_PREFIX}~new`;
type Row = { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean };
const words = ["profile", "profiles", "settings", "switch", "mode", "set"];
let undoable = false;

export function profilePaletteCommands(): Row[] {
  followProfiles();
  const { list, on } = settingsProfiles.value;
  return [
    ...list.map((p) => ({
      name: `${PROFILE_PREFIX}${p.id}`, title: `Switch to ${p.name}`, sub: p.id === on ? "Your settings profile that is on. Puts back what changed since" : "Your settings profile", icon: "gear", keywords: [...words, ...p.name.toLowerCase().split(/\s+/)], available: () => true,
    })),
    { name: PROFILE_NEXT, title: "Next settings profile", sub: list.map((p) => p.name).join(", "), icon: "gear", keywords: [...words, "next"], available: () => list.length > 1 },
    { name: PROFILE_UNDO, title: "Undo the profile switch", sub: "Your settings go back to how they were", icon: "history", keywords: [...words, "undo", "back"], available: () => undoable },
    { name: PROFILE_NEW, title: "New settings profile…", sub: "Keep how Mini is set up now under a name, such as Work", icon: "plus", keywords: [...words, "new", "make", "create", "save"], available: () => true },
  ];
}

async function undo(): Promise<void> {
  const run = await import("../pages/settings/profilesRun"), r = await run.undoSwitch().catch(() => undefined);
  undoable = false;
  toast(r ? run.undoneWords(r) : "Mini could not read your settings. Nothing was undone.", { icon: "check" });
}
async function use(id: string): Promise<void> {
  const p = settingsProfiles.peek().list.find((x) => x.id === id);
  if (!p) return;
  const run = await import("../pages/settings/profilesRun"), r = await run.switchTo(p).catch(() => undefined);
  if (!r) { toast("Mini could not read your settings. Nothing was changed."); return; }
  undoable = r.canUndo;
  toast(run.switchedWords(r), r.canUndo ? { icon: "check", action: "Undo", onAction: () => void undo() } : { icon: "check" });
}
export function runProfileCommand(name: string): boolean {
  paletteOpen.value = false;
  if (name === PROFILE_NEW) { openCore("settings", "", { section: "general", row: "profile-new", rowAt: Date.now() }); return true; }
  if (name === PROFILE_UNDO) { void undo(); return true; }
  const { list, on } = settingsProfiles.peek();
  const id = name === PROFILE_NEXT ? list[(list.findIndex((p) => p.id === on) + 1) % list.length]?.id : name.slice(PROFILE_PREFIX.length);
  if (!id || !list.some((p) => p.id === id)) return false;
  void use(id);
  return true;
}
