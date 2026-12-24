// Files answers an agent that reads a folder (`files.folder.read.v1`). What does the reading is fetched with the first question.
import { useLayoutEffect } from "preact/hooks";
import { mini } from "@mini/sdk";

export function useReadFolder(): void {
  useLayoutEffect(() => mini.handle("files.folder.read.v1", async (input, ctx) => (await import("./read")).readFolder(input, ctx)), []);
}
