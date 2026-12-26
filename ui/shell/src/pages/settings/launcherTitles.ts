// The launcher's own names for its rows, by row id, for the settings that list some of them. They come with the palette's
// module, which is split out of the first load; until then (and for a row that is not listed now) the id stands in.
import { useEffect, useState } from "preact/hooks";
import { RECIPES_HERE_ID, RECIPES_HERE_NAME } from "../../frame/palette/recipesHereId";
import { shellAppActions } from "../../state/nativeAppMenu";
import { launcherApps } from "../../state/launcher";
import { buttons, followButtons } from "../../state/buttons";
import { launcherSettings } from "../../state/launcherSettings";

const NONE: ReadonlyMap<string, string> = new Map();

async function loadTitles(): Promise<ReadonlyMap<string, string>> {
  const m = await import("../../frame/Palette");
  // Its row in the bar names the app in front, so here it goes by what it is for.
  return new Map([...m.buildItems(shellAppActions.peek()), ...m.SETTINGS].map((i): [string, string] => [i.id, i.title]).concat([[RECIPES_HERE_ID, RECIPES_HERE_NAME]]));
}

/** Read while `on`: a page with no row to name does not load the palette for it. */
export function useLauncherTitles(on = true): ReadonlyMap<string, string> {
  const [titles, setTitles] = useState(NONE);
  useEffect(() => {
    if (!on) return;
    followButtons();
    let live = true;
    loadTitles().then((t) => { if (live) setTitles(t); }, () => { /* the ids stand in for the names */ });
    return () => { live = false; };
  }, [on, shellAppActions.value, launcherApps.value, launcherSettings.value.commands, buttons.value]);
  return titles;
}
