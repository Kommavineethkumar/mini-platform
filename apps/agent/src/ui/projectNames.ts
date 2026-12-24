// Labs: Projects. The Agent's view asks Mini's window for the names in the person's projects (`@mini/types/projectNames`), once per look and only
// while the window has said there are some. Nothing is kept here.
import { NAMES_ASKED, NAMES_LAB, NAMES_TOLD, type NamesAnswer, parseNamesAnswer } from "@mini/types/projectNames";

type Shell = { on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void };
const WAIT_MS = 4000;
const tellShell = (msg: Record<string, unknown>) => { if (window.parent !== window) window.parent.postMessage({ mini: 1, ...msg }, "*"); };

let on = false, seq = 0;
const waiting = new Map<string, (a: NamesAnswer | null) => void>();
/** The window has projects to look up. */
export const projectNamesOn = (): boolean => on;

/** Follow the window. Call it before anything awaits, so its first word is not missed. */
export function watchProjectNames(m: Shell): () => void {
  return m.on("command", (cmd) => {
    const a = cmd.args as { on?: unknown; re?: unknown; answer?: unknown } | undefined;
    if (cmd.name === NAMES_LAB) on = a?.on === true;
    else if (cmd.name === NAMES_TOLD && typeof a?.re === "string") waiting.get(a.re)?.(parseNamesAnswer(a.answer));
  });
}

/** Ask once. Null when the window does not answer, or says nothing that reads. */
export function askProjectNames(project?: string, signal?: AbortSignal, workspace?: string, post = tellShell): Promise<NamesAnswer | null> {
  if (!on || signal?.aborted) return Promise.resolve(null);
  const id = `pn${++seq}`;
  return new Promise((resolve) => {
    const end = (a: NamesAnswer | null) => { clearTimeout(timer); signal?.removeEventListener("abort", stop); waiting.delete(id); resolve(a); };
    const stop = () => end(null);
    const timer = setTimeout(stop, WAIT_MS);
    signal?.addEventListener("abort", stop);
    waiting.set(id, end);
    post({ type: NAMES_ASKED, id, ...(project === undefined ? {} : { project }), ...(workspace ? { workspace } : {}) });
  });
}
