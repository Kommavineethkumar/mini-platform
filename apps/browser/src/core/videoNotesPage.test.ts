// The page side of Notes on a video, run against made-up players: which videos count, which one is meant, what is done to it, and
// that an answer from a hostile page is turned away.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOOP_KEEP_MS, readFrame, readSeen, readTracks, videoScript, type VideoDo, type Which } from "./videoNotesPage";

const KEY = "__k";
type Fake = Record<string, unknown>;
function video(x: Fake = {}, doc: Document = document): HTMLVideoElement {
  const v = doc.createElement("video"), s: Fake = { duration: 420, currentTime: 0, paused: true, ended: false, playbackRate: 1, readyState: 4, videoWidth: 640, videoHeight: 360, currentSrc: "https://a.example/1.webm", seeking: false, ...x };
  const { w = 640, h = 360, ...props } = s as Fake & { w?: number; h?: number };
  for (const k of Object.keys(props)) Object.defineProperty(v, k, { get: () => props[k], set: (n) => { props[k] = n; }, configurable: true });
  v.getBoundingClientRect = () => ({ left: 0, top: 0, width: w, height: h }) as DOMRect;
  v.pause = () => { props.paused = true; }; v.play = async () => { props.paused = false; };
  doc.body.append(v);
  return v;
}
// biome-ignore lint/security/noGlobalEval: the script is run as the page would run it
const run = (op: VideoDo = { do: "read" }, which: Which | null = null) => readSeen((0, eval)(videoScript(op, which, KEY)));
const first = { n: 0, len: 420 };
beforeEach(() => { document.title = "A lesson"; });
afterEach(() => { run({ do: "unloop" }); document.body.replaceChildren(); vi.useRealTimers(); });

describe("which videos count", () => {
  it("lists long ones in sight, and not a clip, a stream, a sound, or a hidden one", () => {
    video({ duration: 150 }); video({ duration: Infinity }); video({ videoWidth: 0 }); video({ w: 2, h: 2 });
    expect(run()).toMatchObject({ list: [], now: null, title: "A lesson" });
    video({ currentTime: 12.5 });
    expect(run()?.now).toMatchObject({ n: 4, at: 12.5, len: 420, on: false, src: "https://a.example/1.webm" });
  });
  it("leaves a live stream alone when the player says it is one", () => {
    video({ duration: 5000 }); document.body.insertAdjacentHTML("beforeend", '<div class="ytp-time-display ytp-live"></div>');
    expect(run()?.list).toEqual([]);
  });
  it("means the one that plays, else the one the person was on, else the one begun, else the largest", () => {
    const a = video(), b = video({ duration: 240, w: 300, h: 170 });
    expect(run()?.now?.n).toBe(0);
    b.currentTime = 5; expect(run()?.now?.n).toBe(1);
    expect(run({ do: "read" }, first)?.now?.n).toBe(0);
    void b.play(); expect(run({ do: "read" }, first)?.now?.n).toBe(1);
    expect(run({ do: "read" }, { ...first, stay: true })?.now?.n).toBe(0);
    void a;
  });
  it("sees a frame of the same site, and only names the address of another site's", () => {
    // Stand-ins: this DOM loads no frames.
    const inner = document.implementation.createHTMLDocument(), f = document.createElement("iframe");
    Object.defineProperty(f, "contentDocument", { value: inner }); video({}, inner); document.body.append(f);
    expect(run()?.list).toHaveLength(1);
    document.body.replaceChildren();
    const far = document.createElement("iframe"); far.src = "https://player.example/v/1"; far.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 360 }) as DOMRect;
    Object.defineProperty(far, "contentDocument", { value: null }); document.body.append(far);
    expect(run()).toMatchObject({ list: [], away: "https://player.example/v/1" });
  });
});

describe("one thing done", () => {
  it("moves, stops, starts, and sets the speed with the sound's pitch kept", () => {
    const v = video({ currentTime: 100 }) as HTMLVideoElement & { preservesPitch: boolean };
    run({ do: "seek", to: 60 }, first); expect(v.currentTime).toBe(60);
    run({ do: "skip", to: -10 }, first); expect(v.currentTime).toBe(50);
    run({ do: "seek", to: 9999 }, first); expect(v.currentTime).toBeLessThan(420);
    expect(run({ do: "play" }, first)?.now?.on).toBe(true);
    expect(run({ do: "pause" }, first)).toMatchObject({ did: true, now: { on: false } }); expect(run({ do: "pause" }, first)?.did).toBe(false);
    run({ do: "rate", to: 1.5 }, first); expect([v.playbackRate, v.preservesPitch]).toEqual([1.5, true]);
  });
  it("does nothing to another video that took its place", () => {
    const v = video({ currentTime: 3, duration: 200 });
    expect(run({ do: "seek", to: 60 }, first)?.did).toBe(false); expect(v.currentTime).toBe(3);
    v.remove(); expect(run({ do: "seek", to: 60 }, first)?.did).toBe(false);
  });
  it("repeats a part, lets the person leave it, and takes itself away", () => {
    vi.useFakeTimers();
    const v = video({ currentTime: 80 }), at = (t: number) => { v.currentTime = t; v.dispatchEvent(new Event("timeupdate")); return v.currentTime; };
    expect(run({ do: "loop", a: 50, b: 60 }, first)).toMatchObject({ did: true, loop: true }); expect(v.currentTime).toBe(50);
    expect([at(59.9), at(60.2), at(200), at(10)]).toEqual([59.9, 50, 200, 10]);
    expect(Object.keys(window)).not.toContain(KEY);
    vi.advanceTimersByTime(LOOP_KEEP_MS - 1000); expect(run()?.loop).toBe(true);
    vi.advanceTimersByTime(LOOP_KEEP_MS - 1000); expect(at(60.2)).toBe(50);
    vi.advanceTimersByTime(2000); expect(at(60.2)).toBe(60.2); expect(run()?.loop).toBe(false);
    run({ do: "loop", a: 50, b: 60 }, first); expect(run({ do: "unloop" })?.loop).toBe(false); expect(at(60.2)).toBe(60.2);
  });
  it("takes no picture of protected video, and says where the video is when the site won't let it be copied", () => {
    const v = video({ mediaKeys: {} });
    expect(readFrame(run({ do: "frame" }, first)?.did)).toEqual({ no: "protected" });
    v.remove(); video();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: () => {} } as never);
    const url = vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(() => { throw new Error("tainted"); });
    expect(readFrame(run({ do: "frame" }, first)?.did)).toMatchObject({ no: "site", place: { w: 640, h: 360 } });
    const src = `data:image/jpeg;base64,${"A".repeat(60)}`;
    url.mockReturnValue(src);
    expect(readFrame(run({ do: "frame" }, first)?.did)).toEqual({ src });
    vi.restoreAllMocks();
  });
  it("lists the captions a video has, and not its chapters", () => {
    const v = video(); v.innerHTML = '<track kind="captions" srclang="en" label="English" src="https://a.example/en.vtt"><track kind="chapters" src="https://a.example/ch.vtt">';
    expect(readTracks(run({ do: "tracks" }, first)?.did)).toEqual([{ lang: "en", name: "English", auto: false, src: "https://a.example/en.vtt" }]);
  });
});

describe("a page's answer", () => {
  it("is checked field by field", () => {
    expect(readSeen(null)).toBeNull(); expect(readSeen({ href: "x" })).toBeNull();
    const s = readSeen({ href: "https://a.example/", title: 4, list: [{ n: 0, at: 1, len: 1e12 }, { n: "1", at: 1, len: 400 }, { n: 2, at: 900, len: 400, rate: 99 }], pick: 2, away: {}, loop: "yes" });
    expect(s).toEqual({ href: "https://a.example/", title: "", list: [{ n: 2, src: "", at: 400, len: 400, on: false, rate: 1 }], now: { n: 2, src: "", at: 400, len: 400, on: false, rate: 1 }, away: "", loop: false, did: undefined });
    expect(readFrame({ src: 'data:image/svg+xml,<svg onload="x">' })).toEqual({ no: "wait" });
    expect(readTracks([{ src: "javascript:1" }, 4])).toEqual([]);
  });
  it("is null when the page broke what the script uses", () => {
    const was = document.querySelectorAll; document.querySelectorAll = () => { throw new Error("no"); };
    expect(run()).toBeNull(); document.querySelectorAll = was;
  });
});
