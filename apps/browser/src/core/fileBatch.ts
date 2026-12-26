// "Save files from this page": saving many files, one start at a time and a few at once. Pure: how a file is started and how it is
// known to have landed are the caller's (../pageFiles.ts). One failure never stops the rest, and Stop starts nothing more.
//
// Starts go one after another because the engine only says "a download started", not which press asked for it. Two files that may get
// the same name are never under way together: the host gives the second one a new name ("notes (1).pdf") only once the first is there.
import type { PageFile } from "./pageFiles";

/** `answer`: nothing came. `page`: the site showed a page (often a sign-in) instead. `shown`: a private tab's file that only opens. */
export type FailWhy = "answer" | "page" | "shown" | "gone" | "blocked" | "failed";
export type ItemState = "waiting" | "starting" | "saving" | "saved" | "failed" | "stopped";
export interface BatchItem {
  file: PageFile;
  state: ItemState;
  why?: FailWhy;
  /** The name it has in Downloads. */
  savedAs?: string;
  /** Its row in the Downloads list. */
  row?: string;
}
export type Landed = { ok: true; name: string } | { ok: false; why: FailWhy | "clash" | "stopped" };
export type Started = { ok: true; row: string; name: string; landed: Promise<Landed> } | { ok: false; why: FailWhy };

export interface BatchDeps {
  start(file: PageFile): Promise<Started>;
  changed(items: BatchItem[]): void;
  /** Between two starts, so a small site is not hurried. */
  pause(): Promise<void>;
  atOnce?: number;
}

export const AT_ONCE = 3;

/** Names that would land on each other, whatever their capitals. */
const nameKey = (n: string): string => n.normalize("NFC").toLowerCase();

/** Save every waiting item. Answers when nothing is under way any more. */
export async function runBatch(items: BatchItem[], d: BatchDeps, signal: AbortSignal): Promise<BatchItem[]> {
  const list = items.map((i) => ({ ...i }));
  const underWay = new Map<BatchItem, { name: string; end: Promise<void> }>();
  const again = new Set<BatchItem>();
  const tell = () => d.changed(list.map((i) => ({ ...i })));
  const set = (i: BatchItem, patch: Partial<BatchItem>) => { Object.assign(i, patch); if (patch.state !== "failed") delete i.why; tell(); };
  const max = Math.max(1, d.atOnce ?? AT_ONCE);

  for (;;) {
    if (signal.aborted) break;
    const taken = new Set([...underWay.values()].map((u) => u.name));
    const next = underWay.size < max ? list.find((i) => i.state === "waiting" && !taken.has(nameKey(i.file.name))) : undefined;
    if (!next) {
      if (!underWay.size) break;
      await Promise.race([...underWay.values()].map((u) => u.end));
      continue;
    }
    set(next, { state: "starting" });
    const s = await d.start(next.file).catch((): Started => ({ ok: false, why: "failed" }));
    if (!s.ok) { set(next, signal.aborted ? { state: "stopped" } : { state: "failed", why: s.why }); continue; }
    set(next, { state: "saving", row: s.row });
    const end = s.landed.then((r) => {
      underWay.delete(next);
      if (r.ok) set(next, { state: "saved", savedAs: r.name });
      else if (r.why === "stopped") set(next, { state: "stopped" });
      // Another file had the name it was given: once more, on its own, now that the other one is there to be seen.
      else if (r.why === "clash" && !again.has(next)) { again.add(next); set(next, { state: "waiting" }); }
      else set(next, { state: "failed", why: r.why === "clash" ? "failed" : r.why });
    });
    underWay.set(next, { name: nameKey(s.name || next.file.name), end });
    if (list.some((i) => i.state === "waiting")) await d.pause();
  }
  // Stopped: what had started may still finish.
  while (underWay.size) await Promise.race([...underWay.values()].map((u) => u.end));
  for (const i of list) if (i.state === "waiting" || i.state === "starting") i.state = "stopped";
  tell();
  return list;
}

export interface BatchCount { all: number; saved: number; failed: number; stopped: number; open: number }
export function countOf(items: readonly BatchItem[]): BatchCount {
  const n = (...s: ItemState[]) => items.filter((i) => s.includes(i.state)).length;
  return { all: items.length, saved: n("saved"), failed: n("failed"), stopped: n("stopped"), open: n("waiting", "starting", "saving") };
}

const files = (n: number): string => (n === 1 ? "1 file" : `${n} files`);

/** The one line that says how it is going. */
export function batchLine(items: readonly BatchItem[], phase: "saving" | "stopping" | "done"): string {
  const c = countOf(items);
  if (phase === "saving") return c.all === 1 ? "Saving 1 file" : `Saving ${files(c.all)}, ${c.saved + c.failed} done`;
  if (phase === "stopping") {
    const going = items.filter((i) => i.state === "saving" || i.state === "starting").length;
    return going ? `Stopping. ${going === 1 ? "1 file that had started is" : `${going} files that had started are`} finishing` : "Stopping";
  }
  if (c.saved === c.all) return `${files(c.all)} saved to Downloads`;
  const head = c.saved ? `${c.saved} of ${files(c.all)} saved to Downloads` : "Nothing was saved";
  const bad = c.failed ? `${c.failed} didn't download` : "";
  return `${c.stopped ? "Stopped. " : ""}${head}${bad ? `. ${bad}` : ""}`;
}

export const WHY_LINE: Record<FailWhy, string> = {
  answer: "The site didn't send the file",
  page: "The site showed a page instead of the file. You may need to sign in there again",
  shown: "The site only opens this file. In a private tab, open it and save it from there",
  gone: "The page changed before this file was reached",
  blocked: "Your organisation doesn't allow this download",
  failed: "The download stopped before it was complete",
};

/** The files that failed, or those a Stop left out, waiting again; the rest stay as they are. */
export const againItems = (items: readonly BatchItem[], which: "failed" | "stopped"): BatchItem[] =>
  items.map((i) => (i.state === which ? { file: i.file, state: "waiting" } : { ...i }));
