// Looks for a pattern in a thread of its own and ends it when it takes too long in one file: some patterns take longer than the
// age of the world on a single line, and in the window itself that would be a frozen Editor with unsaved text in it.
import type { PatternAsk, PatternFile } from "./model";
import type { FromThread } from "./pattern.worker";

/** Said as it is, with no offer to try the same again. */
export class PatternStop extends Error {}
export const TOO_SLOW = "This pattern takes too long to look for. Try a simpler one.";
/** Longest in one file, and for the thread to start. */
export const FILE_MS = 2000, START_MS = 10_000;

export type StartThread = () => Pick<Worker, "postMessage" | "terminate" | "onmessage" | "onerror"> | Promise<Pick<Worker, "postMessage" | "terminate" | "onmessage" | "onerror">>;
const started: StartThread = async () => new (await import("./pattern.worker?worker&inline")).default();

/** What was found in each file, by path; null once it is not wanted any more. */
export async function lookFor(ask: PatternAsk, cancelled: () => boolean, start: StartThread = started, fileMs = FILE_MS): Promise<{ found: Map<string, PatternFile>; cut: boolean } | null> {
  let thread: Awaited<ReturnType<StartThread>>;
  try { thread = await start(); } catch { throw new PatternStop("Looking for a pattern does not work in this window."); }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise((done, fail) => {
      const found = new Map<string, PatternFile>();
      const wait = (ms: number) => { clearTimeout(timer); timer = setTimeout(() => (cancelled() ? done(null) : fail(new PatternStop(TOO_SLOW))), ms); };
      thread.onerror = () => fail(new PatternStop("This pattern could not be looked for."));
      thread.onmessage = ({ data }: { data: FromThread }) => {
        if (cancelled()) { done(null); return; }
        if ("ready" in data) { wait(fileMs); thread.postMessage(ask); return; }
        if ("end" in data) { done({ found, cut: data.cut }); return; }
        const path = ask.files[data.at]?.path;
        if (path !== undefined && data.found) found.set(path, data.found);
        wait(fileMs);
      };
      wait(START_MS);
    });
  } finally { clearTimeout(timer); thread.terminate(); }
}
