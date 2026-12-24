import { mini } from "@mini/sdk";
import type { Actions } from "./worker";

export const vehicles = mini.typed<Actions>();
export const explain = (e: unknown): string => (e as { message?: string } | null)?.message || "That did not work. Try again.";
