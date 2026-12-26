// Run from apps/browser with node ../editor/test/run-browser.mjs src/core/mediaScript.browser.mjs
// The media script in a real Chromium: a silent PCM sound plays in an <audio> and a <video>-less page, the script pauses it, the
// state says it is paused, and play starts it again. Whether a given site (YouTube, a streaming page) obeys is not covered here.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ["--autoplay-policy=no-user-gesture-required"] });
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.route("**/fixture", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" }));
  await page.goto(`${process.env.TEST_BASE_URL}/fixture`);
  // The scripts are plain strings: build them in the page's module graph, then run them in the page like the host does.
  const scripts = await page.evaluate(async () => {
    const m = await import("/src/core/scripts.ts");
    return { state: m.mediaScript("state"), pause: m.mediaScript("pause"), play: m.mediaScript("play"), audible: m.audibleScript };
  });
  await page.evaluate(async () => {
    // Two seconds of 8 kHz mono PCM silence as a WAV blob, looped.
    const samples = 16000, buf = new ArrayBuffer(44 + samples), v = new DataView(buf);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, "RIFF"); v.setUint32(4, 36 + samples, true); str(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); str(36, "data"); v.setUint32(40, samples, true);
    new Uint8Array(buf, 44).fill(128);
    const audio = document.createElement("audio");
    audio.id = "a";
    audio.loop = true;
    audio.src = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
    document.body.appendChild(audio);
    await audio.play();
  });
  const settle = () => page.waitForTimeout(300);
  const paused = () => page.evaluate(() => document.getElementById("a").paused);
  await settle();
  const result = { before: { audible: await page.evaluate(scripts.audible), state: await page.evaluate(scripts.state) } };
  result.pause = await page.evaluate(scripts.pause);
  result.afterPause = { paused: await paused(), audible: await page.evaluate(scripts.audible), state: await page.evaluate(scripts.state) };
  result.noop = await page.evaluate(scripts.pause);
  result.play = await page.evaluate(scripts.play);
  await settle();
  result.afterPlay = { paused: await paused(), state: await page.evaluate(scripts.state) };
  assert.equal(result.before.audible, true);
  assert.deepEqual(result.before.state, { found: 1, changed: 0, playing: true });
  assert.deepEqual(result.pause, { found: 1, changed: 1, playing: false });
  assert.deepEqual(result.afterPause, { paused: true, audible: false, state: { found: 1, changed: 0, playing: false } });
  assert.deepEqual(result.noop, { found: 0, changed: 0, playing: false });
  assert.deepEqual(result.play, { found: 1, changed: 1, playing: false });
  assert.deepEqual(result.afterPlay, { paused: false, state: { found: 1, changed: 0, playing: true } });
  console.log("mediaScript.browser: ok");
} finally {
  await browser.close();
}
