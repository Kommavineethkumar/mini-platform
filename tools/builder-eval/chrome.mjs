// Builder's try-out of an app (core/app/smoke.ts), in a real Chrome page. Shared by run.mjs and use.mjs.
// runSmoke (smoke.ts) runs in Node; each pass builds the same hidden sandboxed iframe as smokePassInFrame
// (usePreview.ts:134-173) in a blank Chrome page and hands the frame's report through readSmokePass.
// Mini's webview serves Builder from a secure origin, so generated apps see crypto.randomUUID and the other
// secure-context APIs. A page set from a string is about:blank, which is not secure and made such apps fail here only.
// Nothing leaves the machine: the one URL is answered from memory.
const EVAL_ORIGIN = "https://builder-eval.invalid/";
export async function securePage(page, html) {
  await page.route(EVAL_ORIGIN, (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: html }));
  await page.goto(EVAL_ORIGIN, { waitUntil: "load" });
}


/** One frame of the try-out: `(html, seed, signal, mode) => SmokePass`. */
export function passRunner(browser, smokeMod) {
  return async function smokePass(html, seed, signal, mode) {
    if (signal.aborted) throw signal.reason;
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    try {
      const channel = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
      return await new Promise((resolvePass, reject) => {
        const onAbort = () => reject(signal.reason);
        signal.addEventListener("abort", onAbort, { once: true });
        page.exposeFunction("__evalSmokeReport", (data) => {
          const pass = smokeMod.readSmokePass(data);
          if (pass) { signal.removeEventListener("abort", onAbort); resolvePass(pass); }
        }).then(() => securePage(page, "<!doctype html><html><body></body></html>")).then(() => page.evaluate(({ doc, channel, style, sandbox, max }) => {
          const frame = document.createElement("iframe");
          frame.title = "Smoke run";
          frame.tabIndex = -1;
          frame.setAttribute("aria-hidden", "true");
          frame.setAttribute("sandbox", sandbox);
          frame.style.cssText = style;
          window.addEventListener("message", (event) => {
            if (!event.source || event.source !== frame.contentWindow || event.origin !== "null") return;
            const env = event.data;
            if (!env || typeof env !== "object" || env.miniPreview !== 1 || env.channel !== channel) return;
            if (typeof env.payload !== "string" || env.payload.length > max) return;
            let data;
            try { data = JSON.parse(env.payload); } catch { return; }
            window.__evalSmokeReport(data);
          });
          frame.srcdoc = doc;
          document.body.append(frame);
        }, { doc: smokeMod.smokeDoc(html, seed, channel, undefined, undefined, mode), channel, style: mode?.kind === "narrow" ? smokeMod.SMOKE_NARROW_STYLE : smokeMod.SMOKE_FRAME_STYLE, sandbox: smokeMod.SMOKE_SANDBOX, max: smokeMod.MAX_REPORT_CHARS }))
          .catch(reject);
      });
    } finally {
      await ctx.close().catch(() => {});
    }
  };
}

/** `runSmoke` for one browser: `(html, signal) => SmokeResult`, everyday use, the look at a narrow window and ease included. `tests` reads an app's own tests (core/app/jobTests.ts), to run them too. */
export function smokeRunner(browser, smokeMod, tests) {
  const smokePass = passRunner(browser, smokeMod);
  return (html, signal) => smokeMod.runSmoke((seed, s, mode) => smokePass(html, seed, s, mode), { signal, narrow: true, everyday: true, ease: true, clear: html, ...(tests ? { tests: tests(html) } : {}) });
}
