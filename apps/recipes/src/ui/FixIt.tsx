// The one step that puts a stopped run right (../whyFailed.ts `fixStep`): its button, the field it opens at, and, for a file or a
// folder that moved, where the one of the same name is now. Nothing is changed here: the person chooses, and saves or runs.
import { Icon, LinkButton } from "@mini/kit";
import { mini } from "@mini/sdk";
import { type ComponentChildren, createContext } from "preact";
import { useContext, useEffect, useRef, useState } from "preact/hooks";
import type { InputType, RecipeInput } from "../core";
import { maskSecrets } from "../readable";
import type { FixStep } from "../whyFailed";
import { openLibrary } from "./api";
import { openSwitch } from "./AskToRead";

export const FIX_ICON = { open: "popout", library: "search", access: "gear", rules: "gear", deleted: "trash", edit: "edit", switch: "gear" } as const;
/** A step there is a button for. */
export type FixButton = Exclude<FixStep, { kind: "none" }>;

const page = (view: string, params: Record<string, unknown>) => mini.ui.openView({ app: "core", view, params });

/** Go where it is put right. `edit` and `deleted` are here in Recipes, so whoever draws the button says how. */
export function doFix(fix: FixButton, here: { edit: (input?: string) => void; deleted?: () => void }) {
  switch (fix.kind) {
    case "open": mini.ui.openView({ app: fix.app, view: "main" }); return;
    case "library": openLibrary(fix.app); return;
    case "access": page("library", { appId: fix.app, section: "granted" }); return;
    case "rules": page("settings", { section: "agent", row: "add-rule" }); return;
    case "switch": openSwitch(fix); return;
    case "deleted": here.deleted?.(); return;
    case "edit": here.edit(fix.input);
  }
}

/** The app's own words and the action's name, under the sentence. */
export function OwnWords({ words, action }: { words: string; action?: string | undefined }) {
  if (!words && !action) return null;
  return <details class="rc-more"><summary>Technical details</summary>{words && <div class="rc-own-words">{maskSecrets(words)}</div>}{action && <code class="rc-mono">{action}</code>}</details>;
}

/** The input a form was opened to change, and what it was when the run stopped. `at` counts the presses, so each one goes there. */
export interface Fixing { input: string; was: string; at: number }
export const FixingField = createContext<Fixing | null>(null);

const leafOf = (path: string) => path.split("/").pop() ?? path;
const KIND: Partial<Record<InputType, "dir" | "file">> = { folder: "dir", path: "file" };

/** The one folder or file of that name in the workspace, or null: none, several, or not all of it could be looked through. */
export async function sameNameElsewhere(path: string, kind: "dir" | "file"): Promise<string | null> {
  const name = leafOf(path);
  if (!name || name === "." || path.includes("\n")) return null;
  const r = await mini.call<{ results?: { path?: unknown; kind?: unknown }[]; truncated?: unknown }>("files.search.v1", { query: name, namesOnly: true, maxDepth: 12, ...(kind === "dir" ? { folders: true } : {}) });
  if (r?.truncated !== false || !Array.isArray(r.results)) return null;
  const same = r.results.flatMap((x) => (x.kind === kind && typeof x.path === "string" && leafOf(x.path) === name && x.path !== path ? [x.path] : []));
  return same.length === 1 ? same[0] ?? null : null;
}

/** An input of a form. When the form was opened to change this one, the keyboard starts there, and what it held is looked for. */
export function FixHere({ input, value, onChange, children }: { input: RecipeInput; value: string; onChange: (v: string) => void; children: ComponentChildren }) {
  const fixing = useContext(FixingField), here = fixing?.input === input.name ? fixing : null;
  const box = useRef<HTMLDivElement>(null);
  const [found, setFound] = useState<string | null>(null);
  const kind = input.multiline ? undefined : KIND[input.type];
  const was = here?.was.trim().replace(/^\$\{workspace\}\//, "") ?? "";
  useEffect(() => {
    if (!here) return;
    // After the sheet has put the keyboard at its own start.
    const t = setTimeout(() => {
      const field = box.current?.querySelector<HTMLElement>("button.inp, input, textarea, select, button");
      field?.scrollIntoView?.({ block: "center" });
      field?.focus({ preventScroll: true });
    }, 0);
    return () => clearTimeout(t);
  }, [here?.at]);
  useEffect(() => {
    setFound(null);
    if (!here || !kind || !was) return;
    let live = true;
    sameNameElsewhere(was, kind).then((path) => { if (live) setFound(path); }, () => undefined);
    return () => { live = false; };
  }, [here?.at, was, kind]);
  if (!here) return <>{children}</>;
  const offer = found && value.trim() === here.was.trim() ? found : null;
  return (
    <div ref={box}>
      {children}
      <div role="status">{offer && <div class="rc-sub rc-found"><Icon name={kind === "dir" ? "folder" : "file"} size={12} /><span>One with the same name is at {offer}. <LinkButton onClick={() => { onChange(offer); box.current?.querySelector<HTMLElement>("button.inp, input")?.focus(); }}>Use this one</LinkButton></span></div>}</div>
    </div>
  );
}
