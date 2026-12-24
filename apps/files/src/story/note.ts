// About this file (Labs): Files' own screens say what they made and from what (a zip unpacked, a picture made ready to send), as one
// small record for each new file. Nothing is written while the switch is off, and a record that fails changes nothing.
import { mini } from "@mini/sdk";
import { labSwitchOn } from "../labSwitch";
import { WORKSPACE } from "../policy";
import { madeFrom, originKey, STORY_KEY, type Made, type Origin } from "./origin";

/** Sizes are asked for up to here: past it, whether each file changed since is not worth the wait. */
const SIZED = 40;
async function keep(files: readonly { path: string; origin: (size?: number) => Origin }[]): Promise<void> {
  if (!files.length || !labSwitchOn(STORY_KEY)) return;
  try {
    const rows = await Promise.all(files.map(async ({ path, origin }) => [originKey(path), origin(files.length > SIZED ? undefined : (await mini.fs.stat(`${WORKSPACE}/${path}`).catch(() => undefined))?.size)] as const));
    for (let at = 0; at < rows.length; at += 200) await mini.cap("storage.kv", "setMany", { entries: Object.fromEntries(rows.slice(at, at + 200)) });
  } catch { /* Only not known later. */ }
}
/** `path` was made from the files `of`. */
export const noteMade = (how: Made, made: readonly { path: string; of: readonly string[] }[]): Promise<void> => {
  const now = Date.now();
  return keep(made.filter(({ of }) => of.length).map(({ path, of }) => ({ path, origin: (size) => madeFrom(path, how, of, now, size) })));
};
/** Files the person added from this computer. */
export const noteAdded = (paths: readonly string[]): Promise<void> => {
  const now = Date.now();
  return keep(paths.map((path) => ({ path, origin: (size): Origin => ({ path, at: now, by: "computer", ...(size === undefined ? {} : { size }) }) })));
};
/** For a job over many files (pick/job.ts): each one it finished, from the one it says it came from. */
export const noteJob = <T extends { done: readonly { from: string; to: string }[] }>(how: Made, from?: string) => (job: T): T => {
  void noteMade(how, job.done.filter(({ to }) => to).map((done) => ({ path: done.to, of: [from ?? done.from] })));
  return job;
};
