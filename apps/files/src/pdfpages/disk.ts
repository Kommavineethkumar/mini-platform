// Join and split PDFs (Labs): files read whole and the new PDF written, through Mini and in pieces, because one call carries 10 MB.
import { mini } from "@mini/sdk";
import { nextFreeName, formatBytes } from "../core";
import { pathSafety, WORKSPACE } from "../policy";
import { packSteps } from "../zip/disk";
import { fileWriter, WRITE_PIECE } from "../zip/unpack";
import { Stopped, type BuildWatch } from "./build";
import { PageProblem } from "./pdf";

const PIECE = 8 * 1024 * 1024;
/** One file, and all of them together: they are held in memory while the sheet is open. */
export const MOST_FILE = 200 * 1024 * 1024, MOST_ALL = 300 * 1024 * 1024;

/** The whole file. `room`: how much more may be held. */
export async function readFile(path: string, room: number, live: () => boolean, progress: (share: number) => void): Promise<Uint8Array> {
  const safety = pathSafety(path), workspace = mini.context?.workspace;
  if (safety.blocked) throw new PageProblem(safety.reason ?? "This path is blocked.");
  let whole: Uint8Array | undefined;
  for (let at = 0; ;) {
    let got: { data: string; size: number };
    try { got = await mini.fs.read(`${WORKSPACE}/${path}`, { encoding: "base64", offset: at, length: PIECE }); }
    catch (e) { const { code, message } = (e ?? {}) as { code?: string; message?: string }; throw new PageProblem(code === "not_found" ? "It is no longer in this folder." : message ? `Mini could not read it: ${message}` : "Mini could not read it."); }
    if (!live()) throw new Stopped();
    if (workspace !== mini.context?.workspace) throw new PageProblem("The workspace changed.");
    if (!got.size) throw new PageProblem("The file is empty.");
    if (got.size > MOST_FILE) throw new PageProblem(`It is ${formatBytes(got.size)}. Files can arrange PDFs of up to ${MOST_FILE / 1024 / 1024} MB.`);
    if (got.size > room) throw new PageProblem(`Together the files are more than ${MOST_ALL / 1024 / 1024} MB, the most Files can arrange at once.`);
    whole ??= new Uint8Array(got.size);
    const text = atob(got.data);
    if (got.size !== whole.length || !text.length || at + text.length > whole.length) throw new PageProblem("It changed while Files was reading it. Try again.");
    for (let i = 0; i < text.length; i++) whole[at + i] = text.charCodeAt(i);
    at += text.length;
    progress(at / whole.length);
    if (at === whole.length) return whole;
  }
}

export const namesIn = (folder: string): Promise<string[]> => packSteps.names(folder);

/** Writes the PDF as a new file and answers where it is. It gets its name only once it is whole; one that breaks off leaves nothing. */
export async function writeNew(folder: string, name: string, bytes: Uint8Array, watch: BuildWatch): Promise<string> {
  const writer = fileWriter(folder, packSteps);
  try {
    for (let at = 0; at < bytes.length; at += WRITE_PIECE) {
      if (!watch.go()) throw new Stopped();
      await writer.write(bytes.subarray(at, at + WRITE_PIECE));
      watch.progress(Math.min(1, (at + WRITE_PIECE) / bytes.length));
    }
    if (!watch.go()) throw new Stopped();
    return await writer.finish(async () => nextFreeName(name, await packSteps.names(folder)));
  } catch (error) { await writer.drop(); throw error; }
}
