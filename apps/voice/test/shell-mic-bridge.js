// REFERENCE implementation of the shell side of the microphone bridge (docs/CHANGE_REQUESTS.md V2). Plain script, no imports.
// The shell page is not sandboxed, so it can use getUserMedia; app frames cannot (opaque origin). The Voice e2e injects this file
// into the shell page to stand in for the missing shell feature; a real implementation belongs in ui/shell/src/frame/ and must
// also (a) only serve frames of apps that were granted a microphone capability, (b) show a "microphone in use" indicator while a
// recording runs, and (c) stop it when the frame goes away.
(() => {
  if (window.__miniMicBridge) return;
  window.__miniMicBridge = true;
  let cur = null; // one recording at a time: {id, source, stream, rec, chunks, ctx, timer, auto, peak, startedAt}

  const say = (source, msg) => { try { source.postMessage({ mini: 1, ...msg }, "*"); } catch { /* frame is gone */ } };
  const rms = (buf) => { let s = 0; for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; s += v * v; } return Math.sqrt(s / buf.length); };
  const release = (c) => { clearInterval(c.timer); clearTimeout(c.auto); try { c.ctx.close(); } catch {} c.stream.getTracks().forEach((t) => t.stop()); if (cur === c) cur = null; };
  const toBase64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onerror = () => no(r.error); r.onload = () => ok(String(r.result).split(",", 2)[1] || ""); r.readAsDataURL(blob); });

  async function open(deviceId) {
    const base = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    if (deviceId) { try { return await navigator.mediaDevices.getUserMedia({ audio: { ...base, deviceId: { exact: deviceId } } }); } catch (e) { if (e.name !== "OverconstrainedError" && e.name !== "NotFoundError") throw e; } }
    return navigator.mediaDevices.getUserMedia({ audio: base });
  }

  async function finish(c, reason) {
    if (!c || c.done) return;
    c.done = true;
    const clip = new Promise((ok) => { if (c.rec.state === "inactive") return ok(); c.rec.onstop = ok; try { c.rec.stop(); } catch { ok(); } });
    await clip;
    const blob = new Blob(c.chunks, { type: (c.rec.mimeType || "audio/webm").split(";")[0] });
    const audio = await toBase64(blob).catch(() => "");
    release(c);
    say(c.source, { type: "mic.clip", re: c.id, mime: c.rec.mimeType || "audio/webm", audio, durationMs: Date.now() - c.startedAt, peak: c.peak, reason });
  }

  addEventListener("message", async (e) => {
    const m = e.data;
    if (!m || m.mini !== 1 || typeof m.type !== "string" || !m.type.startsWith("mic.") || typeof m.id !== "string") return;
    const source = e.source;
    if (!source) return;
    if (m.type === "mic.start") {
      say(source, { type: "mic.pending", re: m.id });
      if (cur) return say(source, { type: "mic.error", re: m.id, name: "NotReadableError", message: "The microphone is already in use." });
      try {
        const stream = await open(typeof m.deviceId === "string" ? m.deviceId : "");
        const ctx = new AudioContext(); await ctx.resume().catch(() => {});
        const an = ctx.createAnalyser(); an.fftSize = 1024; ctx.createMediaStreamSource(stream).connect(an);
        const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"].find((t) => MediaRecorder.isTypeSupported(t));
        const rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 32000 });
        const c = { id: m.id, source, stream, rec, chunks: [], ctx, peak: 0, startedAt: Date.now(), done: false };
        rec.ondataavailable = (ev) => { if (ev.data.size) c.chunks.push(ev.data); };
        const buf = new Uint8Array(an.fftSize);
        c.timer = setInterval(() => { an.getByteTimeDomainData(buf); const v = rms(buf); if (v > c.peak) c.peak = v; say(source, { type: "mic.level", value: v }); }, 40);
        c.auto = setTimeout(() => finish(c, "max"), Math.min(Number(m.maxMs) || 120000, 120000));
        cur = c;
        rec.start(250);
        say(source, { type: "mic.started", re: m.id, mime: rec.mimeType || mime || "audio/webm" });
      } catch (err) { say(source, { type: "mic.error", re: m.id, name: err.name || "Error", message: err.message || String(err) }); }
    } else if (m.type === "mic.stop") {
      if (cur && cur.id === m.id && cur.source === source) await finish(cur, "stop");
    } else if (m.type === "mic.cancel") {
      if (cur && cur.id === m.id && cur.source === source) { cur.done = true; try { cur.rec.stop(); } catch {} release(cur); }
    } else if (m.type === "mic.devices") {
      say(source, { type: "mic.pending", re: m.id });
      try {
        const all = await navigator.mediaDevices.enumerateDevices();
        say(source, { type: "mic.devices", re: m.id, devices: all.filter((d) => d.kind === "audioinput" && d.deviceId !== "default" && d.deviceId !== "communications").map((d) => ({ id: d.deviceId, label: d.label })) });
      } catch (err) { say(source, { type: "mic.error", re: m.id, name: err.name || "Error", message: err.message || String(err) }); }
    }
  });
})();
