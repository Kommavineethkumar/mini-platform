// "Code" on a task: how many places in the Editor's files were written for it on this device, and the way there. The Editor is asked
// (`editor.task.code.v1`) when the task opens and each time the person comes back to this view, never on a timer. Until it answers,
// and when it does not (not installed, its lab off, it may not say) or has nothing, nothing shows.
import { useEffect, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { mini } from "@mini/sdk";

const EDITOR = "dev.mini.editor", ACTION = "editor.task.code.v1";
/** Coming back is heard more than once (the view, the window): one look is enough. */
const AGAIN_MS = 1000, NAMED = 3;
/** The Editor names at most this many commits, so there may be more. */
const LISTED = 5;

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
const num = (v: unknown): number => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : 0);

/** "3 places in 2 files" and up to three names, or "3 places in 2 files and 2 commits", which fills the line; null for nothing kept and for anything that is not an answer. `commits` is left out by an Editor that can't ask git. */
export function readTaskCode(answer: unknown): { words: string; names: string[] } | null {
  const { files, places, total, commits } = rec(answer), n = num(files) ? num(total) : 0, made = Array.isArray(commits) ? commits.length : 0;
  if (!Array.isArray(places) || (!n && !made)) return null;
  const names = places.map(rec).map((p) => (typeof p.name === "string" && p.name ? p.name : typeof p.path === "string" ? p.path.split("/").pop() ?? "" : "")).filter(Boolean);
  const words = [n ? `${count(n, "place")} in ${count(num(files), "file")}` : "", made >= LISTED ? `the last ${made} commits` : made ? count(made, "commit") : ""].filter(Boolean).join(" and ");
  return { words: `${words}, on this device`, names: made ? [] : [...new Set(names)].slice(0, NAMED) };
}

async function ask(task: string): Promise<ReturnType<typeof readTaskCode>> {
  // An action nobody offers is a failed request in Mini's log, so the list is read first; one that cannot be read stops nothing.
  const list = rec(await mini.cap<unknown>("actions.invoke", "list", {}).catch(() => null)).actions;
  if (Array.isArray(list) && !list.some((a) => rec(a).id === ACTION)) return null;
  return readTaskCode(await mini.call<unknown>(ACTION, { task }));
}

export function TaskCode({ task: { id, title } }: { task: { id: string; title: string } }) {
  const [said, setSaid] = useState<{ id: string; code: NonNullable<ReturnType<typeof readTaskCode>> } | null>(null);
  useEffect(() => {
    let turn = 0, last = 0;
    const look = () => {
      if (Date.now() - last < AGAIN_MS) return;
      last = Date.now();
      const mine = ++turn;
      ask(id).catch(() => null).then((code) => { if (mine === turn) setSaid(code && { id, code }); });
    };
    let off = () => {};
    try { off = mini.onActive((active) => { if (active) look(); }); } catch { look(); /* a host that does not say */ }
    window.addEventListener("focus", look);
    return () => { turn++; off(); window.removeEventListener("focus", look); };
  }, [id]);
  if (said?.id !== id) return null;
  const { words, names } = said.code;
  const open = () => { try { mini.ui.openView({ app: EDITOR, view: "main", params: { taskCode: { id, title } } }); } catch { mini.ui.toastError("The Editor could not be opened. Try again."); } };
  return (
    <section class="work" aria-label="Code">
      <h3 class="lbl">Code</h3>
      <div class="work-list"><div class="work-undo">
        <Icon name="code" size={14} />
        <span class="work-t"><span>{words}</span> <span class="muted">{names.join(", ")}</span></span>
        <button type="button" class="btn sm" onClick={open}>Open in Editor</button>
      </div></div>
    </section>
  );
}
