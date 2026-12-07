// Speech on this computer, for real, through the real binary: install the engine and both models as the Voice app, speak a
// sentence, transcribe the result, remove everything.
//
//   node tools/e2e/voice-speech-live.e2e.mjs --binary target/release/mini   (or MINI_E2E_BINARY=...)
//
// Not in gate-list.txt: it downloads about 350 MB from the engine project's release page and only runs on macOS, where the
// catalog has an engine. Run it by hand after changing crates/mini-caps/src/speech.rs or the catalog in it.
import assert from "node:assert/strict";
import { check, done, setup } from "./lib.mjs";

const APP = "dev.mini.voice";
const SENTENCE = "The quick brown fox jumps over the lazy dog.";

if (process.platform !== "darwin") {
  console.log("skipped: the speech catalog has an engine for macOS only");
  process.exit(0);
}

const t = await setup();
try {
  // Opening the app installs it and its grants in the real host.
  await t.open(APP, { shell: "Voice", w: 1000, h: 700 });
  const shellToken = async () => (await (await fetch(`${t.host.url}/api/v1/dev/shell-token`)).json()).token;
  const appToken = async () => (await (await fetch(`${t.host.url}/api/v1/apps/${APP}/token`, { method: "POST", headers: { Authorization: `Bearer ${await shellToken()}` } })).json()).token;
  const token = await appToken();
  const cap = async (path, args = {}) => {
    const r = await fetch(`${t.host.url}/api/v1/cap/${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(args) });
    const body = await r.json();
    if (!r.ok) throw Object.assign(new Error(`${path}: ${r.status} ${JSON.stringify(body).slice(0, 300)}`), { status: r.status, body });
    return body;
  };
  const item = (c, role) => c.items.find((i) => i.role === role);
  const onDevice = async () => (await cap("model/models")).providers.find((p) => p.id === "on-device");

  let stt;
  let tts;
  await check("the catalog offers one speech-to-text and one text-to-speech model, neither installed", async () => {
    const c = await cap("speech/catalog");
    assert.equal(c.supported, true);
    stt = item(c, "transcribe");
    tts = item(c, "speak");
    assert.ok(stt && tts, JSON.stringify(c));
    assert.equal(await onDevice(), undefined, "no on-device provider before anything is installed");
  });

  await check("asking for on-device speech with nothing installed says to install it", async () => {
    await assert.rejects(cap("model/speak", { text: SENTENCE, provider: "on-device" }), (e) => e.status === 404);
  });

  await check("both models install, with progress, and show up as the on-device provider", async () => {
    for (const p of [stt, tts]) {
      if (p.state !== "installed") await cap("speech/install", { id: p.id });
      const end = Date.now() + 15 * 60 * 1000;
      let sawProgress = p.state === "installed";
      for (;;) {
        const now = (await cap("speech/catalog")).items.find((i) => i.id === p.id);
        if (now.state === "installed") break;
        if (now.state === "failed") throw new Error(`${p.id}: ${now.error}`);
        if (now.state === "installing" && now.total > 0) sawProgress = true;
        if (Date.now() > end) throw new Error(`${p.id} was still ${now.state} after 15 minutes`);
        await new Promise((r) => setTimeout(r, 500));
      }
      assert.ok(sawProgress, `${p.id} never reported progress`);
    }
    const p = await onDevice();
    assert.equal(p?.kind, "local_speech");
    assert.equal(p.speech.transcribe, stt.id);
    assert.equal(p.speech.speak, tts.id);
  });

  let spoken;
  await check("a sentence is spoken on this computer, as WAV", async () => {
    spoken = await cap("model/speak", { text: SENTENCE, provider: "on-device" });
    assert.equal(spoken.mime, "audio/wav");
    assert.ok(Buffer.from(spoken.audio, "base64").subarray(0, 4).toString() === "RIFF");
  });

  await check("the spoken sentence is transcribed back on this computer", async () => {
    const r = await cap("model/transcribe", { audio: spoken.audio, mime: "audio/wav", provider: "on-device" });
    assert.match(r.text.toLowerCase(), /quick brown fox/, r.text);
  });

  await check("with no provider named and none set up, speech still works because a model is installed", async () => {
    const r = await cap("model/transcribe", { audio: spoken.audio, mime: "audio/wav" });
    assert.match(r.text.toLowerCase(), /lazy dog/, r.text);
  });

  await check("anything but WAV is refused, saying what is needed", async () => {
    await assert.rejects(cap("model/transcribe", { audio: Buffer.from("not a recording at all, but long enough").toString("base64"), mime: "audio/webm", provider: "on-device" }),
      (e) => e.status === 400 && JSON.stringify(e.body).includes("audio/wav"));
  });

  await check("removing both leaves nothing installed and no on-device provider", async () => {
    await cap("speech/remove", { id: stt.id });
    const c = await cap("speech/remove", { id: tts.id });
    assert.ok(c.items.every((i) => i.state === "available"), JSON.stringify(c.items.map((i) => i.state)));
    assert.equal(await onDevice(), undefined);
  });
} finally {
  await t.close();
}
done(t.errors);
