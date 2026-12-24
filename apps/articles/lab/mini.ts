// What `@mini/sdk` is in the preview: the stand-in host, with the scene the address names (#scene=first|offline|quiet|marks|short|shortnone|shortwait).
import { sample } from "./data";
import { makeFake } from "./fake";
import { withHighlights } from "./marked";
import { withPlays } from "./plays";
import { withStories } from "./short";

export const query = new URLSearchParams(location.hash.slice(1));
/** The host hands pictures over as bitmaps, so the drawn ones are turned into them here. */
const bitmap = (src: string) => new Promise<string>((done) => {
  const img = new Image();
  img.onload = () => { const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext("2d")?.drawImage(img, 0, 0); done(c.toDataURL("image/png")); };
  img.onerror = () => done(src);
  img.src = src;
});
const params = query.get("params");
function start(scene: string) {
  const data = sample();
  if (scene === "first") Object.assign(data, { sites: [], posts: [], saved: [] });
  if (scene === "quiet") data.posts = data.posts.map((p) => ({ ...p, readAt: p.readAt ?? 1 }));
  if (scene === "marks") withHighlights(data);
  if (scene.startsWith("plays")) withPlays(data);
  // #scene=words: some words are chosen already.
  if (scene === "words") data.words = ([["watched", "ferry"], ["watched", "குடை"], ["left", "Transport", "harbourledger"], ["left", "council"], ["left", "umbrella"], ["only", "chair", "smallrepairs"], ["only", "ferry", "smallrepairs"]] as const).map(([kind, text, siteId], i) => ({ id: `word${i}`, kind, text, ...(siteId ? { siteId } : {}), addedAt: Date.now() - i * 1000 }));
  const short = scene.startsWith("short") || scene === "playsshort";
  if (short) withStories(data);
  const made = makeFake(data, { wait: 40, picture: bitmap, settings: { labsShort: short }, ...(params ? { params: JSON.parse(params) } : {}) });
  if (scene === "offline" || scene === "playsoffline") for (const a of ["articles.refresh.v1", "articles.picture.fetch.v1", "articles.page.fetch.v1"]) made.fail.set(a, Object.assign(new Error("There is no connection."), { code: "network_error" }));
  // #scene=shortnone: no model is set up. #scene=shortwait: the lines take their time.
  if (scene === "shortnone" || scene === "shortwait") {
    const call = made.mini.call;
    made.mini.call = async (action, input) => {
      if (action !== "articles.line.write.v1") return call(action, input);
      if (scene === "shortwait") { if (made.calls.filter(([a]) => a === action).length >= 4) return new Promise(() => {}); return call(action, input); }
      return { line: input, stop: "none" };
    };
  }
  return made;
}
export let fake = start(query.get("scene") ?? "");
export let mini = fake.mini;
/** Starts over with another scene. Whoever calls it draws the app again. */
export function play(scene: string) { fake = start(scene); mini = fake.mini; }

export { MAKE_APP_LABEL, makeAppRequest } from "../../../sdk/js/src/makeApp";
export { sourceUrl } from "../../../sdk/js/src/source";
export const isMiniError = (e: unknown): e is Error & { code: string } => e instanceof Error && "code" in e;
export class MiniApiError extends Error { constructor(readonly code: string, message: string) { super(message); } }
