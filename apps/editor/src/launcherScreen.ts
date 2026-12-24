// "Open a recent file in the Editor" in Mini's launcher (`launcher.commands` in the manifest, CONTRACT § 5 "Launcher screens"):
// the files the person opened, newest first. Paths only, never what a file holds. Data only: Mini draws it. Pure.
import type { LauncherAnswer } from "@mini/types";
import { basename, dirname } from "./paths";
import { readRecent } from "./recent";
import { iconOf } from "./widgets";

const PATH_MAX = 1000;
/** One line without control characters, at most `max` long: what a row may hold. */
const oneLine = (s: string, max: number): string => s.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, max);

/** `stored`: the recent files as the view keeps them (recent.ts). */
export function recentScreen(stored: unknown): LauncherAnswer {
  return {
    screen: "list", placeholder: "Search recent files",
    items: readRecent(stored).filter((f) => f.path.length <= PATH_MAX).map((f, i) => ({
      id: `f${i}`, title: oneLine(basename(f.path), 200) || "Unnamed file", subtitle: oneLine(dirname(f.path), 300) || "Workspace folder", icon: iconOf(f.path),
      actions: [
        { do: "open", title: "Open in Editor", icon: "code", view: "main", params: { path: f.path } },
        { do: "copy", title: "Copy path", icon: "copy", key: "Mod+Shift+C", text: f.path },
        { do: "insert", title: "Type the path where I was", icon: "edit", text: f.path },
      ],
    })),
    empty: { title: "No recent files", text: "Files you open in the Editor show up here." },
  };
}
