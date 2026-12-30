// "Copy to another workspace…" (Labs, `labsOtherWorkspace`; docs/design/copy-to-workspace.md), the view's side: the command, the wait for
// the person's press in Mini's window, and the job with its Undo. Files learns of another workspace only by that press, and only the one
// chosen. The command shows while the lab is on and Mini says there is anywhere to copy to.
import type { Context } from "@mini/types";
import { PLACE_ASKED, PLACE_COPIED, PLACE_MAY, PLACE_PICKED, PLACE_SHOW, PLACE_UNDONE } from "@mini/types/placeCopy";
import { createLabSwitch } from "@mini/kit/src/labSwitch";
import { mini } from "@mini/sdk";
import { useEffect, useRef } from "preact/hooks";
import { api, explain } from "../api";
import { useLabSwitch } from "../labSwitch";
import type { MoreRow } from "../MoreMenu";
import { topMost } from "../pick/names";
import type { Jobs } from "../pick/useJobs";
import { WORKSPACE } from "../policy";
import { type AcrossPlan, leaf, type Place, planAcross } from "./plan";
import type { Arrived } from "./receive";
import { type AcrossSteps, sendAcross, undoAcross } from "./send";

export const ACROSS_KEY = "labsOtherWorkspace";
export const COPY_ACROSS = "Copy to another workspace…";

const may = createLabSwitch(PLACE_MAY);
/** The open view, which waits for the person's press in Mini's window. */
let hear: ((args: unknown) => void) | undefined;
/** The shell answered an ask. */
export const answerAcross = (args: unknown): void => { hear?.(args); };
/** Listen for the shell. Call before the handshake (main.tsx). */
export function watchAcross(m: { on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void }): void {
  may.watch(m);
  m.on("command", (cmd) => { if (cmd?.name === PLACE_PICKED) answerAcross(cmd.args); });
}
/** For tests. */
export const setAcross = may.set;

const tell = (msg: Record<string, unknown>) => { if (window.parent !== window) window.parent.postMessage({ mini: 1, ...msg }, "*"); };
const bytesFrom = (data: string) => { const raw = atob(data), out = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i); return out; };

/** Files' own words where the host's name an id or a code. */
function words(where: string) {
  return (error: unknown): string => {
    const e = error as { code?: string; detail?: { reason?: unknown; detail?: { reason?: unknown } } } | null, reason = e?.detail?.reason ?? e?.detail?.detail?.reason;
    if (reason === "no_workspace_folder") return `${where} has no folder on this computer yet. Open Files there and choose one first.`;
    if (e?.code === "capability_not_granted") return `Files may not write in ${where}. Review its access there, in app settings.`;
    return explain(error);
  };
}

const stepsFor = (to: Context): AcrossSteps => ({
  read: async (path, offset, length) => {
    const got = await mini.fs.read(`${WORKSPACE}/${path}`, { encoding: "base64", offset, length });
    return { bytes: bytesFrom(got.data), size: got.size };
  },
  arrive: (input) => api.arriveIn(to, input),
  trash: (path, state) => api.trashIn(to, path, state),
});

export function useAcross(host: { workspace: string | undefined; jobs: Jobs; available: () => boolean }): (places: readonly Place[]) => MoreRow[] {
  const lab = useLabSwitch(ACROSS_KEY), can = may.use();
  const now = useRef(host);
  now.current = host;
  const waiting = useRef<{ id: string; plan: AcrossPlan; from: Context }>();
  const start = (id: string, plan: AcrossPlan, from: Context, to: Context, where: string) => {
    const { jobs, available } = now.current;
    if (jobs.running || !available()) { mini.ui.toast("Files is busy with something else. Nothing was copied. Try again when it is done."); return; }
    const steps = stepsFor(to), say = words(where);
    let made: Arrived[] = [];
    jobs.start({
      owner: ACROSS_KEY, kind: "copy", total: plan.files, doing: plan.files > 1 ? "Copying file" : "Copying",
      run: async (watch) => {
        const sent = await sendAcross(plan, from, where, steps, { ...watch, words: say });
        made = sent.made;
        if (made.length) tell({ type: PLACE_COPIED, id, items: made.map(({ path, kind }) => ({ path, kind })) });
        return sent.result;
      },
      back: async (_job, watch) => {
        const { result, gone } = await undoAcross(made, where, steps, { ...watch, words: say });
        if (gone.length) tell({ type: PLACE_UNDONE, id, paths: gone });
        // What someone has changed there stays, so there is nothing more to try with it.
        const kept = new Set(result.failed.filter((one) => /changed since/i.test(one.why)).map((one) => one.path));
        made = made.filter((one) => !gone.includes(one.path) && !kept.has(one.path));
        return made.length ? { ...result, rest: made.map(({ path }) => ({ from: path, to: path })) } : result;
      },
      show: () => tell({ type: PLACE_SHOW, id }),
    });
  };
  const began = useRef(start);
  began.current = start;
  useEffect(() => {
    const listen = (args: unknown) => {
      const { id, to, name } = (args ?? {}) as { id?: unknown; to?: Context; name?: unknown }, ask = waiting.current;
      if (!ask || ask.id !== id) return; // an answer to nothing, or to an ask that is over
      waiting.current = undefined;
      if (!to || typeof to.workspace !== "string" || typeof name !== "string") return;
      if (mini.context?.workspace !== ask.from.workspace) return; // the files asked about are in a workspace this view has left
      began.current(ask.id, ask.plan, ask.from, to, name);
    };
    hear = listen;
    return () => { if (hear === listen) hear = undefined; };
  }, []);
  useEffect(() => { waiting.current = undefined; }, [host.workspace]);

  const ask = async (places: readonly Place[]) => {
    const from = mini.context ? { ...mini.context } : undefined;
    if (!from?.workspace) return;
    let plan: AcrossPlan;
    try { plan = await planAcross(topMost(places), (folder) => api.listIn(from, folder)); }
    catch (error) { mini.ui.toast(explain(error)); return; }
    if (mini.context?.workspace !== from.workspace) return;
    const id = crypto.randomUUID();
    waiting.current = { id, plan, from };
    tell({ type: PLACE_ASKED, id, items: plan.items.map((x) => ({ title: leaf(x.path), kind: x.kind })), files: plan.files, bytes: plan.bytes, left: plan.left.length });
  };
  return (places) => lab && can && places.length ? [{ key: "copy-across", label: COPY_ACROSS, icon: "layers", onSelect: () => void ask(places) }] : [];
}
