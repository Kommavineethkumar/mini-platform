// A workspace or project the person is in is gone while Mini is open: they were taken out of it, or it was removed. Its apps close and
// Mini goes to another workspace, so the person is told once, in a sentence, and gets back what they had typed there and not sent
// (sdk/types/typedWords.ts). The words are asked for just before the apps close, shown to this person only, and kept nowhere.
import type { Context, ContextsTree } from "@mini/types";
import { parseTypedWords, TYPED_WORDS } from "@mini/types/typedWords";
import { allFrames, callFrame } from "../frame/bridge";

/** How long the apps have to answer before they close. */
const ASK_MS = 800;
/** How much of the words the question shows. Copy takes all of them. */
const SHOWN = 400;

/** The name of the workspace or project of `was` that is no longer in the tree. Null when it is still there, and when the person signed that account out themselves. */
export function placeGone(before: ContextsTree | null | undefined, was: Context | null | undefined, now: ContextsTree): string | null {
  if (!was?.account || !now.accounts.some((a) => a.id === was.account)) return null;
  const find = (t: ContextsTree | null | undefined) => {
    const ws = t?.accounts.find((a) => a.id === was.account)?.orgs.flatMap((o) => o.workspaces).find((w) => w.id === was.workspace);
    return { ws, project: ws?.projects?.find((p) => p.id === was.project) };
  };
  const old = find(before), here = find(now);
  if (old.ws && !here.ws) return old.ws.name;
  return old.project && !here.project ? old.project.name : null;
}

/** What the person typed in the apps of `was` and did not send, app by app. */
export async function wordsThere(was: Context): Promise<string> {
  const views = allFrames().filter((c) => c.ready && (c.context?.workspace ?? was.workspace) === was.workspace);
  const said = await Promise.all(views.map((c) => callFrame(c, TYPED_WORDS, {}, ASK_MS).then((r) => (r.error ? "" : parseTypedWords(r.output)), () => "")));
  return [...new Set(said.filter(Boolean))].join("\n\n");
}

export const goneLine = (name: string): string => `You are no longer in ${name}, so its apps are closed here.`;

/** The question that gives the words back. */
export function goneQuestion(name: string, words: string, copied: (ok: boolean) => void) {
  const shown = [...words];
  return {
    title: `You are no longer in ${name}`, body: "Its apps are closed here. You had typed this and not sent it:",
    list: (shown.length > SHOWN ? `${shown.slice(0, SHOWN).join("")}…` : words).split(/\n+/), confirm: "Copy text",
    run: () => navigator.clipboard.writeText(words).then(() => copied(true), () => copied(false)),
  };
}
