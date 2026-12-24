// What `@mini/sdk` is in the preview: the stand-in host, with the scene the address names (#scene=first|offline|quiet|short|shortnone|shortwait).
import { sample } from "./data";
import { makeFake } from "./fake";
import { withStories } from "./short";

export const query = new URLSearchParams(location.hash.slice(1));
const scene = query.get("scene") ?? "";
const data = sample();
if (scene === "first") Object.assign(data, { sites: [], posts: [], saved: [] });
if (scene === "quiet") data.posts = data.posts.map((p) => ({ ...p, readAt: p.readAt ?? 1 }));

const short = scene.startsWith("short");
if (short) withStories(data);

/** The host hands pictures over as bitmaps, so the drawn ones are turned into them here. */
const bitmap = (src: string) => new Promise<string>((done) => {
  const img = new Image();
  img.onload = () => { const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext("2d")?.drawImage(img, 0, 0); done(c.toDataURL("image/png")); };
  img.onerror = () => done(src);
  img.src = src;
});
const params = query.get("params");
export const fake = makeFake(data, { wait: 40, picture: bitmap, settings: { labsShort: short }, ...(params ? { params: JSON.parse(params) } : {}) });
if (scene === "offline") for (const a of ["articles.refresh.v1", "articles.picture.fetch.v1", "articles.page.fetch.v1"]) fake.fail.set(a, Object.assign(new Error("There is no connection."), { code: "network_error" }));
// #scene=shortnone: no model is set up. #scene=shortwait: the lines take their time.
if (scene === "shortnone" || scene === "shortwait") {
  const call = fake.mini.call;
  fake.mini.call = async (action, input) => {
    if (action !== "articles.line.write.v1") return call(action, input);
    if (scene === "shortwait") { if (fake.calls.filter(([a]) => a === action).length >= 4) return new Promise(() => {}); return call(action, input); }
    return { line: input, stop: "none" };
  };
}

export const mini = fake.mini;
export const isMiniError = (e: unknown): e is Error & { code: string } => e instanceof Error && "code" in e;
export class MiniApiError extends Error { constructor(readonly code: string, message: string) { super(message); } }
