// SPIKE ONLY. The one scripted session every transport prototype runs, so their
// numbers compare like for like. It drives a real Chrome page and reads bytes and
// connection counts from the link simulator the traffic crosses.
//
// The caller owns how the page reaches the shell (`enter`); everything after that
// is identical for every prototype.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => performance.now();

async function until(what, fn, ms = 20000, step = 50) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(step);
  }
}

const appFrame = (page, id, ms = 30000) =>
  until(`${id} frame`, () => page.frames().filter((f) => f !== page.mainFrame() && !f.isDetached() && f.url().includes(`/apps/${id}/`)).at(-1), ms);

async function openApp(page, name) {
  const fav = page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name, exact: true });
  if (await fav.count()) { await fav.first().click({ timeout: 15000 }); return; }
  await page.getByRole("button", { name: /All apps/ }).first().click({ timeout: 15000 });
  await page.getByRole("dialog").getByRole("button", { name, exact: true }).first().click({ timeout: 15000 });
}

const TERM_ROWS = ".pane-term:not(.hidden) .xterm-rows";
/** Resolves once the visible terminal contains `text`. Polls on animation frames inside the page. */
const termShows = (frame, text, ms = 20000) =>
  frame.waitForFunction(([sel, t]) => (document.querySelector(sel)?.textContent ?? "").replace(/\s+/g, "").includes(t), [TERM_ROWS, text.replace(/\s+/g, "")], { timeout: ms });

const stat = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const at = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, min: Math.round(s[0]), median: Math.round(at(0.5)), p95: Math.round(at(0.95)), max: Math.round(s.at(-1)) };
};

/**
 * @param page      a fresh Playwright page
 * @param enter     async (page) => void; leaves the page on the shell (sidebar not yet awaited)
 * @param link      the link simulator: stats() -> { up, down, conns, peakOpen }, cut(), restore()
 * @param apps      [{ id, name, ready }] opened in order; `ready` is a selector inside the app frame
 * @param idleMs    how long the idle phase lasts
 * @param cutMs     how long the link stays down in the drop phase
 * @param say       progress logger
 */
export async function runSession({ page, enter, link, apps, idleMs = 30000, cutMs = 5000, say = () => {}, onFail = async () => {} }) {
  const out = { phases: {}, errors: [] };
  const phase = async (name, fn) => {
    const before = link.stats(); const t0 = now();
    let extra = {};
    try { extra = (await fn()) ?? {}; } catch (e) { out.errors.push({ phase: name, error: String(e?.message ?? e).split("\n")[0].slice(0, 600) }); extra = { failed: true }; await onFail(name).catch(() => {}); }
    const after = link.stats();
    out.phases[name] = { ms: Math.round(now() - t0), upBytes: after.up - before.up, downBytes: after.down - before.down, newConns: after.conns - before.conns, ...extra };
    say(`${name}: ${JSON.stringify(out.phases[name])}`);
  };

  // 1. Cold start: from first navigation to a usable shell.
  await phase("coldShell", async () => {
    await enter(page);
    await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 60000 });
  });
  // Without a shell nothing after this can be measured.
  if (out.phases.coldShell.failed) { out.total = link.stats(); return out; }

  // 2. Open each app for the first time.
  const frames = {};
  for (const app of apps) {
    await phase(`open:${app.id}`, async () => {
      await openApp(page, app.name);
      const f = await appFrame(page, app.id);
      frames[app.id] = f;
      await f.waitForSelector(app.ready, { timeout: 30000 });
    });
  }

  // 3. Terminal: delay from a key press to its echo on screen, one key at a time.
  // The shell may rebuild an app's frame when it comes back into view, so the frame is looked up each time.
  let term = frames["dev.mini.terminal"];
  const focusTerm = async () => {
    await openApp(page, "Terminal");
    term = await appFrame(page, "dev.mini.terminal");
    await term.click(".pane-term:not(.hidden) .xterm", { timeout: 15000 });
  };
  const termDiag = async () => JSON.stringify({
    frames: page.frames().filter((f) => f.url().includes("/apps/dev.mini.terminal/")).length,
    rows: await term.evaluate((sel) => {
      const n = document.querySelector(sel);
      return n ? n.textContent.trim().slice(-160) : `no ${sel}; xterm children: ${[...(document.querySelector(".xterm")?.children ?? [])].map((c) => c.className).join(",")}`;
    }, TERM_ROWS).catch((e) => `eval failed: ${e.message.slice(0, 120)}`),
    focus: await page.evaluate(() => document.activeElement?.tagName).catch(() => "?"),
  });
  await phase("terminalKeys", async () => {
    await focusTerm();
    await term.waitForFunction((sel) => /[#$%>]\s*$/.test(document.querySelector(sel)?.textContent ?? ""), TERM_ROWS, { timeout: 20000 })
      .catch(async () => { throw new Error(`no prompt: ${await termDiag()}`); });
    await page.keyboard.type("echo zq");
    await termShows(term, "echozq", 8000).catch(async () => { throw new Error(`typing not echoed: ${await termDiag()}`); });
    const delays = []; let typed = "echozq";
    for (const ch of "abcdefghijklmnopqrstuvwxy") {
      const t0 = now();
      await page.keyboard.press(ch);
      typed += ch;
      await termShows(term, typed);
      delays.push(now() - t0);
      await sleep(120);
    }
    await page.keyboard.press("Enter");
    return { echoMs: stat(delays) };
  });

  // 4. Terminal: a burst of output (about 60 KB), until its last line is on screen.
  await phase("terminalBurst", async () => {
    await focusTerm();
    await page.keyboard.type("seq 1 12000; echo burst-$((6*7))-end\n");
    await termShows(term, "burst-42-end", 60000);
  });

  // 5. Agent: a streamed reply. Time to the first text, and to the last.
  const agent = frames["dev.mini.agent"];
  await phase("agentReply", async () => {
    await openApp(page, "Agent");
    await agent.click("#ag-input", { timeout: 15000 });
    await page.keyboard.type("Say the spike words.");
    const t0 = now();
    await page.keyboard.press("Enter");
    const shows = (t) => agent.waitForFunction((x) => [...document.querySelectorAll(".msg-agent")].some((n) => n.textContent.includes(x)), t, { timeout: 60000 });
    await shows("SPIKE-START"); const first = now() - t0;
    await shows("SPIKE-END"); const last = now() - t0;
    return { firstTextMs: Math.round(first), lastTextMs: Math.round(last) };
  });

  // 6. Idle: nothing touched. What the transport costs just to stay connected.
  // Let the reply's trailing saves finish first, so the idle window holds only what staying connected costs.
  await phase("settle", async () => { await sleep(5000); });
  await phase("idle", async () => { await sleep(idleMs); return { idleMs }; });

  // 7. Drop the link, restore it, and time how long until a key echoes again.
  await phase("dropRestore", async () => {
    await focusTerm();
    await link.cut();
    await sleep(cutMs);
    await link.restore();
    const t0 = now();
    // The server is reachable again when a plain request from the page gets an answer.
    await until("the server to answer after the link came back", () => page.evaluate(async () => {
      try { return (await fetch("/", { cache: "no-store", signal: AbortSignal.timeout(3000) })).ok; } catch { return false; }
    }), 60000, 100);
    const reachableMs = Math.round(now() - t0);
    // Does the terminal carry on by itself? A fresh marker proves a live round trip.
    let n = 0;
    const echoes = async (ms) => {
      const mark = `rk${n++}x`;
      await term.click(".pane-term:not(.hidden) .xterm", { timeout: 5000 }).catch(() => {});
      await page.keyboard.type(mark);
      return termShows(term, mark, ms).then(() => true, () => false);
    };
    let selfRecovered = false;
    for (const end = Date.now() + 10000; Date.now() < end && !selfRecovered;) selfRecovered = await echoes(2500);
    if (selfRecovered) return { cutMs, reachableMs, terminalSelfRecovered: true, terminalBackMs: Math.round(now() - t0) };
    // It did not: do what a person would have to do today, reload, and time that instead.
    const r0 = now();
    await page.reload({ waitUntil: "commit", timeout: 60000 });
    await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 60000 });
    await focusTerm();
    await until("the terminal to echo after a reload", () => echoes(2500), 60000, 100);
    return { cutMs, reachableMs, terminalSelfRecovered: false, terminalAfterReloadMs: Math.round(now() - r0) };
  });

  // 8. Warm start: reload the page with the link up and the browser cache filled.
  await phase("warmShell", async () => {
    await page.reload({ waitUntil: "commit", timeout: 60000 });
    await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 60000 });
  });

  const total = link.stats();
  out.total = { upBytes: total.up, downBytes: total.down, conns: total.conns, peakOpen: total.peakOpen };
  return out;
}
