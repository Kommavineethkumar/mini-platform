// The parts of the run card: what a finished command left behind that can go on somewhere else. Each looks at the run and is there
// only when it applies. A new one is a file of its own and a line in PARTS; the card draws them in this order.
import type { ComponentChildren } from "preact";
import type { IconName } from "@mini/kit";
import type { CmdEntry } from "../cmdLog";
import { tablePart } from "./tablePart";

export interface Run {
  entry: CmdEntry;
  /** What it printed, as Copy last command's output has it; null when that is no longer in the terminal. */
  output: { text: string; cut: boolean } | null;
  /** The same line by line, with the tabs it printed. */
  lines: { lines: readonly string[]; cut: boolean } | null;
  /** The other apps that are here and turned on, by what the card needs of them. */
  apps: Apps;
}
export interface Apps { files: boolean; tables: boolean; notes: boolean }

/** A press on the card. `run` rejects with words for the screen; the card stays open and says them. */
export interface Act { label: string; icon: IconName; run(): void | Promise<void> }

export interface Part {
  /** The best next step of the whole run, when this part has one: the card's first button. */
  act?: Act;
  /** What the first button does that its label does not say. */
  hint?: string;
  body: ComponentChildren;
}
export interface Tools {
  close(): void;
  copy(text: string, said: string): Promise<void>;
  toast(text: string): void;
}
export interface RunPart { id: string; look(run: Run, tools: Tools): Part | null }

export const PARTS: readonly RunPart[] = [tablePart];
