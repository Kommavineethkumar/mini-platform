import { mini } from "@mini/sdk";
import type { Actions } from "./worker";

export const call = mini.typed<Actions>().call;
/** An error as a sentence for the person. */
export const words = (e: unknown): string => (e instanceof Error && e.message ? e.message : "That did not work. Try again.");
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
