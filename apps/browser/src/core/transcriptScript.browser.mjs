// Run from apps/browser with node ../editor/test/run-browser.mjs src/core/transcriptScript.browser.mjs
// The caption scripts in a real Chromium, against pages that look like a YouTube watch page and like an ordinary page with a
// <video><track>. The YouTube address is answered by this test (no network), so what is proven is the page script and the parser
// together. Whether the real site still gives the same player data is something only a look at the real site can show.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const ID = "dQw4w9WgXcQ", OTHER = "aaaaaaaaaaa";
const json3 = JSON.stringify({ events: [{ tStartMs: 0, segs: [{ utf8: "Hello " }, { utf8: "world" }] }, { tStartMs: 31000, segs: [{ utf8: "Second block" }] }] });
const vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nPlain track line\n";

const watchPage = (response) => `<!doctype html><title>x</title><body><div id="movie_player"></div><script>
  window.__record = ${JSON.stringify(response)};
  document.getElementById("movie_player").getPlayerResponse = () => window.__record;
</script></body>`;
const player = (id, tracks) => ({ videoDetails: { videoId: id, title: "A talk", lengthSeconds: "95" }, captions: tracks ? { playerCaptionsTracklistRenderer: { captionTracks: tracks } } : undefined });

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  let calls = 0;
  await page.route("https://www.youtube.com/**", (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === "/api/timedtext") { calls++; return route.fulfill({ contentType: "application/json", body: json3 }); }
    if (u.pathname === "/slow") return route.fulfill({ status: 302, headers: { location: "https://elsewhere.example/captions" } });
    if (u.pathname === "/watch") {
      const v = u.searchParams.get("v");
      const tracks = [
        { baseUrl: `https://www.youtube.com/api/timedtext?v=${v}&lang=en&kind=asr`, languageCode: "en", kind: "asr", name: { simpleText: "English (auto-generated)" } },
        { baseUrl: `https://www.youtube.com/api/timedtext?v=${v}&lang=de`, languageCode: "de", name: { runs: [{ text: "Deutsch" }] } },
        { baseUrl: "https://evil.example/api/timedtext?lang=fr", languageCode: "fr", name: { simpleText: "French" } },
      ];
      const body = v === "nocaptions1" ? player(v, undefined) : player(v === OTHER ? ID : v, tracks);
      return route.fulfill({ contentType: "text/html", body: watchPage(body) });
    }
    return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Feed</title><p>feed</p>" });
  });
  await page.route("**/fixture", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" }));
  // The scripts are plain strings: build them in a page of the dev server, then run them in each fixture page like the host does.
  await page.goto(`${process.env.TEST_BASE_URL}/fixture`);
  const built = await page.evaluate(async () => {
    const s = await import("/src/core/scripts.ts");
        return { tracks: s.captionTracksScript, start: s.transcriptScript("__k1", "https://www.youtube.com/api/timedtext?v=x&lang=de&fmt=json3"), startFar: s.transcriptScript("__k2", "https://evil.example/x"), startRedirect: s.transcriptScript("__k3", "https://www.youtube.com/slow"), take1: s.takeTranscriptScript("__k1"), take3: s.takeTranscriptScript("__k3"), startPlain: s.transcriptScript("__k1", "https://site.example/en.vtt") };
  });
  const poll = async (script) => { for (let i = 0; i < 40; i++) { const r = await page.evaluate(script); if (r !== "pending") return r; await page.waitForTimeout(50); } throw new Error("still pending"); };

  // 1. A watch page whose player data is for the video in the address.
  await page.goto(`https://www.youtube.com/watch?v=${ID}`);
  const ok = await page.evaluate(built.tracks);
  assert.equal(ok.state, "ok");
  assert.equal(ok.videoId, ID);
  assert.equal(ok.title, "A talk");
  assert.equal(ok.durationSeconds, 95);
  assert.equal(ok.spoken, "en");
  assert.deepEqual(ok.tracks.map((t) => [t.lang, t.auto, t.name]), [["en", true, "English (auto-generated)"], ["de", false, "Deutsch"]]);
  assert.ok(ok.tracks.every((t) => t.src.startsWith("https://www.youtube.com/api/timedtext?") && t.src.includes("fmt=json3")), "addresses stay on the page's own site, asking for json3");

  // 2. The same page after the address moved to another video: the old record must not be read.
  await page.evaluate(() => history.pushState({}, "", "/watch?v=bbbbbbbbbbb"));
  assert.deepEqual(await page.evaluate(built.tracks).then((r) => [r.state, r.videoId]), ["loading", "bbbbbbbbbbb"]);
  await page.evaluate(() => { window.__record = { ...window.__record, videoDetails: { ...window.__record.videoDetails, videoId: "bbbbbbbbbbb" } }; });
  assert.equal((await page.evaluate(built.tracks)).state, "ok");

  // 3. Fetch it, and read it back by polling.
  assert.equal(await page.evaluate(built.start), true);
  const got = await poll(built.take1);
  assert.equal(got.ok, true);
  assert.equal(got.body, json3);
  assert.equal(await page.evaluate(built.take1), null, "taken once");
  assert.equal(calls, 1);

  // 4. Another site's address is refused before any request; a redirect away discards the body.
  assert.equal(await page.evaluate(built.startFar), false);
  assert.equal(await page.evaluate(built.startRedirect), true);
  assert.deepEqual(await poll(built.take3), { ok: false });

  // 5. A video with no captions, and a page with no video.
  await page.goto("https://www.youtube.com/watch?v=nocaptions1");
  assert.equal((await page.evaluate(built.tracks)).state, "none");
  await page.goto("https://www.youtube.com/feed/subscriptions");
  assert.equal((await page.evaluate(built.tracks)).state, "not_video");

  // 6. An ordinary page with a <video> and <track>s: the same-origin one is used, the other site's is left out.
  await page.route("https://site.example/**", (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === "/v") return route.fulfill({ contentType: "text/html", body: `<!doctype html><title>Lecture</title><video><track kind="captions" srclang="en" label="English" src="/en.vtt" default><track kind="subtitles" srclang="fr" src="https://cdn.example/fr.vtt"><track kind="metadata" srclang="xx" src="/meta.vtt"></video>` });
    if (u.pathname === "/bare") return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>t</title><video></video>" });
    if (u.pathname === "/none") return route.fulfill({ contentType: "text/html", body: "<!doctype html><p>no video</p>" });
    if (u.pathname === "/en.vtt") return route.fulfill({ contentType: "text/vtt", body: vtt });
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto("https://site.example/v");
  const plain = await page.evaluate(built.tracks);
  assert.equal(plain.state, "ok");
  assert.equal(plain.title, "Lecture");
  assert.equal(plain.videoId, null);
  assert.equal(plain.spoken, "en");
  assert.deepEqual(plain.tracks, [{ lang: "en", name: "English", auto: false, src: "https://site.example/en.vtt" }]);
  assert.equal(await page.evaluate(built.startPlain), true);
  assert.equal((await poll(built.take1)).body, vtt);
  await page.goto("https://site.example/bare");
  assert.equal((await page.evaluate(built.tracks)).state, "none");
  await page.goto("https://site.example/none");
  assert.equal((await page.evaluate(built.tracks)).state, "not_video");
  console.log("transcriptScript.browser: ok");
} finally {
  await browser.close();
}
