// Images kept with a note, through the same worker actions an agent would call (src/worker.ts, src/images.ts). Beside `api`
// (src/api.ts) and not in it: only this device's notes keep images, so a shared space's store never takes these calls.
import { mini } from "@mini/sdk";
import type { NotesActions } from "../core";

const notes = () => mini.typed<NotesActions>();

export const imageApi = {
  /** Keep an image with note `id` under an id the view already wrote into the text. */
  add: (id: string, image: { imageId: string; data: string; mime: string; name?: string }, expectedWorkspace?: string) => notes().call("notes.images.add.v1", { id, ...image, expectedWorkspace }),
  get: (id: string, imageId: string) => notes().call("notes.images.get.v1", { id, imageId }),
};
