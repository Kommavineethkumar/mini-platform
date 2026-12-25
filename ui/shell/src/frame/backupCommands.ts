// "Make a backup" and "Restore from a backup" in the command bar (Settings, Privacy and data: pages/settings/PrivacyBackup.tsx).
// Spread into frame/commands.ts. Each only opens its row there: the file is made or read after a press on the row's own button.
import { openSetting } from "./layoutEdit/point";
import { paletteOpen } from "../state/store";

export const BACKUP_MAKE = "backup.make", BACKUP_RESTORE = "backup.restore";
const show = (row: string) => () => { paletteOpen.value = false; openSetting({ section: "privacy", row }); };

export const BACKUP_COMMANDS: Record<string, () => void> = { [BACKUP_MAKE]: show("backup-make"), [BACKUP_RESTORE]: show("backup-restore") };

export const BACKUP_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = [
  { name: BACKUP_MAKE, title: "Make a backup", sub: "One locked file with what your apps keep", keywords: ["backup", "back up", "save everything", "copy of my data", "automatic backup"], icon: "download", available: () => true },
  { name: BACKUP_RESTORE, title: "Restore from a backup", sub: "Look inside a backup and choose what comes back", keywords: ["backup", "restore", "bring back", "recover", "new computer"], icon: "undo", available: () => true },
];
