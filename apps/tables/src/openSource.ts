// Opening the file a row was read from, on the person's own press: a PDF in the Reader at its page, anything else in Files.
import { mini, type SourceRef, sourceView } from "@mini/sdk";
import type { Disk } from "./disk";

/** The first of `places` that is there. */
export async function openSource(places: readonly SourceRef[], disk: Pick<Disk, "stat">, open: (view: ReturnType<typeof sourceView>) => void = (view) => mini.ui.openView(view)): Promise<void> {
  for (const place of places) if ("path" in place && (await disk.stat(place.path)).exists) { open(sourceView(place)); return; }
  throw new Error("This file is no longer there. It may have been moved or renamed.");
}
