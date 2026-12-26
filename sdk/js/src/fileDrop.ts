// Files dropped on this view: the person picks a file up in Files and drops it on the pane, and it goes into what the view shows
// (CONTRACT § 5, "Files dropped on a view"; docs/INTEGRATION.md, "Taking files dropped on your app"). Labs: `labs.filedrag`.
//
//   const stop = mini.files.take({ says: "board", accept: ["picture"], onFiles: ({ files, at }) => { … return { ok: true }; } });
//
// App frames cannot read a drag that began in another frame, so the shell draws the drop area over the pane, in Mini's words, and
// only the person's drop (or the same row in Files' More menu) hands the files over. A path is all an app gets: to read
// the file it needs its own access to the workspace folder, and says so in plain words when it has none.
import { FILES_TAKE, parseAccept, parseCarriedFiles, parseFilesTaken, type CarriedFile, type FilesAnswer, type FilesInto, type FilesTaken } from "@mini/types/fileDrop";
import { parsePagesAnswer } from "./pages";

export * from "@mini/types/fileDrop";

export interface TakeFiles {
  /** What the files would go into: it picks Mini's words over the pane ("Add to this note", "Attach to your message", "Open here"). */
  says: FilesInto;
  /** "picture", "file", "folder", and endings such as ".csv". Left out: any file, no folder. A drop with anything else in it is not offered. */
  accept?: readonly string[];
  /** The person dropped them. Answer `{ ok: false, reason }` in plain words when what is shown cannot take them now. */
  onFiles(taken: FilesTaken): FilesAnswer | Promise<FilesAnswer>;
}

export interface MiniFiles {
  /** Take files while what this view shows can: call it when that starts, and the function it returns when it ends. The last call counts. */
  take(how: TakeFiles): () => void;
  /** Files only: what the person is dragging now, or null when they let go. The shell ignores it from any other app. */
  carry(files: readonly CarriedFile[] | null): void;
  /** Files only: whether an open pane takes these files. With `at`, Mini also shows its menu of those panes there. */
  offer(files: readonly CarriedFile[], at?: { x: number; y: number }): Promise<boolean>;
}

/** The shell may first ask which apps open this kind of file. */
export const OFFER_TIMEOUT_MS = 5000;

export interface FilesHost {
  /** Posts to the shell; false while there is no shell to hear it yet. */
  post(type: string, payload: Record<string, unknown>): boolean;
  request(type: string, payload: Record<string, unknown>, timeoutMs: number): Promise<Record<string, unknown>>;
  handle(name: string, fn: (input: unknown) => unknown): () => void;
}

export function makeFiles(host: FilesHost): { api: MiniFiles; connected(): void } {
  let taking: TakeFiles | null = null;
  let sent = "";
  let handled = false;
  const say = () => {
    const accept = taking && parseAccept(taking.accept);
    const payload = taking && accept ? { into: taking.says, accept } : { into: null };
    const now = taking ? JSON.stringify(payload) : "";
    if (now !== sent && host.post("files.into", payload)) sent = now;
  };
  return {
    api: {
      take(how) {
        taking = how;
        if (!handled) {
          handled = true;
          host.handle(FILES_TAKE, async (input) => {
            const taken = parseFilesTaken(input), to = taking;
            return taken && to ? parsePagesAnswer(await to.onFiles(taken)) : { ok: false, reason: "" };
          });
        }
        say();
        return () => { if (taking === how) { taking = null; say(); } };
      },
      carry(files) {
        const checked = files && parseCarriedFiles(files);
        if (!files || checked) host.post("files.carry", { files: checked });
      },
      async offer(files, at) {
        const checked = parseCarriedFiles(files);
        if (!checked) return false;
        try { return (await host.request("files.offer", { files: checked, ...(at ? { at: { x: at.x, y: at.y } } : {}) }, OFFER_TIMEOUT_MS)).any === true; }
        catch { return false; } // an older shell never answers
      },
    },
    // The shell knows nothing of this document yet.
    connected() { sent = ""; say(); },
  };
}

/** The command that tells Files and Notes whether the lab is on (ui/shell/src/state/fileCarry.ts). Files hears it again when other panes begin or stop taking files. */
export const FILE_DRAG_COMMAND = "labs.filedrag";
export interface FileDragLab { on(): boolean; follow(fn: (on: boolean) => void): () => void }
/** Follow it from the moment the app loads: made in a view it could miss the shell's first word. A shell that never says it means off. */
export function watchFileDrag(m: { on(name: "command", fn: (cmd: { name: string; args?: unknown }) => void): unknown }): FileDragLab {
  let on = false;
  const told = new Set<(on: boolean) => void>();
  m.on("command", (cmd) => {
    if (cmd?.name !== FILE_DRAG_COMMAND) return;
    on = (cmd.args as { on?: unknown } | undefined)?.on === true;
    for (const fn of [...told]) fn(on);
  });
  return { on: () => on, follow(fn) { told.add(fn); return () => { told.delete(fn); }; } };
}
