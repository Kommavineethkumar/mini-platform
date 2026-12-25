// What a person can calmly do about a part of Mini that uses a lot: what it is, how to make it smaller, and the page of Mini
// where that is done, when there is one. Words only: nothing here stops, clears or closes anything. Pages are Mini's own
// (Settings, Library), which open without asking for more access. Pure.
import { ABOUT } from "./pond";
import type { MetricsGroupKind } from "./types";

/** One of Mini's own pages, with where on it. */
export interface MiniPage { view: "settings" | "library"; params?: Record<string, string> }

export interface Advice {
  what: string;
  /** What helps, as one or two things to do. */
  help: string;
  go?: { label: string; page: MiniPage };
}

const BACKGROUND: Advice["go"] = { label: "Open Background tasks", page: { view: "settings", params: { section: "running" } } };

/** An app a person added; some of Mini's own can't be turned off, so that is not offered for them. */
const added = (id: string) => !id.startsWith("dev.mini.");

/** For a part of Mini that is running. `app`: the name and id of the app a helper works for. */
export function partAdvice(kind: MetricsGroupKind, app?: { id: string; name: string } | null): Advice {
  const what = ABOUT[kind];
  switch (kind) {
    case "host": return { what, help: "Close panes you are done with. If it stays high, quit Mini and open it again when it suits you.", go: BACKGROUND };
    case "webview": return { what, help: "Close the apps, tabs and panes you are done with one at a time, and see if this goes down." };
    case "engine": return { what, help: "Close the tabs you are done with, starting with video, maps and very long pages." };
    case "terminal": return { what, help: "Let it finish, or press Ctrl C in the terminal where it runs to stop it." };
    case "service": return app
      ? { what, help: `Let it finish, or close what you have open in ${app.name}.${added(app.id) ? ` If you do not use ${app.name}, turn it off on its page in the Library.` : ""}`,
        ...(added(app.id) ? { go: { label: `Open ${app.name} in the Library`, page: { view: "library", params: { appId: app.id } } } } : {}) }
      : { what, help: "Let it finish, or close the app it works for.", go: BACKGROUND };
    default: return { what, help: "They belong to work Mini is doing, like a chat or a routine. Let it finish, or pause it under Background tasks.", go: BACKGROUND };
  }
}
