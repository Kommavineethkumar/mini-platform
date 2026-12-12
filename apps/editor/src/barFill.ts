// "The bar knows the pane", filled in from the pane (CONTRACT § 5, "Filled in from the pane"; hub command.html#bar: "its
// first suggestions are verbs for that app"). With the command bar open over the Editor, "Write a workspace file", "Read a
// workspace file" and "Open a file in the editor" asked for a path the person had to type, though the file is open in front
// of them. The Editor now answers the bar's ask with the tab in front, by its name. The path only goes into the bar's form,
// where the person sees it with a line naming it and can change it; nothing is read, written or stored for it, and only the
// person's own press runs the action. A never-saved draft has no path, so it fills nothing.
import { useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";

/** An ask as the SDK hands it over (`mini.bar.onFill`). */
export interface FillAsk { action: string; fields: readonly string[] }
/** A tab as the view holds it. */
export interface FillTab { path: string; name: string; kind: "text" | "binary" | "large"; draft?: boolean }
/** What the view holds when the bar asks. */
export interface EditorFillContext { tabs: readonly FillTab[]; active: string | null }
export type FillAnswer = Record<string, { value: string; label?: string }>;

/** Actions whose `path` is the tab in front. A write needs a text tab: the Editor can't show a write over a binary file. */
const PATH_ACTIONS = new Set(["editor.open.v1", "editor.read.v1", "editor.write.v1"]);
const WRITE = "editor.write.v1";

const NAME_MAX = 40;
const LABEL_MAX = 80;
const HIDDEN = /[\p{Cc}\p{Cf}]/u;
const short = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/**
 * The path for `ask`, from the tab in front, or null: an action the Editor does not fill, no path asked, no tab in front, a
 * draft (it has no file yet), a path that is not workspace-relative, or, for a write, a tab that is not text.
 */
export function editorFill(ask: FillAsk, ctx: EditorFillContext): FillAnswer | null {
  if (!PATH_ACTIONS.has(ask.action) || !ask.fields.includes("path") || !ctx.active) return null;
  const tab = ctx.tabs.find((t) => t.path === ctx.active);
  if (!tab || tab.draft || tab.path.startsWith("draft:") || tab.path.startsWith("/") || !tab.path.trim() || HIDDEN.test(tab.path)) return null;
  if (ask.action === WRITE && tab.kind !== "text") return null;
  const name = tab.name.trim() && !HIDDEN.test(tab.name) ? tab.name.trim() : tab.path.slice(tab.path.lastIndexOf("/") + 1);
  return { path: { value: tab.path, label: short(`“${short(name, NAME_MAX)}”, the file open in this pane`, LABEL_MAX) } };
}

/** The part of `mini.bar` this uses; absent with an older SDK, and then nothing is filled. */
export interface FillBarLike { onFill?: (h: (req: FillAsk) => FillAnswer | null) => () => void }

/** Answer the bar's fills from what the view holds when it asks (`read` gives it). */
export function useBarFill(read: () => EditorFillContext, bar: FillBarLike | undefined = (mini as { bar?: FillBarLike }).bar): void {
  const held = useRef(read);
  held.current = read;
  useEffect(() => {
    if (!bar?.onFill) return;
    return bar.onFill((req) => editorFill(req, held.current()));
  }, [bar]);
}
