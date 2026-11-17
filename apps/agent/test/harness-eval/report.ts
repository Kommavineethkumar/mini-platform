import { mkdir, open, readFile, unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const reportFile = process.env.HARNESS_EVAL_REPORT_PATH ? pathToFileURL(resolve(process.env.HARNESS_EVAL_REPORT_PATH)) : new URL("../../../../tmp/agent-evals/harness.md", import.meta.url);
const liveHeading = "\n## Live model evaluations\n";

async function updateReport(update: (old: string) => string, file: URL) {
  await mkdir(new URL(".", file), { recursive: true });
  const lock = new URL(`${file.pathname}.lock`, file);
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  for (let attempt = 0; attempt < 500 && !handle; attempt++) {
    try { handle = await open(lock, "wx"); }
    catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  }
  if (!handle) throw new Error("Timed out waiting for the harness report lock");
  try {
    let old = "";
    try { old = await readFile(file, "utf8"); }
    catch (error) { if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error; }
    await writeFile(file, update(old));
  } finally {
    await handle.close();
    await unlink(lock);
  }
}

export async function writeOfflineReport(report: string, file = reportFile) {
  await updateReport(old => {
    const live = old.indexOf(liveHeading);
    return `${report.trimEnd()}\n${live < 0 ? "" : old.slice(live)}`;
  }, file);
}

export async function appendLiveReport(report: string, file = reportFile) {
  await updateReport(old => `${old.trimEnd() || "# Agent harness eval"}\n${liveHeading}\n${report.trimEnd()}\n`, file);
}
