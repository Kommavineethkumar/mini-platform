// A note that is not here may have been moved to another workspace of this person's (docs/design/move-work.md). Mini remembers where it
// went, opens it there and says so; Notes asks before it says that the note is gone.
import { mini } from "@mini/sdk";

/** True when Mini knew it and opened it there. `title`: a link in a note is a name. */
export const followMoved = async (what: { key?: string; title?: string }): Promise<boolean> => {
  try { return await mini.places?.follow?.(what) === true; } catch { return false; }
};
