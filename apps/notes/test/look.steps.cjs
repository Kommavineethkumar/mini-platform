module.exports = async ({ page, open, shot, dark }) => {
  for (const by of ["day", "tag"]) {
    await open({ notes: [], many: 5000, view: { on: true, by, size: "s" }, settings: { labsCards: true, labsNoteLook: true, labsPictures: true, sort: "recent" } });
    const t0 = Date.now(); await page.waitForSelector(".note-card"); await page.waitForFunction(() => !document.querySelector(".cards-end .num"), null, { timeout: 60000 }).catch(() => {});
    console.log(by, "ready after", Date.now() - t0, "cards", await page.locator(".note-card").count(), "height", await page.locator(".cards-page").evaluate((e) => e.offsetHeight));
    const r = await page.evaluate(async () => {
      const el = document.querySelector(".notes .scroll"), times = [], longs = [];
      new PerformanceObserver((l) => { for (const e of l.getEntries()) longs.push(Math.round(e.duration)); }).observe({ type: "longtask" });
      let last = performance.now();
      for (let i = 0; i < 180; i++) { el.scrollTop += 140; await new Promise(requestAnimationFrame); const n = performance.now(); times.push(n - last); last = n; }
      await new Promise((r) => setTimeout(r, 300));
      times.sort((a, b) => a - b);
      return { median: times[90], p95: times[171], max: times[179], longs, dom: document.querySelectorAll(".note-card").length };
    });
    console.log(by, JSON.stringify(r)); await page.waitForTimeout(3000);
    const h = await page.evaluate(async () => { const b = performance.now(); const l = document.querySelector('.note-card[tabindex="0"]'); l.focus(); l.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true })); await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame); return performance.now() - b; });
    console.log("resize ms", h);
    await page.waitForTimeout(400);
    await shot(`many-${by}`);
  }
};
const inner = module.exports;
module.exports = async (o) => {
  const c = await o.context.newCDPSession(o.page); await c.send("Profiler.enable"); await c.send("Profiler.start");
  await inner(o);
  const { profile } = await c.send("Profiler.stop"); const self = new Map(), dt = profile.timeDeltas, ids = new Map(profile.nodes.map((n) => [n.id, n]));
  profile.samples.forEach((s, i) => { const f = ids.get(s).callFrame, k = f.functionName + " " + f.url.split("/").pop().slice(0, 30) + ":" + f.lineNumber; self.set(k, (self.get(k) ?? 0) + dt[i] / 1000); });
  console.log([...self].sort((a, b) => b[1] - a[1]).slice(0, 22).map(([k, v]) => Math.round(v) + " " + k).join("\n"));
};
