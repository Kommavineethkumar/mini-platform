// What `@mini/sdk` is in the preview: the stand-in host, with the scene the address names (#scene=first|offline|quiet).
import { sample } from "./data";
import { makeFake } from "./fake";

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
  const made = makeFake(data, { wait: 40, picture: bitmap, ...(params ? { params: JSON.parse(params) } : {}) });
  if (scene === "offline") for (const a of ["articles.refresh.v1", "articles.picture.fetch.v1", "articles.page.fetch.v1"]) made.fail.set(a, Object.assign(new Error("There is no connection."), { code: "network_error" }));
  return made;
}
export let fake = start(query.get("scene") ?? "");
export let mini = fake.mini;
/** Starts over with another scene. Whoever calls it draws the app again. */
export function play(scene: string) { fake = start(scene); mini = fake.mini; }

export const isMiniError = (e: unknown): e is Error & { code: string } => e instanceof Error && "code" in e;
export class MiniApiError extends Error { constructor(readonly code: string, message: string) { super(message); } }
