// The way back that goes with "Send to…": the place while `labsMakeFrom` is off, as it always was, and the file's handle while it is
// on. Where no handle can be had the words go without a way back, rather than with the place.
import type { IntentBack } from "@mini/types";
import { api } from "../api";
import { labSwitchOn } from "../labSwitch";
import { handleBack, MAKE_KEY } from "./ref";

export async function wayBack(kind: "file" | "folder", path: string): Promise<IntentBack | null> {
  // The workspace folder has no handle, and "" says nothing about it.
  if (!path || !labSwitchOn(MAKE_KEY)) return { view: "main", params: kind === "folder" ? { folder: path } : { path } };
  try { return handleBack((await api.handle(path)).ref); } catch { return null; }
}
