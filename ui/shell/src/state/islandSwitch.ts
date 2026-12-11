// The "Switch to Voice and Island?" sheet (flow VOI-11): what it shows, as one signal. frame/voice/migration.ts drives it, and
// frame/voice/SwitchSheet.tsx draws it. Ask → Moving your settings (each step as it runs) → the result.
import { signal } from "@preact/signals";
import type { MigrationStep } from "./islandMigration";

export type SwitchSheetState =
  /** `installs`: the app ids that will be installed; `steps`: the steps the switch will go through. */
  | { phase: "ask"; installs: string[]; steps: MigrationStep[] }
  | { phase: "moving"; steps: MigrationStep[]; current: MigrationStep; done: MigrationStep[] }
  /** `kept`: the settings carried over (CARRIED_SETTINGS keys). */
  | { phase: "done"; kept: string[] }
  | { phase: "failed"; reason: string };

export const switchSheet = signal<SwitchSheetState | null>(null);
