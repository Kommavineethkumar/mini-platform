// What the Browser tells Recipes about, for a routine that waits for it (docs/design/cross-app-flow.md, "Apps to Recipes"): a page
// newly bookmarked, and one newly put on Read later. Only what the person did themselves, never in a private tab, and only where the
// page is and what it is called: nothing it says. What is sent is built in core/happened.ts. A download goes its own way (tellRecipes.ts).
import { tellRoutinesFromView } from "@mini/sdk/routineEvents";
import { type Happened, pageBookmarked, pageSavedForLater } from "./core/happened";
import { mini } from "./mini";

/** Never waited for, and never the failure of what was done. */
const tell = (what: Happened | null): void => { if (what) void tellRoutinesFromView(mini, what.event, what.payload); };

/** After the person bookmarked a page. An edit of a bookmark is no news. */
export function tellBookmarked(ask: { url: string; private?: boolean; edit?: unknown }, title: string, folder?: string | null): void {
  if (!ask.edit) tell(pageBookmarked({ url: ask.url, title, folder, private: ask.private }));
}
/** After the person put a page on Read later. The list takes none from a private tab, so there is none here. */
export const tellSavedForLater = (page: { url: string; title: string }): void => tell(pageSavedForLater(page));
