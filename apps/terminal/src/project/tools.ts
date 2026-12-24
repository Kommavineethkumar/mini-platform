// Labs: Your project's commands. Everything that is only needed once the lab is on and a shell is in a folder, in one piece.
export { closedBy, closedWords, commandsOf, inTop, joined, lookAt, slashes } from "./look";
export { lineFor, mayBeProjects, NOTHING, pin, ran, readMemory, whichRan, withArgs } from "./model";
export { onlyThis } from "./only";
export { watchWords, whyNotWatch } from "./watch";
export { watchProject } from "./watcher";
export { Watching } from "./watching";

/** What a project is kept under: its folder, short enough for a key. */
export function keyFor(root: string): string {
  const s = encodeURIComponent(root);
  if (s.length <= 150) return s;
  let h = 5381;
  for (let i = 0; i < root.length; i++) h = ((h * 33) ^ root.charCodeAt(i)) >>> 0;
  return `${s.slice(-130)}~${h.toString(36)}`;
}
