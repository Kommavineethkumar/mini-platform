import { mini } from "@mini/sdk";
import { hostPath } from "../policy";
import { asideOf } from "./another";

/** Whether a file is at `path`: "unknown" when the host will not say. */
export async function look(path: string): Promise<"there" | "gone" | "unknown"> {
  if (asideOf(path)) return "gone"; // marks of a PDF that was there before (another.ts)
  try { return (await mini.fs.stat(hostPath(path))).exists === false ? "gone" : "there"; }
  catch (e) { return (e as { code?: unknown } | null)?.code === "not_found" ? "gone" : "unknown"; }
}
