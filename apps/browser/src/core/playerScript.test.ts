// @vitest-environment happy-dom
// The page script of Controls for what's playing: which player it means, what it says of it, and that it does one thing and no more.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PLAYER_WORDS, playerScript, type PlayerDo } from "./playerScript";
import { readPlayer } from "./player";

interface Media { paused?: boolean; ended?: boolean; muted?: boolean; volume?: number; readyState?: number; currentTime?: number; duration?: number; playbackRate?: number; videoWidth?: number; ends?: number | null; w?: number; h?: number; [k: string]: unknown }
function media(tag: "video" | "audio", o: Media = {}): HTMLMediaElement {
  const e = document.createElement(tag) as HTMLMediaElement;
  const v: Media = { paused: false, ended: false, muted: false, volume: 1, readyState: 4, currentTime: 0, duration: 100, playbackRate: 1, videoWidth: tag === "video" ? 640 : undefined, ...o };
  for (const [k, value] of Object.entries(v)) Object.defineProperty(e, k, { value, writable: true, configurable: true });
  const ends = o.ends === undefined ? v.duration : o.ends;
  Object.defineProperty(e, "seekable", { value: ends === null ? { length: 0 } : { length: 1, end: () => ends }, configurable: true });
  e.getBoundingClientRect = () => ({ width: o.w ?? 0, height: o.h ?? 0 }) as DOMRect;
  document.body.appendChild(e);
  return e;
}
const run = (op: PlayerDo = { do: "read" }) => readPlayer(JSON.parse(JSON.stringify(new Function(`return ${playerScript(op)}`)())));
const says = (metadata: unknown) => Object.defineProperty(navigator, "mediaSession", { value: { metadata }, configurable: true });

beforeEach(() => { document.body.textContent = ""; says(null); });

describe("which player", () => {
  it("takes the one that plays with sound over a silent one that fills the page", () => {
    media("video", { muted: true, w: 1000, h: 800, duration: 9 });
    media("audio", { duration: 1800, currentTime: 60 });
    expect(run()).toMatchObject({ on: true, sound: true, video: false, length: 1800, at: 60, seek: true });
  });
  it("still means the paused one that was being heard while a silent one runs behind it", () => {
    media("video", { muted: true, w: 1000, h: 800, duration: 9 });
    media("video", { paused: true, currentTime: 250, duration: 1920, w: 400, h: 200 });
    expect(run()).toMatchObject({ on: false, reach: true, at: 250, length: 1920 });
  });
  it("says the page has none it can name", () => {
    media("video", { paused: true, currentTime: 0 });
    expect(run()).toMatchObject({ on: false, reach: false });
    document.body.textContent = "";
    expect(run()).toMatchObject({ on: false, reach: false });
  });
  it("looks at 50 at most", () => {
    for (let i = 0; i < 50; i++) media("audio", { paused: true });
    media("audio");
    expect(run()?.on).toBe(false);
  });
});

describe("what it says", () => {
  it("gives the page's own title and artist, cut", () => {
    media("audio");
    says({ title: "x".repeat(900), artist: "Tide tables" });
    expect(run()?.title).toHaveLength(PLAYER_WORDS);
    expect(run()?.by).toBe("Tide tables");
  });
  it("a stream with no end has no position and no slider, and can still be paused", () => {
    media("video", { duration: Number.POSITIVE_INFINITY, currentTime: 40, ends: null });
    const r = run();
    expect(r).toMatchObject({ on: true, reach: true, seek: false });
    expect(r).not.toHaveProperty("length");
    expect(r).not.toHaveProperty("at");
  });
  it("survives a page whose objects throw", () => {
    media("audio");
    Object.defineProperty(navigator, "mediaSession", { get() { throw new Error("no"); }, configurable: true });
    expect(run()?.on).toBe(true);
    const e = media("audio");
    Object.defineProperty(e, "paused", { get() { throw new Error("no"); } });
    expect(run()).toBeNull();
  });
  it("names Picture in picture only where the engine and the video allow it", () => {
    const v = media("video");
    expect(run()?.pip).toBeUndefined();
    Object.defineProperty(document, "pictureInPictureEnabled", { value: true, configurable: true });
    Object.assign(v, { requestPictureInPicture: vi.fn(async () => {}) });
    expect(run()?.pip).toBe("can");
    Object.assign(v, { disablePictureInPicture: true });
    expect(run()?.pip).toBeUndefined();
    Object.defineProperty(document, "pictureInPictureEnabled", { value: false, configurable: true });
  });
});

describe("what it does", () => {
  it("moves within the ends, and says where it was", () => {
    const a = media("audio", { currentTime: 60, duration: 600 });
    expect(run({ do: "skip", to: 30 })).toMatchObject({ from: 60, at: 90 });
    run({ do: "skip", to: -500 });
    expect(a.currentTime).toBe(0);
    run({ do: "seek", to: 9999 });
    expect(a.currentTime).toBe(600);
  });
  it("does not move a live stream", () => {
    const a = media("audio", { duration: Number.POSITIVE_INFINITY, currentTime: 5, ends: null });
    run({ do: "seek", to: 60 });
    expect(a.currentTime).toBe(5);
  });
  it("changes speed, and never to something wild or not a number", () => {
    const a = media("audio");
    run({ do: "rate", to: 1.5 });
    expect(a.playbackRate).toBe(1.5);
    run({ do: "rate", to: 90 });
    run({ do: "rate", to: Number.NaN });
    run({ do: "rate", to: "2);alert(1" as never });
    expect(a.playbackRate).toBe(1.5);
  });
  it("uses Safari's own way into picture in picture, and back", () => {
    const set = vi.fn(function (this: { webkitPresentationMode: string }, m: string) { this.webkitPresentationMode = m; });
    media("video", { webkitSupportsPresentationMode: () => true, webkitSetPresentationMode: set, webkitPresentationMode: "inline" });
    expect(run({ do: "pip" })?.pip).toBe("on");
    expect(run({ do: "unpip" })?.pip).toBe("can");
    expect(set.mock.calls.map((c) => c[0])).toEqual(["picture-in-picture", "inline"]);
  });
  it("reading changes nothing", () => {
    const a = media("audio", { currentTime: 7 });
    const before = document.body.innerHTML;
    run();
    expect([a.currentTime, a.playbackRate, document.body.innerHTML]).toEqual([7, 1, before]);
  });
});
