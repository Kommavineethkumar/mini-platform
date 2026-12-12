// X-ray (Labs), what a cut saved: the load to compare with is kept per tab in memory, keeps the cuts each load was first
// read under, and is forgotten for closed tabs, a tab on another page view, and everything when the switch goes off.
import { beforeEach, describe, expect, it } from "vitest";
import { loadShotOf } from "./core/xrayBefore";
import { loadsBefore, noteLoad, pruneLoadsBefore } from "./xrayBefore";
import type { NetworkEntry } from "./webview";

let seq = 0;
const e = (url: string, bytes: number, ts: number): NetworkEntry => ({ seq: ++seq, url, ts, type: "script", bytes });
const load = (since: number, blocked: string[], entries: NetworkEntry[]) => loadShotOf(entries, { page: "news.test", address: "https://news.test/a", since, blocked });

beforeEach(() => { loadsBefore.value = {}; });

describe("X-ray, loads kept to compare", () => {
  it("compares the load after a cut with the one before, and keeps doing so for later loads under the same cut", () => {
    expect(noteLoad("t1", "w1", load(50, [], [e("https://ads.test/a.js", 2048, 60)]))).toBeNull();
    expect(noteLoad("t1", "w1", load(50, ["ads.test"], [e("https://ads.test/a.js", 2048, 60)])), "cut while the load is open: nothing to compare yet").toBeNull();
    const s = noteLoad("t1", "w1", load(200, ["ads.test"], []));
    expect(s?.sites.map((x) => x.site)).toEqual(["ads.test"]);
    expect(noteLoad("t1", "w1", load(300, ["ads.test"], []))?.before.requests, "a later load under the same cut").toBe(1);
    expect(noteLoad("t2", "w2", load(300, ["ads.test"], [])), "another tab has its own").toBeNull();
  });

  it("does not count a cut made while the newer load is open as shaping it", () => {
    noteLoad("t1", "w1", load(50, [], [e("https://ads.test/a.js", 2048, 60), e("https://px.test/p.js", 1024, 60)]));
    noteLoad("t1", "w1", load(200, ["ads.test"], [e("https://px.test/p.js", 1024, 210)]));
    const s = noteLoad("t1", "w1", load(200, ["ads.test", "px.test"], [e("https://px.test/p.js", 1024, 210)]));
    expect(s?.sites.map((x) => x.site)).toEqual(["ads.test"]);
  });

  it("starts over in another page view of the same tab", () => {
    noteLoad("t1", "w1", load(50, [], [e("https://ads.test/a.js", 2048, 60)]));
    expect(noteLoad("t1", "w9", load(200, ["ads.test"], []))).toBeNull();
  });

  it("forgets closed tabs, a tab now on another page view, and everything when the switch goes off", () => {
    noteLoad("t1", "w1", load(50, [], []));
    noteLoad("t2", "w2", load(50, [], []));
    noteLoad("t3", "w3", load(50, [], []));
    const open = { t1: { wvId: "w1" }, t2: { wvId: "w2b" } };
    pruneLoadsBefore(true, open);
    expect(Object.keys(loadsBefore.value)).toEqual(["t1"]);
    const same = loadsBefore.value;
    pruneLoadsBefore(true, open);
    expect(loadsBefore.value).toBe(same);
    pruneLoadsBefore(false, open);
    expect(loadsBefore.value).toEqual({});
  });
});
