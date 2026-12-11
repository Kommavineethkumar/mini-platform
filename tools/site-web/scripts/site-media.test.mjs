import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const site = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const config = JSON.parse(site("firebase.json")).hosting.headers;
const header = (source, key) => config.find((h) => h.source === source)?.headers.find((x) => x.key === key)?.value;

test("the CSP lets the page load its own media and nothing else", () => {
  const csp = header("**", "Content-Security-Policy");
  assert.match(csp, /(^|; )media-src 'self'(;|$)/);
});

test("clips and their posters are cached, but not as immutable files", () => {
  assert.match(header("**/*.@(mp4|webm)", "Cache-Control"), /^public, max-age=\d+$/);
  assert.match(header("**/*.@(js|css|svg|png|jpg)", "Cache-Control"), /must-revalidate/);
});

/** Runs site.js against a minimal page with one clip and records what the loader does to it. */
function load({ reduced, observer = true }) {
  const clip = { controls: true, plays: 0, pauses: 0, play() { this.plays++; return Promise.resolve(); }, pause() { this.pauses++; } };
  const watching = new Set();
  let report;
  const listeners = [];
  const query = { matches: reduced, addEventListener: (_, fn) => listeners.push(fn) };
  const stub = { open: false, contains: () => false, classList: { toggle() {}, contains: () => false }, setAttribute() {}, addEventListener() {}, querySelector: () => null, querySelectorAll: (sel) => (sel === "video[data-clip]" ? [clip] : []), getElementById: () => stub };
  const window = {
    matchMedia: (q) => (q.includes("reduced-motion") ? query : { matches: false, addEventListener() {} }),
    addEventListener() {},
    ...(observer && {
      IntersectionObserver: class {
        constructor(fn, options) { report = fn; this.options = options; window.options = options; }
        observe(el) { watching.add(el); }
        unobserve(el) { watching.delete(el); }
      },
    }),
  };
  vm.runInNewContext(site("public/site.js"), { window, document: { ...stub, querySelector: () => stub }, matchMedia: window.matchMedia, location: { hash: "" }, IntersectionObserver: window.IntersectionObserver });
  return { clip, watching, window, see: (isIntersecting) => report([{ target: clip, isIntersecting }]), setReduced(v) { query.matches = v; for (const fn of listeners) fn(); } };
}

test("with motion allowed a clip plays when seen, pauses when not, and keeps its controls", () => {
  const page = load({ reduced: false });
  assert.equal(page.clip.controls, true);
  assert.equal(page.window.options.threshold, 0.25);
  page.see(true);
  page.see(false);
  assert.deepEqual([page.clip.plays, page.clip.pauses], [1, 1]);
  assert.equal(page.clip.controls, true);
});

test("with reduced motion a clip never starts by itself, keeps its controls and still pauses off screen", () => {
  const page = load({ reduced: true });
  assert.equal(page.clip.controls, true);
  page.see(true);
  assert.equal(page.clip.plays, 0);
  page.see(false);
  assert.equal(page.clip.pauses, 2);
});

test("changing the motion preference re-evaluates the clip without a reload", () => {
  const page = load({ reduced: false });
  assert.equal(page.watching.size, 1);
  page.setReduced(true);
  assert.deepEqual([page.watching.size, page.clip.controls, page.clip.pauses], [1, true, 1]);
  page.setReduced(false);
  assert.deepEqual([page.watching.size, page.clip.controls], [1, true]);
});

test("a browser that blocks play() leaves the clip's controls on", async () => {
  const page = load({ reduced: false });
  page.clip.play = () => Promise.reject(Object.assign(new Error("blocked"), { name: "NotAllowedError" }));
  page.see(true);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(page.clip.controls, true);
});

test("a play() cut short by scrolling away leaves the controls on", async () => {
  const page = load({ reduced: false });
  page.clip.play = () => Promise.reject(Object.assign(new Error("interrupted"), { name: "AbortError" }));
  page.see(true);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(page.clip.controls, true);
});

test("without IntersectionObserver the clip stays a poster with controls", () => {
  const page = load({ reduced: false, observer: false });
  assert.equal(page.clip.controls, true);
  assert.equal(page.clip.plays, 0);
});
