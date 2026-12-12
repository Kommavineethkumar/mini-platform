// Served only by tools/native-evidence.mjs, after the existing address-focus fixture.
// Send outcomes and dimensions. Never send keystrokes, composition contents, audio or screenshots.
(() => {
  const route = document.currentScript.dataset.report;
  document.querySelector("main").insertAdjacentHTML("beforeend", `
    <label>Compose one character with your OS input method <input id="ime" autocomplete="off"></label>
    <p>Drag the pane divider so the width changes. Check all four page edges.</p>
    <p><button id="cover">I opened and dismissed the palette over this page</button></p>
    <p><button id="tone">Play a short quiet test tone</button></p>
    <p id="next" aria-live="polite"></p>
    <button id="moved">I am in the new Browser window</button>
  `);
  const element = id => document.getElementById(id);
  let queue = Promise.resolve();
  const send = (kind, value) => {
    queue = queue.then(async () => {
      const response = await fetch(route, { method: "POST", body: JSON.stringify({ kind, value }) });
      if (!response.ok) throw new Error("Could not record the observation");
      const { remaining } = await response.json();
      element("next").textContent = remaining.length ? `Still needed — ${remaining.join(", ")}` :
        "Ready. Use Move to new window, then click the new window button there.";
    }).catch(() => { element("next").textContent = "Observation failed. Restart this check."; });
  };
  new MutationObserver(() => {
    send("focus", element("report").textContent === "Page received one click, then k." && element("target").value === "k");
  }).observe(element("report"), { childList: true, subtree: true, characterData: true });
  const ime = element("ime");
  let composing = false, committed;
  const check = () => send("composition", !!committed && !composing && ime.value === committed);
  ime.addEventListener("compositionstart", e => {
    if (!e.isTrusted) return;
    composing = true;
    committed = undefined;
    check();
  });
  ime.addEventListener("compositionend", e => {
    if (!e.isTrusted || !composing) return;
    composing = false;
    committed = e.data;
    requestAnimationFrame(check);
  });
  ime.addEventListener("input", e => { if (e.isTrusted && !e.isComposing) check(); });
  const bounds = () => [innerWidth, innerHeight];
  send("initial", bounds());
  let timer;
  addEventListener("resize", e => {
    if (!e.isTrusted) return;
    clearTimeout(timer);
    timer = setTimeout(() => send("resize", bounds()), 250);
  });
  element("cover").onclick = e => { if (e.isTrusted) send("overlay", true); };
  element("tone").onclick = async e => {
    if (!e.isTrusted) return;
    send("audio", false);
    const context = new AudioContext();
    try {
      await context.resume();
      const oscillator = context.createOscillator(), volume = context.createGain();
      volume.gain.value = 0.025;
      oscillator.connect(volume).connect(context.destination);
      const start = context.currentTime;
      oscillator.onended = () => {
        send("audio", context.state === "running" && context.currentTime - start >= 0.4);
        void context.close();
      };
      oscillator.start();
      oscillator.stop(start + 0.5);
    } catch {
      void context.close();
      element("next").textContent = "Audio unavailable. Record an inconclusive result.";
    }
  };
  element("moved").onclick = async e => {
    if (!e.isTrusted) return;
    await queue;
    const response = await fetch(route, { method: "POST", body: JSON.stringify({ kind: "popout", value: true }) });
    element("next").textContent = response.ok ? "Move recorded. Close this window and check Mini's main window." :
      "Move was not recorded. Finish all steps in the original window first.";
  };
})();
