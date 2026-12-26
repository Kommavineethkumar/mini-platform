// End-to-end check of Browser against the real host: real package (packages/.local/dev.mini.browser.minipkg), real worker, sandboxed iframe.
// The fake shell has no native webview, so pages open in a preview frame ("Preview mode"); everything the app itself does (tabs,
// address bar, bookmarks, history, downloads panel, private tabs, persistence, the agent actions) is real.
import assert from "node:assert/strict";
import { browserMenuRow, check, done, setup, snap } from "./lib.mjs";

// MINI_BROWSER_CPU_RATE=4 exercises interaction after launch with Chromium CPU throttling.
const rate = Number(process.env.MINI_BROWSER_CPU_RATE ?? 1);
assert.ok(Number.isFinite(rate) && rate >= 1, "Expected a CPU slowdown factor of at least 1");
const t = await setup();
const APP = "dev.mini.browser";
const open = async () => {
  // In Mini's own window the sidebar lists the tabs, so by itself the Browser shows no strip while there is only one.
  const o = await t.open(APP, { w: 1100, h: 700, settings: { tabStrip: "always" } });
  if (rate > 1) {
    const cdp = await o.page.context().newCDPSession(o.frame);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate });
  }
  await o.frame.getByLabel("Address and search").waitFor();
  return o;
};
const invoke = async (action, input = {}) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  return { status: r.status, body: await r.json() };
};
// biome-ignore lint/performance/useDomNodeTextContent: the tab text is compared as rendered (line breaks between its parts become "/")
const tabs = (frame) => frame.evaluate(() => [...document.querySelectorAll("[role=tab][data-tab-id]")].map((e) => ({ text: e.innerText.replace(/\n/g, "/"), selected: e.getAttribute("aria-selected") === "true" })));
const iframes = (frame) => frame.evaluate(() => [...document.querySelectorAll("iframe")].map((i) => i.src));
// Click first and let focus finish: focusing swaps the short display text for the full address, which a same-instant fill would race.
const go = async (frame, text) => { const a = frame.getByLabel("Address and search"); await a.click(); await frame.waitForTimeout(150); await a.fill(text); await a.press("Enter"); };
const menu = async (frame, name) => { await frame.getByRole("button", { name: "More", exact: true }).click(); const row = await browserMenuRow(frame, name); assert.ok(row, `the menu has no ${name}`); await row.click(); };
const newTab = async (frame) => { await frame.getByRole("button", { name: "New tab", exact: true }).click(); await frame.waitForTimeout(400); };
// History is written to storage in batches a moment after a visit, so ask until it shows up (or give up).
const historyFor = async (q, want) => { let n = []; for (let i = 0; i < 30; i++) { n = (await invoke("browser.history.search.v1", { q })).body.output.entries; if (want ? n.length : i > 8) break; await new Promise((r) => setTimeout(r, 250)); } return n; };
const settle = (frame, ms = 600) => frame.waitForTimeout(ms);

try {
  let { page, frame } = await open();

  await check("new tab page: address bar, top sites, search engines, empty tab strip entry", async () => {
    await frame.getByRole("button", { name: "Open Wikipedia" }).waitFor();
    assert.equal(await frame.getByLabel("Address and search").inputValue(), "");
    await frame.getByRole("button", { name: "Search with: Web" }).click();
    for (const n of ["Web", "GitHub", "MDN", "Wikipedia"]) await frame.getByRole("radio", { name: n, exact: true }).waitFor();
    await page.keyboard.press("Escape");
    assert.deepEqual((await tabs(frame)).map((x) => x.text), ["New tab"]);
    assert.equal(await frame.getByRole("button", { name: "Back", exact: true }).isDisabled(), true);
    await snap(page, "browser-newtab");
  });

  await check("downloads panel shows its empty state", async () => {
    await menu(frame, "Downloads");
    await frame.getByText("No downloads yet").waitFor();
    await frame.getByText("Files you download show up here.").waitFor();
    await page.keyboard.press("Escape");
    await frame.getByText("No downloads yet").waitFor({ state: "detached" });
  });

  await check("new-tab top site can be bookmarked and the bookmark shows up through the agent action", async () => {
    await frame.getByRole("button", { name: "Add Wikipedia to bookmarks" }).click(); await settle(frame, 500);
    const r = await invoke("browser.bookmarks.list.v1");
    assert.equal(r.status, 200);
    assert.ok(r.body.output.bookmarks.some((b) => b.url === "https://en.wikipedia.org/"), JSON.stringify(r.body.output));
    await frame.getByRole("button", { name: "Open Wikipedia" }).waitFor();
  });

  await check("typing a host opens it over https in the current tab and names the tab", async () => {
    await go(frame, "example.com"); await settle(frame);
    assert.deepEqual(await iframes(frame), ["https://example.com/"]);
    const ts = await tabs(frame);
    assert.equal(ts.length, 1); assert.match(ts[0].text, /example\.com/); assert.equal(await frame.getByLabel("Address and search").getAttribute("title"), "https://example.com/");
    await frame.getByRole("button", { name: "Connection is secure. Site information" }).waitFor();
    await frame.getByText("Some sites may not open fully here, and pages can't be read or searched.").waitFor();
  });

  await check("typing plain words searches the web engine", async () => {
    await go(frame, "cat purring sounds"); await settle(frame);
    const urls = await iframes(frame);
    assert.equal(urls.at(-1), "https://duckduckgo.com/?q=cat+purring+sounds");
  });

  await check("javascript: and empty input never navigate", async () => {
    const before = await iframes(frame);
    await go(frame, ""); await settle(frame, 300);
    assert.deepEqual(await iframes(frame), before);
    await go(frame, "javascript:alert(1)"); await settle(frame, 300);
    assert.ok(!(await iframes(frame)).some((u) => u.startsWith("javascript")));
  });

  await check("new tab, switch, close tab; closing the last tab leaves a usable tab", async () => {
    await frame.getByRole("button", { name: "New tab", exact: true }).click();
    // On a busy computer the second tab takes longer than a moment to be drawn.
    await frame.locator("[role=tab][data-tab-id]").nth(1).waitFor(); await settle(frame, 400);
    let ts = await tabs(frame);
    assert.equal(ts.length, 2); assert.equal(ts.filter((x) => x.selected).length, 1); assert.equal(ts[1].selected, true);
    await go(frame, "example.org"); await settle(frame, 400);
    await frame.locator("[role=tab][data-tab-id]").first().click(); await settle(frame, 300);
    assert.equal((await tabs(frame))[0].selected, true);
    await frame.getByRole("button", { name: /^Close example\.org/ }).click(); await settle(frame, 400);
    assert.equal((await tabs(frame)).length, 1);
    await frame.getByRole("button", { name: /^Close / }).first().click(); await settle(frame, 500);
    ts = await tabs(frame);
    assert.equal(ts.length, 1); assert.equal(ts[0].text, "New tab");
    await frame.getByLabel("Address and search").waitFor();
  });

  await check("reopen closed tab brings the last closed page back", async () => {
    await menu(frame, "Reopen closed tab"); await settle(frame, 600);
    const ts = await tabs(frame);
    assert.ok(ts.some((x) => /example\.com|duckduckgo|example\.org/.test(x.text)), JSON.stringify(ts));
  });

  await check("bookmark a page, see it in Bookmarks, remove it", async () => {
    await newTab(frame);
    await go(frame, "example.net"); await settle(frame, 500);
    await frame.getByRole("button", { name: "Bookmark this page" }).click();
    const dialog = frame.getByRole("dialog", { name: "Add bookmark" });
    await dialog.locator("input:focus").waitFor();
    assert.equal(await dialog.getByRole("textbox", { name: "Name" }).evaluate(el => el === document.activeElement), true);
    await dialog.getByRole("button", { name: "Save" }).click();
    await frame.getByRole("button", { name: "Edit bookmark" }).waitFor();
    await menu(frame, "Bookmarks");
    await frame.getByRole("heading", { name: "Bookmarks" }).waitFor();
    await frame.getByRole("button", { name: "Remove bookmark example.net" }).waitFor();
    await snap(page, "browser-bookmarks");
    await frame.getByRole("button", { name: "Remove bookmark example.net" }).click(); await settle(frame, 400);
    assert.equal(await frame.getByRole("button", { name: "Remove bookmark example.net" }).count(), 0);
    await frame.getByRole("button", { name: "Close Bookmarks" }).click(); await settle(frame, 300);
  });

  await check("history lists visits, searches, removes one entry and clears", async () => {
    await menu(frame, "History");
    await frame.getByRole("heading", { name: "History" }).waitFor();
    await frame.getByRole("button", { name: "Remove example.net from history" }).waitFor();
    await frame.getByLabel("Search history").fill("example.net"); await settle(frame, 400);
    assert.equal(await frame.getByRole("button", { name: "Remove duckduckgo.com from history" }).count(), 0);
    await frame.getByLabel("Search history").fill(""); await settle(frame, 300);
    await frame.getByRole("button", { name: "Remove example.net from history" }).click(); await settle(frame, 400);
    assert.equal(await frame.getByRole("button", { name: "Remove example.net from history" }).count(), 0);
    const rows = () => frame.locator("button[aria-label^='Remove '][aria-label$=' from history']").count();
    assert.ok(await rows() > 0);
    await frame.getByRole("button", { name: "Clear history" }).click();
    const chooseEverything = async () => {
      await frame.getByRole("group", { name: "Delete history from" }).getByRole("button", { name: "Everything" }).click();
      await frame.getByText(/^Delete all history \([1-9]\d* pages?\)\?/).waitFor();
    };
    await chooseEverything();
    await frame.getByRole("button", { name: "Cancel" }).click(); await settle(frame, 300);
    assert.ok(await rows() > 0, "cancel keeps the history");
    await frame.getByRole("button", { name: "Clear history" }).click();
    await chooseEverything();
    await frame.getByRole("button", { name: "Delete", exact: true }).click(); await settle(frame, 500);
    assert.equal(await rows(), 0);
    assert.equal(await frame.getByRole("button", { name: "Clear history" }).isDisabled(), true);
    assert.deepEqual((await invoke("browser.history.search.v1", { q: "example" })).body.output.entries, []);
    await frame.getByRole("button", { name: "Close History" }).click(); await settle(frame, 300);
  });

  await check("agent actions: tabs.list, bookmark.add (and its validation error), history.search", async () => {
    const list = await invoke("browser.tabs.list.v1");
    assert.equal(list.status, 200); assert.ok(list.body.output.tabs.length >= 1);
    const add = await invoke("browser.bookmark.add.v1", { url: "https://example.org/", title: "Org" });
    assert.equal(add.body.output.created, true);
    const bad = await invoke("browser.bookmark.add.v1", {});
    assert.equal(bad.status, 400); assert.equal(bad.body.error.code, "invalid_input"); assert.match(bad.body.error.message, /needs url/);
    const h = await invoke("browser.history.search.v1", { q: "nothing-matches-this" });
    assert.deepEqual(h.body.output.entries, []);
  });

  // Preview mode has no native webview, so a results page cannot be read here: the action must say so plainly, never invent results.
  await check("agent action browser.search.v1: refuses empty words, opens the engine's results in an agent tab and says it could not read them", async () => {
    const bad = await invoke("browser.search.v1", { query: "   " });
    assert.equal(bad.status, 400); assert.equal(bad.body.error.code, "invalid_input"); assert.equal(bad.body.error.message, "Say what to search for.");
    const r = await invoke("browser.search.v1", { query: "mini e2e search", limit: 3 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const out = r.body.output;
    assert.equal(out.query, "mini e2e search");
    assert.equal(typeof out.engine, "string");
    assert.equal(out.ok, false, JSON.stringify(out));
    assert.ok(["unreadable", "no_results", "blocked"].includes(out.reason), out.reason);
    assert.equal(out.injection.flagged, false);
    assert.ok(out.untrusted && out.tabId, JSON.stringify(out));
    const listed = (await invoke("browser.tabs.list.v1")).body.output.tabs;
    assert.ok(listed.some((x) => x.id === out.tabId && /mini(\+|%20)e2e(\+|%20)search/.test(x.url)), JSON.stringify(listed.map((x) => x.url)));
  });

  await check("tab.new action opens a fresh start-page tab in the open view", async () => {
    const n = (await tabs(frame)).length;
    assert.equal((await invoke("browser.tab.new.v1")).body.output.opened, true); await settle(frame, 800);
    assert.equal((await tabs(frame)).length, n + 1);
  });

  await check("private tab is marked private and its visits are not kept in history (a normal visit is)", async () => {
    await newTab(frame); await go(frame, "regular-site.example"); await settle(frame, 500);
    assert.equal((await historyFor("regular-site", true)).length, 1);
    await menu(frame, "New private tab"); await settle(frame, 600);
    await go(frame, "private-site.example"); await settle(frame, 500);
    await frame.getByText("Private", { exact: true }).first().waitFor();
    await snap(page, "browser-private");
    assert.deepEqual(await historyFor("private-site", false), []);
  });

  await check("search-engine chips on the start page search that site", async () => {
    await newTab(frame);
    await frame.getByRole("button", { name: "Search with: Web" }).click();
    await frame.getByRole("radio", { name: "GitHub", exact: true }).click();
    const q = frame.getByRole("textbox", { name: "Search or enter address" });
    await q.fill("preact"); await q.press("Enter"); await settle(frame);
    assert.equal((await iframes(frame)).at(-1), "https://github.com/search?type=repositories&q=preact");
  });

  await check("snooze hides a tab and the menu brings it back", async () => {
    const before = (await tabs(frame)).length;
    await menu(frame, "Tomorrow"); await settle(frame, 700);
    assert.equal((await tabs(frame)).length, before - 1);
    const snoozed = (await invoke("browser.tabs.list.v1")).body.output.tabs.filter((x) => x.snoozedUntil);
    assert.equal(snoozed.length, 1); assert.match(snoozed[0].url, /github\.com/);
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await (await browserMenuRow(frame, /github\.com/)).click(); await settle(frame, 700);
    assert.equal((await tabs(frame)).length, before);
    assert.equal((await invoke("browser.tabs.list.v1")).body.output.tabs.filter((x) => x.snoozedUntil).length, 0);
  });

  await check("the agent renames, recolours and dissolves a tab group", async () => {
    // Checked through the actions the agent calls: the preview shell has no way to read the sidebar's group titles here.
    const listed = (await invoke("browser.tabs.list.v1")).body.output.tabs;
    const free = listed.filter((x) => !x.pinned && !x.agent && !x.snoozedUntil && !x.group).slice(0, 2);
    assert.equal(free.length, 2);
    const made = await invoke("browser.tabs.group.v1", { groups: [{ name: "E2E reading", tabIds: free.map((x) => x.id) }] });
    assert.equal(made.status, 200); assert.equal(made.body.output.applied.grouped, 2);
    assert.equal("edited" in made.body.output.applied, false);
    const edited = await invoke("browser.tabs.group.v1", { edit: [{ group: "e2e READING", name: "Trip planning", color: "green" }] });
    assert.equal(edited.status, 200);
    assert.deepEqual(edited.body.output.applied.edited, { renamed: [{ from: "E2E reading", to: "Trip planning" }], recoloured: [{ group: "Trip planning", color: "green" }], dissolved: [] });
    assert.deepEqual(edited.body.output.applied.skippedGroups, []);
    const renamed = (await invoke("browser.tabs.list.v1")).body.output.tabs;
    for (const x of free) assert.equal(renamed.find((y) => y.id === x.id)?.group, "Trip planning");
    const miss = await invoke("browser.tabs.group.v1", { edit: [{ group: "No such group", name: "X" }] });
    assert.deepEqual(miss.body.output.applied.skippedGroups, [{ group: "No such group", reason: "no_such_group" }]);
    const bad = await invoke("browser.tabs.group.v1", { edit: [{ group: "Trip planning" }] });
    assert.equal(bad.status, 400); assert.equal(bad.body.error.code, "invalid_input");
    const gone = await invoke("browser.tabs.group.v1", { dissolve: ["trip planning"] });
    assert.deepEqual(gone.body.output.applied.edited.dissolved, [{ group: "Trip planning", tabs: 2 }]);
    const after = (await invoke("browser.tabs.list.v1")).body.output.tabs;
    assert.equal(after.length, listed.length);
    for (const x of free) assert.equal(after.find((y) => y.id === x.id)?.group, null);
    assert.equal((await invoke("browser.tabs.group.v1")).body.output.groups.some((g) => g.name === "Trip planning"), false);
  });

  await check("find in page and reader mode say plainly when the preview frame cannot be read", async () => {
    await menu(frame, "Find in page");
    await frame.getByLabel("Find in page").waitFor();
    await frame.getByRole("button", { name: "Close find" }).click();
    await menu(frame, "Reader mode");
    await frame.getByText("This page can't be read in the browser preview").first().waitFor();
    await page.keyboard.press("Escape"); await settle(frame, 300);
  });

  await check("address bar: clicking a loaded page selects the whole address, so typing replaces it (not appends)", async () => {
    await go(frame, "example.com"); await settle(frame, 500);
    const a = frame.getByLabel("Address and search");
    await a.click(); await settle(frame, 300);
    assert.equal(await a.inputValue(), "https://example.com/");
    assert.equal(await a.evaluate((e) => `${e.selectionStart}-${e.selectionEnd}`), "0-20");
    await page.keyboard.type("replaced words"); await a.press("Enter"); await settle(frame);
    assert.equal((await iframes(frame)).at(-1), "https://duckduckgo.com/?q=replaced+words");
  });

  await check("a navigated tab is renamed after the new page, not left with the old title", async () => {
    await go(frame, "example.org"); await settle(frame, 500);
    const sel = (await tabs(frame)).find((x) => x.selected);
    assert.match(sel.text, /example\.org/); assert.doesNotMatch(sel.text, /duckduckgo/);
  });

  await check("a visit is kept even if the app is closed right after it (no wait for the batched write)", async () => {
    await newTab(frame); await go(frame, "instant-close.example");
    await frame.waitForTimeout(500); // the preview notes the visit once the frame loads (~0.3 s); the batched write would come 1.2 s later
    await page.close();
    ({ page, frame } = await open());
    assert.equal((await historyFor("instant-close", true)).length, 1);
  });

  await check("tabs and bookmarks survive closing and reopening the app", async () => {
    await newTab(frame); await go(frame, "persist.example"); await settle(frame, 800);
    await page.close();
    ({ page, frame } = await open());
    await settle(frame, 800);
    const ts = await tabs(frame);
    assert.ok(ts.some((x) => /persist\.example/.test(x.text)), JSON.stringify(ts));
    assert.ok((await tabs(frame)).length >= 2, JSON.stringify(ts));
    const r = await invoke("browser.bookmarks.list.v1");
    assert.ok(r.body.output.bookmarks.some((b) => b.url === "https://en.wikipedia.org/"));
    assert.ok(!ts.some((x) => /private-site/.test(x.text)), "private tab must not be restored");
  });

  await check("Back and Forward walk the tab's own history: A, B, C, back twice shows A with Forward on; a new page from A drops B and C; Reload keeps the place", async () => {
    const back = frame.getByRole("button", { name: "Back", exact: true }), fwd = frame.getByRole("button", { name: "Forward", exact: true });
    const addr = frame.getByLabel("Address and search");
    const here = async () => ({ url: await addr.inputValue(), sel: (await tabs(frame)).find((x) => x.selected)?.text ?? "", back: !(await back.isDisabled()), fwd: !(await fwd.isDisabled()) });
    await newTab(frame);
    assert.equal(await back.isDisabled(), true); assert.equal(await fwd.isDisabled(), true);
    for (const h of ["trail-a.example", "trail-b.example", "trail-c.example"]) { await go(frame, h); await settle(frame, 500); }
    let st = await here();
    assert.ok(st.url.includes("trail-c") && st.back && !st.fwd, JSON.stringify(st));
    await back.click(); await settle(frame, 500); await back.click(); await settle(frame, 500);
    st = await here();
    assert.ok(st.url.includes("trail-a") && !st.back && st.fwd, JSON.stringify(st));
    assert.ok(!st.sel.includes("trail-b") && !st.sel.includes("trail-c"), `tab title follows: ${st.sel}`);
    await frame.getByRole("button", { name: "Reload", exact: true }).click(); await settle(frame, 700);
    st = await here();
    assert.ok(st.url.includes("trail-a") && !st.back && st.fwd, `reload keeps the place: ${JSON.stringify(st)}`);
    await fwd.click(); await settle(frame, 500);
    st = await here();
    assert.ok(st.url.includes("trail-b") && st.back && st.fwd, JSON.stringify(st));
    await back.click(); await settle(frame, 500);
    await go(frame, "trail-d.example"); await settle(frame, 500);
    st = await here();
    assert.ok(st.url.includes("trail-d") && st.back && !st.fwd, `new page drops what was ahead: ${JSON.stringify(st)}`);
    await back.click(); await settle(frame, 500);
    st = await here();
    assert.ok(st.url.includes("trail-a") && !st.back && st.fwd, JSON.stringify(st));
    assert.equal((await historyFor("trail-", true)).length, 4, "Back and Forward add no history visits");
  });

  await check("no console errors besides the embedding refusals of the preview frame", async () => {
    // 502: the host could not ask a made-up site whether it may be shown in a frame (apps/browser/src/frameRefused.ts).
    const real = t.errors.filter((e) => !/Content Security Policy|frame-ancestors|Refused to frame|violates|status of 502/.test(e));
    assert.deepEqual(real, []);
    t.errors.length = 0;
  });
} finally { await t.close(); }
done(t.errors);
