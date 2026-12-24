// Code help (Labs, `labsCode`): starting a language program through Mini (`host.service`, CONTRACT § 3.5) and carrying its messages.
// Only a command the manifest names can start, in the workspace's folder, and Mini ends it when nothing is connected to it.
import { mini } from "@mini/sdk";
import { cleanLogTail, createStdioHelper } from "@mini/sdk/helper";
import type { Transport } from "./rpc";
import type { Command } from "./servers";

/** The pane may be gone without a word (closed, crashed): the program ends this long after. */
export const UNUSED_STOP_MS = 30_000;

export type Launch = { ok: true; root: string } | { ok: false; missing: boolean; message: string; logTail: string };
export interface Program {
  start(): Promise<Launch>;
  transport: Transport;
  /** The last lines it printed. */
  logTail(): Promise<string>;
  /** End it, in whichever state it is. */
  stop(): Promise<void>;
}
export interface Programs {
  /** Each command the Editor may run and where it is on this computer, or null. */
  find(): Promise<ReadonlyMap<string, string | null>>;
  launch(id: string, command: Command): Program;
}

const LIMIT = "Mini runs four of these programs for the Editor at a time, and four are running. Close another Editor, or a file in another language, and choose Restart.";

export const hostPrograms: Programs = {
  async find() {
    const r = await mini.cap<{ commands?: { command?: unknown; path?: unknown; absent?: unknown }[] }>("host.service", "probe", {});
    return new Map((r.commands ?? []).flatMap((c) => (typeof c.command === "string" ? [[c.command, typeof c.path === "string" && c.absent !== true ? c.path : null] as const] : [])));
  },
  launch(id, { command, args }) {
    const helper = createStdioHelper(mini, { id, command, args, workspace: true, unusedStopMs: UNUSED_STOP_MS });
    let onClose = () => {}, live = false;
    // A dropped line may have lost a message, and then the program's copy of a text is wrong without a sign of it: that is an
    // end here, even though the program may still run. The caller starts a new one.
    helper.onState((s) => { if (live && s.phase !== "ready") { live = false; onClose(); } });
    return {
      async start() {
        await helper.start();
        const s = helper.state();
        if (s.phase === "ready" && s.workspace) { live = true; return { ok: true, root: s.workspace }; }
        if (s.phase === "failed") return { ok: false, missing: s.reason === "command_missing", message: /too many helpers/i.test(s.message) ? LIMIT : s.message, logTail: s.logTail };
        return { ok: false, missing: false, message: s.phase === "ready" ? "This version of Mini can't start it in the workspace's folder." : `${command} did not start.`, logTail: "" };
      },
      transport: {
        send: (body) => helper.send(body),
        onMessage: (fn) => { helper.onMessage(fn); },
        onClose: (fn) => { onClose = fn; },
        close: () => { live = false; },
      },
      async logTail() {
        const r = await mini.cap<{ log?: unknown; service?: { logTail?: unknown } | null }>("host.service", "status", { id, log: true });
        return cleanLogTail(r.log ?? r.service?.logTail);
      },
      async stop() { live = false; await helper.stop(); helper.dispose(); },
    };
  },
};
