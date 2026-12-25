// End-to-end check of Remote against the real host: real built package (packages/.local/dev.mini.remote.minipkg), real worker.js,
// real storage.kv and shell controls (host.shell capability), sandboxed iframe, CSP. Pairing over a relay is covered by relay-pairing.e2e.mjs.
// Run: node tools/e2e/remote.e2e.mjs --binary target/release/mini
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
try {
  const { page, frame: first } = await t.open("dev.mini.remote", { w: 700, h: 900 });
  let frame = first;
  const body = () => frame.evaluate(() => document.body.textContent);
  const reopen = async () => { await page.reload(); frame = await (await page.waitForSelector("#frame", { timeout: 30000 })).contentFrame(); await frame.getByRole("button", { name: "Do Not Disturb" }).waitFor({ timeout: 20000 }); };
  const pressed = (name) => frame.getByRole("button", { name }).getAttribute("aria-pressed");
  const mode = (name) => frame.getByRole("radio", { name });

  await check("with nothing open it says there is no app to control, and still offers the prompt box and system controls", async () => {
    await frame.getByText("No app to control yet. Open one in Mini.").waitFor({ timeout: 20000 });
    for (const n of ["Do Not Disturb", "Presenting", "Send to desktop", "Paste clipboard", "Connect a phone"]) await frame.getByRole("button", { name: n }).waitFor();
    await snap(page, "remote-empty");
  });

  await check("Do Not Disturb and Presenting toggle through the host and keep their state after a reload", async () => {
    assert.equal(await pressed("Do Not Disturb"), "false");
    await frame.getByRole("button", { name: "Do Not Disturb" }).click();
    await frame.waitForFunction(() => [...document.querySelectorAll("button")].find((b) => /Do Not Disturb/.test(b.textContent))?.getAttribute("aria-pressed") === "true", null, { timeout: 10000 });
    await frame.getByRole("button", { name: "Presenting" }).click();
    await frame.waitForFunction(() => [...document.querySelectorAll("button")].find((b) => /Presenting/.test(b.textContent))?.getAttribute("aria-pressed") === "true", null, { timeout: 10000 });
    await reopen();
    await frame.waitForFunction(() => [...document.querySelectorAll("button")].find((b) => /Do Not Disturb/.test(b.textContent))?.getAttribute("aria-pressed") === "true", null, { timeout: 15000 });
    assert.equal(await pressed("Presenting"), "true");
    // turn them back off so the host is left as found
    await frame.getByRole("button", { name: "Do Not Disturb" }).click();
    await frame.getByRole("button", { name: "Presenting" }).click();
    await frame.waitForFunction(() => [...document.querySelectorAll("button")].filter((b) => /Do Not Disturb|Presenting/.test(b.textContent)).every((b) => b.getAttribute("aria-pressed") === "false"), null, { timeout: 10000 });
  });

  await check("the agent mode (Read / Ask / Full) switches and persists", async () => {
    await mode("Read").click();
    await frame.waitForFunction(() => document.querySelector('[role=radio][aria-checked=true]')?.textContent?.trim() === "Read", null, { timeout: 10000 });
    await reopen();
    await frame.waitForFunction(() => document.querySelector('[role=radio][aria-checked=true]')?.textContent?.trim() === "Read", null, { timeout: 15000 });
    await mode("Full").click();
    await frame.waitForFunction(() => document.querySelector('[role=radio][aria-checked=true]')?.textContent?.trim() === "Full", null, { timeout: 10000 });
  });

  await check("the prompt box: Send is disabled while empty, enabled with text", async () => {
    const box = frame.getByPlaceholder("Send a prompt, paste a snippet, or share a URL");
    await box.waitFor();
    assert.equal(await frame.getByRole("button", { name: "Send to desktop" }).isDisabled(), true);
    await box.fill("hello from the e2e");
    assert.equal(await frame.getByRole("button", { name: "Send to desktop" }).isDisabled(), false);
    await box.fill("");
  });

  await check("sending a prompt with no Agent installed says why, and keeps the text", async () => {
    const box = frame.getByPlaceholder("Send a prompt, paste a snippet, or share a URL");
    await box.fill("hello from the e2e");
    await frame.getByRole("button", { name: "Send to desktop" }).click();
    await frame.waitForFunction(() => !/Running…/.test(document.body.textContent), null, { timeout: 20000 });
    assert.match(await body(), /No installed app provides agent\.ask\.v1/);
    assert.equal(await box.inputValue(), "hello from the e2e", "a failed send keeps the text so it is not lost");
  });

  await check("the apps picker opens and closes, and offers Follow Active App", async () => {
    await frame.getByRole("button", { name: /^Focused app/ }).click();
    await frame.getByText("Follow Active App").waitFor({ timeout: 10000 });
    await snap(page, "remote-picker");
    await frame.getByRole("button", { name: /^Focused app/ }).press("Escape");
    await frame.waitForFunction(() => !/Follow Active App/.test(document.body.textContent), null, { timeout: 8000 });
  });

  await check("Connect a phone opens the pairing dialog with scope and duration, and it closes again", async () => {
    await frame.getByRole("button", { name: "Connect a phone" }).click();
    await frame.getByText("See and control Mini from your phone, and send things to it.").waitFor({ timeout: 10000 });
    await frame.getByLabel("What this phone may do").waitFor();
    assert.match(await body(), /Connect on this network/);
    assert.match(await body(), /No ph/);
    await snap(page, "remote-pair");
    await frame.getByLabel("What this phone may do").press("Escape");
    await frame.waitForFunction(() => !/Control Mini from your phone/.test(document.body.textContent), null, { timeout: 8000 });
  });

  await check("a direct pairing link: the dialog names the way it is connected, and a phone pairs with it, is told when a code is wrong, and is told when it is disconnected", async () => {
    await frame.getByRole("button", { name: "Connect a phone" }).click();
    await frame.getByRole("button", { name: "Connect on this network" }).click();
    await frame.getByText(/Expires in/).waitFor({ timeout: 15000 });
    const info = await frame.evaluate(() => ({ link: document.querySelector('input[aria-label="Link for the phone"]').value, code: document.querySelector(".pair-code .code").textContent.trim() }));
    assert.match(await body(), /Direct link/);
    assert.match(await body(), /Works on the same Wi-Fi/);
    assert.match(info.code, /^[A-Z0-9]{4}-?[A-Z0-9]{4}$/);
    await snap(page, "remote-pair-live");
    const base = `${new URL(info.link).origin}${new URL(info.link).pathname}`;
    const phone = await t.browser.newPage({ viewport: { width: 360, height: 740 } });
    try {
      phone.setDefaultTimeout(15000);
      await phone.goto(base);
      await phone.locator('input[aria-label^="Character 1 "]').waitFor();
      assert.equal(await phone.locator(".conn-pill").count(), 0, "an unpaired phone is not shown as Offline");
      assert.match(await phone.locator(".pair-status").textContent(), /Not connected yet/);
      assert.equal(await phone.getByRole("button", { name: "Connect", exact: true }).isDisabled(), true, "Connect waits for a whole code");
      await phone.locator('input[aria-label^="Character 1 "]').click();
      await phone.keyboard.type("ZZZZZZZZ");
      const err = phone.getByRole("alert");
      await err.waitFor();
      const said = await err.textContent();
      assert.doesNotMatch(said, /failed to fetch|request failed|undefined|\bnull\b/i, `the refusal reads as words, got: ${said}`);
      assert.equal(await phone.locator(".conn-pill").count(), 0, "a refused code is not an offline phone");
      assert.equal(await phone.locator('input[aria-invalid="true"]').count(), 8, "the empty boxes are red until the next attempt starts");
      await snap(phone, "remote-phone-wrong");
      await phone.locator('input[aria-label^="Character 1 "]').click();
      await phone.keyboard.type(info.code.slice(0, 1));
      assert.equal(await phone.locator('input[aria-invalid="true"]').count(), 0, "the red clears at the first character");
      await phone.keyboard.type(info.code.slice(1));
      await phone.locator(".mobile").waitFor();
      await phone.waitForFunction(() => /Live/.test(document.querySelector(".conn-pill")?.textContent ?? ""), null, { timeout: 15000 });
      assert.equal(await phone.locator(".conn-banner").count(), 0, "no banner while the link is live");
      await snap(phone, "remote-phone-live");
      // The desktop revokes this phone; the phone says so and offers a new code instead of staying blank.
      await frame.getByRole("button", { name: /^Revoke / }).first().click();
      await phone.getByText(/was disconnected from Mini/).waitFor({ timeout: 30000 });
      await phone.locator('input[aria-label^="Character 1 "]').waitFor();
      await snap(phone, "remote-phone-revoked");
    } finally { await phone.close(); }
    await frame.getByRole("button", { name: "Stop sharing" }).click();
    await frame.getByRole("button", { name: "Connect on this network" }).waitFor({ timeout: 15000 });
    await frame.getByLabel("What this phone may do").press("Escape");
  });

  // Expected console line: no clipboard permission in the borrowed fake shell. No request is made for an action nobody provides (Agent is not installed).
  t.errors.splice(0, t.errors.length, ...t.errors.filter((e) => !/Permissions policy violation/i.test(e)));
} finally { await t.close(); }
done(t.errors);
