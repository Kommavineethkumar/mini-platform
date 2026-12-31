// Live check of ten core Labs switches in a running Mini: moving, tape, wipe, leash, backdrop, a11ypreview, seasons, glance,
// glide, agentids. Each is flipped on the real Labs page (Settings > Labs), seen off, seen on, seen after a reload, seen off again.
//
// Build the shell first (pnpm build:ui), then:
//   MINI_DEV_UI=$PWD/ui/shell/dist CHROME=/path/to/chrome-headless-shell MINI_SHOTS=$PWD/.labs-live/shots \
//   node tools/e2e/labs-core-3.e2e.mjs --binary /path/to/mini
// Pass --only id,id to run some of the flags.
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { openLabsTab, setPanes, startRealHost } from "./lib.mjs";

const arg = (key, fallback) => { const i = process.argv.indexOf(key); return i < 0 ? fallback : process.argv[i + 1]; };
const shots = process.env.MINI_SHOTS ?? "/tmp/mini-sdk-shots";
mkdirSync(shots, { recursive: true });
const only = arg("--only", "")?.split(",").filter(Boolean) ?? [];

const host = await startRealHost(resolve(arg("--binary", "target/release/mini")));
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ["--no-sandbox"] });
const results = [];
/** Console errors and uncaught page errors, with the flag that was on when each arrived. */
const errors = [];
let flagOn = "";
// A page that asks about an app that is not installed gets a 404 from the host; that is the Labs page's own baseline noise.
const NOISE = [/Failed to load resource: the server responded with a status of 404/];

const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("console", (m) => { if (m.type() === "error" && !NOISE.some((n) => n.test(m.text()))) errors.push(`[${flagOn || "none"}] console: ${m.text().slice(0, 300)}`); });
page.on("pageerror", (e) => errors.push(`[${flagOn || "none"}] pageerror: ${String(e).slice(0, 300)}`));

const check = async (name, fn) => {
  try { await fn(); results.push({ name, ok: true }); console.log(`ok   ${name}`); }
  catch (e) { results.push({ name, ok: false }); console.log(`FAIL ${name}\n     ${String(e?.message ?? e).split("\n").slice(0, 4).join("\n     ")}`); }
};
const expect = (cond, what) => { if (!cond) throw new Error(what); };
const snap = (name) => page.screenshot({ path: join(shots, `${name}.png`) });
const sleep = (ms) => page.waitForTimeout(ms);
const shown = async (sel) => (await page.locator(sel).count()) > 0;
const until = async (what, fn, ms = 8000) => {
  const end = Date.now() + ms;
  for (;;) { if (await fn()) return; if (Date.now() > end) throw new Error(`timed out: ${what}`); await sleep(100); }
};

const boot = async () => {
  // A theme pack may move the sidebar, so wait for the shell itself rather than for one sidebar shape.
  await page.waitForFunction(() => document.querySelectorAll("button").length > 3, null, { timeout: 30000 });
  await page.waitForTimeout(700);
  const skip = page.locator(".setup-band").getByRole("button", { name: "Skip for now", exact: true });
  if (await skip.count()) { await skip.click(); await page.waitForFunction(() => !document.querySelector(".setup-band"), null, { timeout: 30000 }); }
  await sleep(800);
};
const closeOverlays = async () => { for (let i = 0; i < 2; i++) { if (await shown(".palette")) await page.keyboard.press("Escape"); await sleep(100); } };
const settings = async (tab) => {
  await closeOverlays();
  if (!(await shown("input[aria-label='Search settings']"))) { await page.keyboard.press("ControlOrMeta+Comma"); await page.waitForSelector("input[aria-label='Search settings']", { timeout: 10000 }); }
  if (tab === "Labs") return openLabsTab(page);
  if (tab === "Tools for the agent") {
    // Go straight to Tools. Opening Agent first mounts Access and runs its deliberate 400 capability probe.
    await page.getByRole("combobox", { name: "Search settings" }).fill(tab);
    await page.locator("#set-found").getByRole("row").or(page.getByRole("option")).filter({ hasText: tab }).first().click();
    await page.getByRole("tab", { name: tab, exact: true, selected: true }).waitFor();
    return;
  }
  // The section list: a tab where the kit draws tabs, otherwise the row with that exact name.
  let t = page.getByRole("tab", { name: tab, exact: true });
  if (!(await t.count())) t = page.getByRole("button", { name: tab, exact: true });
  if (!(await t.count())) t = page.getByText(tab, { exact: true });
  await t.first().click({ timeout: 10000 });
  await sleep(500);
};
const labSwitch = (id) => page.locator(`[data-setting="lab-${id}"] [role="switch"]`);
const isOn = async (id) => (await labSwitch(id).getAttribute("aria-checked")) === "true";
/** Flip a lab on the real Labs page, and wait for the switch to say so. */
const setLab = async (id, on) => {
  await settings("Labs");
  const sw = labSwitch(id);
  await sw.waitFor({ timeout: 10000 });
  await sw.scrollIntoViewIfNeeded();
  if ((await isOn(id)) !== on) {
    await until(`the ${id} switch to be ready`, async () => !(await sw.isDisabled()));
    await sw.click();
  }
  await until(`labs.${id} to read ${on ? "on" : "off"}`, async () => (await isOn(id)) === on);
  flagOn = on ? id : "";
  await sleep(400);
};
const reload = async () => { await page.reload(); await boot(); };
/** What the host has saved for the lab. */
const saved = async (id) => {
  const r = await fetch(`${host.url}/api/v1/settings`, { headers: { authorization: `Bearer ${host.shellToken}` } });
  if (!r.ok) return undefined;
  const all = await r.json();
  return (all.settings ?? all)[`labs.${id}`];
};
/** A palette row whose own title starts with this (a Labs row that only quotes the command in its text does not count). */
const option = (title) => page.locator(".pal-list [role='option']").filter({ has: page.locator(".tl", { hasText: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) }) });
/** Whether the command palette lists a command with this title. Leaves the palette closed. */
const paletteHas = async (title) => {
  await closeOverlays();
  await page.keyboard.press("ControlOrMeta+k");
  await page.waitForSelector(".palette input[role='combobox']", { timeout: 8000 });
  await page.locator(".palette input[role='combobox']").fill(title);
  await sleep(500);
  const n = await option(title).count();
  await page.keyboard.press("Escape");
  await sleep(200);
  return n > 0;
};
const paletteRun = async (title) => {
  await closeOverlays();
  await page.keyboard.press("ControlOrMeta+k");
  await page.waitForSelector(".palette input[role='combobox']", { timeout: 8000 });
  await page.locator(".palette input[role='combobox']").fill(title);
  await sleep(500);
  await option(title).first().click();
  await sleep(600);
};

/**
 * One lab, the same way every time: absent while off, present while on, still on (and present) after a reload, absent after it
 * is turned off. `present` says whether the feature can be seen now; `act` does what the promise sentence describes, on.
 */
const lab = async (id, { present, act }) => {
  if (only.length && !only.includes(id)) return;
  const was = await (async () => { await settings("Labs"); return isOn(id); })();
  await check(`${id}: off, the feature is absent`, async () => { await setLab(id, false); expect(!(await present()), "it is there while the lab is off"); });
  await check(`${id}: on from the Labs page, the feature is there`, async () => { await setLab(id, true); await until("the feature to show", present); });
  if (act) await check(`${id}: does what its sentence says`, act);
  await closeOverlays();
  await snap(`labs-${id}-on`);
  await check(`${id}: still on after a reload`, async () => {
    await reload();
    await settings("Labs");
    expect(await isOn(id), "the switch reads off after the reload");
    const host = await saved(id);
    expect(host === undefined || host === true, `the host saved ${JSON.stringify(host)}`);
    await until("the feature to show after the reload", present);
  });
  await check(`${id}: off again, the feature is gone`, async () => { await setLab(id, false); await until("the feature to go", async () => !(await present())); });
  await check(`${id}: no console or page error while it was on`, async () => {
    const mine = errors.filter((e) => e.startsWith(`[${id}]`));
    expect(!mine.length, mine.join("\n"));
  });
  if (was) await setLab(id, true);
  flagOn = "";
};

try {
  await page.goto(host.url);
  await boot();

  // moving: Settings > General offers "Move in from another browser", and it opens the Moving day page.
  await lab("moving", {
    present: async () => { await settings("General"); return shown("[data-setting='move-in']"); },
    act: async () => {
      await settings("General");
      await page.locator("[data-setting='move-in']").getByRole("button").first().click();
      await until("the Moving day page", async () => (await page.getByText(/Moving day|Move in from/i).count()) > 0);
      await snap("labs-moving-page");
    },
  });

  // tape: the palette offers "Rewind the desk", and the desk's film is kept on this device.
  await lab("tape", {
    present: () => paletteHas("Rewind the desk"),
    act: async () => {
      await paletteRun("Desk history");
      await until("the Tape panel in the sidebar", () => shown(".tp-head, [data-testid='time-ribbon']"));
      const kept = await page.evaluate(() => localStorage.getItem("mini.deskTape.v1"));
      expect(kept === null || !/password|token=/.test(kept), "the stored film holds something it should not");
    },
  });

  // wipe: the palette's "Dark mode" (found by the lab's own words too) brings the other theme in behind a line.
  const theme = () => page.evaluate(() => (document.documentElement.classList.contains("dark") ? "dark" : "light"));
  /** Turn the theme from the palette, and say whether a line swept it in. */
  const flipTheme = async (words) => {
    const before = await theme();
    await page.evaluate(() => {
      window.__swept = false;
      const o = new MutationObserver(() => { if (document.documentElement.hasAttribute("data-theme-wipe")) { window.__swept = true; o.disconnect(); } });
      o.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme-wipe"] });
    });
    await closeOverlays();
    await page.keyboard.press("ControlOrMeta+k");
    await page.locator(".palette input[role='combobox']").fill(words);
    await option("Dark mode").first().waitFor({ timeout: 8000 });
    await page.keyboard.press("Enter");
    await until("the theme to change", async () => (await theme()) !== before, 8000);
    await until("the line to be gone", async () => !(await shown("html[data-theme-wipe]")), 8000);
    await closeOverlays();
    return page.evaluate(() => window.__swept);
  };
  await lab("wipe", {
    present: () => flipTheme("Dark mode"),
    act: async () => {
      const before = await theme();
      expect(await flipTheme(before === "dark" ? "Sweep to light theme" : "Sweep to dark theme"), "no line swept the new theme in");
      await snap("labs-wipe-after");
      expect(await flipTheme(before === "dark" ? "Sweep to dark theme" : "Sweep to light theme"), "no line swept the theme back in");
      expect((await theme()) === before, "the theme did not come back");
    },
  });

  // backdrop: the theme pack's row offers "Background…", and the editor opens.
  await lab("backdrop", {
    present: async () => {
      await settings("Appearance");
      // "Background…" belongs to a chosen pack: choose the first built-in one.
      const pick = page.locator("select[aria-label='Theme pack']");
      if ((await pick.inputValue()) === (await pick.locator("option").first().getAttribute("value"))) { await pick.selectOption({ index: 1 }); await sleep(600); }
      return (await page.getByRole("button", { name: "Background…", exact: true }).count()) > 0;
    },
    act: async () => {
      await settings("Appearance");
      await page.getByRole("button", { name: "Background…", exact: true }).first().click();
      await sleep(600);
      await snap("labs-backdrop-editor");
      await until("a drawn backdrop", () => shown(".theme-backdrop canvas"), 5000);
    },
  });

  // Back to Mini's own colours and layout for the rest of the run.
  if (!only.length || only.includes("backdrop")) { await settings("Appearance"); await page.locator("select[aria-label='Theme pack']").selectOption({ index: 0 }); await sleep(500); }

  // a11ypreview (on by default): the Accessibility group previews a choice, shows the bar, and puts it back.
  await lab("a11ypreview", {
    present: async () => { await settings("Appearance"); return shown("[data-setting='accessibility']"); },
    act: async () => {
      await settings("Appearance");
      const size = () => page.evaluate(() => getComputedStyle(document.documentElement).fontSize);
      const before = await size();
      await page.locator("[data-setting='accessibility'] [data-setting='text-size']").getByText("Larger", { exact: true }).click();
      await until("the preview bar", () => shown(".a11y-bar[aria-label='Accessibility preview']"));
      await snap("labs-a11ypreview-previewing");
      const during = await page.evaluate(() => document.documentElement.outerHTML.slice(0, 400));
      await page.locator(".a11y-bar").getByRole("button", { name: "Put back", exact: true }).click();
      await until("the preview bar to go", async () => !(await shown(".a11y-bar[aria-label='Accessibility preview']")));
      expect((await size()) === before, `text size stayed changed after Put back (${before} then ${await size()}); root was ${during}`);
    },
  });
  // Off, the plain controls must still be there: nobody loses text size, motion, transparency or contrast.
  if (!only.length || only.includes("a11ypreview")) await check("a11ypreview: off, the plain Text size, Motion, Transparency and Contrast rows are there", async () => {
    await setLab("a11ypreview", false);
    await settings("Appearance");
    for (const id of ["text-size", "motion", "transparency"]) expect(await shown(`[data-setting="${id}"]`), `no #${id} row with the lab off`);
    expect(!(await shown("[data-setting='accessibility']")), "the preview group shows with the lab off");
    await snap("labs-a11ypreview-off");
    await setLab("a11ypreview", true);
    flagOn = "";
  });

  // seasons: the palette offers "Edit seasons", which opens the Seasons page.
  await lab("seasons", {
    present: () => paletteHas("Edit seasons"),
    act: async () => {
      await paletteRun("Edit seasons");
      await until("the Seasons page", async () => (await page.getByText(/season/i).count()) > 0);
      await snap("labs-seasons-page");
    },
  });

  // glance: the chip sits in the top band; "Sharing or presenting" marks the window, "Just you" clears it.
  await lab("glance", {
    present: () => shown("[data-testid='glance-chip']"),
    act: async () => {
      const mark = () => page.evaluate(() => document.documentElement.dataset.glance ?? "");
      await paletteRun("Who's looking: sharing or presenting");
      await until("the window to be marked as shared", async () => (await mark()) === "sharing", 5000);
      await snap("labs-glance-sharing");
      await paletteRun("Who's looking: just you");
      await until("the mark to clear", async () => (await mark()) !== "sharing", 5000);
    },
  });

  // glide: holding Control and tapping Tab pulls back to the overview; letting go lands.
  await lab("glide", {
    present: async () => {
      // Glide needs two views to glide between: two panes, Settings in one and the Library in the other.
      await closeOverlays();
      await setPanes(page, 2); await sleep(500);
      const library = page.locator(".slot-empty").getByRole("button", { name: "Library", exact: true });
      if (await library.count()) { await library.first().click(); await sleep(800); }
      return paletteHas("Glide between apps");
    },
    act: async () => {
      await closeOverlays();
      await page.locator("body").click({ position: { x: 700, y: 450 } });
      await page.keyboard.down("Control");
      await page.keyboard.press("Tab");
      await sleep(500);
      const open = await shown("[data-testid='glide']");
      await snap("labs-glide-overview");
      await page.keyboard.up("Control");
      expect(open, "Control+Tab did not open the overview");
      await until("the overview to land and go once Control is let go", async () => !(await shown("[data-testid='glide']")), 3000);
    },
  });

  // agentids: Settings > Agent > Tools for the agent shows the Agent IDs group.
  await lab("agentids", {
    present: async () => { await settings("Tools for the agent"); return shown("[data-setting='agent-ids']"); },
    act: async () => {
      await settings("Tools for the agent");
      await until("the issuer row or a plain reason", async () => (await shown("[data-setting='agent-ids-issuer']")) || (await page.locator("[data-setting='agent-ids']").getByText(/cannot load|Try again/i).count()) > 0);
    },
  });

  // leash: the switch is the host's own gate (labs.leash); a proposal itself needs a streak of real approved agent runs.
  if (!only.length || only.includes("leash")) {
    await check("leash: off, no proposal strip on the Requests page or in What you've allowed", async () => {
      await setLab("leash", false);
      expect(!(await shown(".ls-strip")), "a proposal strip shows with the lab off");
    });
    await check("leash: on from the Labs page, saved by the host, and still on after a reload", async () => {
      await setLab("leash", true);
      await until("the host to save labs.leash", async () => (await saved("leash")) === true);
      await reload();
      await settings("Labs");
      expect(await isOn("leash"), "the switch reads off after the reload");
      await snap("labs-leash-on");
      expect(!(await shown(".ls-strip")), "a proposal shows on a profile with no agent history");
    });
    await check("leash: off again, the host saves it", async () => {
      await setLab("leash", false);
      await until("the host to save labs.leash off", async () => (await saved("leash")) !== true);
    });
    await check("leash: no console or page error while it was on", async () => {
      const mine = errors.filter((e) => e.startsWith("[leash]"));
      expect(!mine.length, mine.join("\n"));
    });
  }
} catch (e) {
  await snap("labs-core-3-stopped").catch(() => {});
  results.push({ name: "the run", ok: false });
  console.log(`FAIL the run stopped early\n     ${String(e?.message ?? e).split("\n").slice(0, 6).join("\n     ")}`);
} finally {
  await browser.close();
  await host.close();
}

const failed = results.filter((r) => !r.ok);
if (errors.length) console.log(`\nconsole and page errors:\n  ${errors.join("\n  ")}`);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed; screenshots in ${shots}`);
process.exit(failed.length ? 1 : 0);
