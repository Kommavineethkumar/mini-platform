// End-to-end check of Vault against the real host: real built package (packages/.local/dev.mini.vault.minipkg), real worker.js,
// sandboxed iframe, the host's real encrypted vault (items, TOTP codes, lock/unlock), driven the way a person uses the UI.
//
// Keychain: the host's keyring uses the OS keychain by default. This script sets MINI_KEYSTORE=keyfile (the host's own test
// override: the key lives in the throwaway profile folder) and MINI_VAULT_KEYCHAIN=0 (no legacy macOS keychain migration), and
// points MINI_HOME / MINI_LOG_DIR at a temp folder, so the user's real keychain and profile are never read or written.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const scratch = mkdtempSync(join(tmpdir(), "mini-vault-e2e-"));
process.env.MINI_KEYSTORE = "keyfile";
process.env.MINI_VAULT_KEYCHAIN = "0";
process.env.MINI_HOME = join(scratch, "home");
process.env.MINI_LOG_DIR = join(scratch, "logs");

const SECRET = "JBSWY3DPEHPK3PXP"; // a well-known Base32 test secret
const base32 = (s) => { let bits = ""; for (const c of s) bits += "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0"); return Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2))); };
/** RFC 6238 (HMAC-SHA1) codes for the time steps around now; the host may be a step ahead or behind the script. */
const totpAround = (digits) => [-1, 0, 1].map((d) => {
  const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + d));
  const h = createHmac("sha1", base32(SECRET)).update(buf).digest(); const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 10 ** digits).padStart(digits, "0");
});

const t = await setup();
const api = async (method, path, body) => {
  const r = await fetch(`${t.host.url}${path}`, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, json };
};
// The first-party Vault manages its own items without a `credential` request (CONTRACT § 3). This needs a host binary
// built with that rule (rebuild after the change) and the real package `packages/.local/dev.mini.vault.minipkg`, which the host
// treats as first party because its hash is baked into the binary. Nobody plays the person here: the watcher below only
// records any request that appears, and the checks fail the moment one does. A host without the rule holds the app's
// first call waiting for an answer that never comes, which fails the first check instead of hanging.
const asked = [];
let approving = true;
const approver = (async () => {
  while (approving) {
    try {
      const pending = await api("GET", "/api/v1/requests?status=pending");
      for (const r of Array.isArray(pending.json) ? pending.json : []) asked.push(r.action ?? r.kind);
    } catch {
      // Between ticks or closing; try again on the next tick.
    }
    await new Promise((res) => setTimeout(res, 150));
  }
})();
// Waits for the selector, and rejects at once when the host raised an approval request in the meantime.
const waitUnlessAsked = async (frame, selector, timeout) => {
  let watching = true;
  const raised = (async () => {
    while (watching) {
      if (asked.length > 0) throw new Error(`the host raised an approval request for the Vault's own call: ${asked.join(", ")}`);
      await new Promise((res) => setTimeout(res, 100));
    }
  })();
  try {
    await Promise.race([frame.waitForSelector(selector, { timeout }), raised]);
  } finally {
    watching = false;
    await raised.catch(() => {});
  }
};
// The host's lock/unlock event is not one an app can hear, so the app re-reads the vault when the person comes back to it.
const comeBack = async (page) => {
  await page.evaluate(() => window.__shell.send({ type: "visibility", visible: false }));
  await page.evaluate(() => window.__shell.send({ type: "visibility", visible: true }));
};
const rows = (frame) => frame.locator(".item-row");
const names = (frame) => rows(frame).locator("strong").allTextContents();
// A form label also holds its helper text or inline button ("Use generated · Excellent"), so match its first words.
const field = (frame, label) => label === "Generated secret"
  ? frame.getByLabel(label, { exact: true })
  : frame.locator("label.field").filter({ hasText: new RegExp(`^${label}`) }).locator("input, textarea").first();
const newItem = async (frame, kind) => {
  await frame.getByRole("button", { name: "New item" }).first().click();
  await frame.waitForSelector(".create-card");
  if (kind !== "Login") await frame.getByRole("group", { name: "Item type" }).getByRole("button", { name: kind, exact: true }).click();
};
/** A login's name, 2FA key and notes are folded away under More details. */
const moreDetails = async (frame) => {
  await frame.getByRole("button", { name: /^More details/ }).click();
  await frame.getByText("The key or link from the site's 2FA setup page.").waitFor();
};
/** The password generator is folded away until the person opens it. */
const openGenerator = async (frame) => {
  const head = frame.getByRole("button", { name: /^Password generator/ });
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
  await frame.getByLabel("Generated secret", { exact: true }).waitFor();
};

try {
  // No approval comes first: the first-party Vault opens with no request raised and no waiting panel.
  const first = await t.open("dev.mini.vault", { slot: "full-page", w: 1100, h: 760 });
  let { page, frame } = first;
  await check("the Vault opens without waiting for an approval in Mini", async () => {
    await waitUnlessAsked(frame, "text=Vault unlocked", 15000);
    assert.equal(await frame.locator("text=Waiting for your approval in Mini").count(), 0);
    assert.equal(await frame.getByRole("button", { name: "Try again" }).count(), 0);
    assert.equal(asked.length, 0, `approval requests raised: ${asked.join(", ")}`);
  });

  await check("a fresh vault is unlocked, empty, invites a first item, and the generator has a secret ready", async () => {
    await frame.waitForSelector("text=Vault unlocked", { timeout: 15000 });
    await frame.waitForSelector("text=Keep your passwords here");
    assert.equal(await rows(frame).count(), 0);
    assert.equal(await frame.getByRole("button", { name: "New item" }).first().isDisabled(), false);
    await openGenerator(frame);
    assert.equal((await field(frame, "Generated secret").inputValue()).length > 0, true);
    await snap(page, "vault-empty-light");
  });

  await check("form validation: required fields stop an empty login from being saved", async () => {
    await newItem(frame, "Login");
    await frame.click('button:has-text("Save item")');
    assert.equal(await frame.locator(".create-card").count(), 1, "form closed on an empty submit");
    assert.equal(await rows(frame).count(), 0);
    await frame.click('button[aria-label="Close new item form"]');
    await frame.waitForSelector(".create-card", { state: "detached" });
  });

  await check("create a login with a 2FA secret: it appears in the list and opens in detail", async () => {
    await newItem(frame, "Login");
    await field(frame, "Site").fill("https://github.com");
    await field(frame, "Username").fill("octocat");
    await field(frame, "Password").fill("hunter2-correct-horse");
    await moreDetails(frame);
    await field(frame, "Name").fill("GitHub");
    await frame.locator('input[placeholder*="Base32"]').fill(SECRET);
    await frame.click('button:has-text("Save item")');
    await frame.waitForSelector(".detail-title:has-text('GitHub')");
    assert.deepEqual(await names(frame), ["GitHub"]);
    assert.match(await frame.locator(".detail").textContent(), /octocat/);
    assert.equal(await frame.locator(".detail").getByText("2FA", { exact: true }).count() > 0, true);
    await snap(page, "vault-detail-light");
  });

  await check("the secret is never drawn in the detail (masked, 'Protected')", async () => {
    const text = await frame.locator("body").textContent();
    assert.ok(!text.includes("hunter2-correct-horse"), "password leaked into the page");
    assert.ok(!text.includes(SECRET), "TOTP secret leaked into the page");
  });

  await check("create an API key and a secure note", async () => {
    await newItem(frame, "API key");
    await field(frame, "Name").fill("OpenAI prod");
    await field(frame, "Provider").fill("OpenAI");
    await field(frame, "API key").fill("sk-test-1234567890");
    await frame.click('button:has-text("Save item")');
    await frame.waitForSelector(".detail-title:has-text('OpenAI prod')");
    await newItem(frame, "Secure note");
    await field(frame, "Name").fill("Wifi");
    await field(frame, "Secure note").fill("router password is in the drawer");
    await frame.click('button:has-text("Save item")');
    await frame.waitForSelector(".detail-title:has-text('Wifi')");
    await frame.waitForFunction(() => document.querySelectorAll(".item-row").length === 3);
    assert.deepEqual((await names(frame)).sort(), ["GitHub", "OpenAI prod", "Wifi"]);
  });

  await check("filters: Logins / API keys / Secure notes / 2FA each show the right items", async () => {
    const expect = { Logins: ["GitHub"], "API keys": ["OpenAI prod"], "Secure notes": ["Wifi"], "2FA": ["GitHub"] };
    // A chip says its name and how many items it holds.
    const chip = (label) => frame.getByRole("group", { name: "Filter vault items" }).getByRole("button", { name: new RegExp(`^${label}`) });
    for (const [label, want] of Object.entries(expect)) {
      await chip(label).click();
      await frame.waitForFunction((n) => document.querySelectorAll(".item-row").length === n, want.length);
      assert.deepEqual(await names(frame), want, label);
    }
    await chip("All").click();
    await frame.waitForFunction(() => document.querySelectorAll(".item-row").length === 3);
  });

  await check("search narrows by name, site and username; a miss shows the no-matches state; clearing restores", async () => {
    const search = frame.locator("input[type=search]");
    for (const [q, want] of [["open", ["OpenAI prod"]], ["github.com", ["GitHub"]], ["OCTO", ["GitHub"]]]) {
      await search.fill(q);
      await frame.waitForFunction((n) => document.querySelectorAll(".item-row").length === n, want.length);
      assert.deepEqual(await names(frame), want, q);
    }
    await search.fill("zzzz-nothing");
    await frame.waitForSelector("text=Nothing matches “zzzz-nothing”");
    await search.fill("");
    await frame.waitForFunction(() => document.querySelectorAll(".item-row").length === 3);
  });

  await check("live 2FA code matches an independent RFC 6238 computation, formatted, with a countdown", async () => {
    await frame.click('.item-row:has-text("GitHub")');
    await frame.getByRole("button", { name: "Show 2FA code" }).click();
    await frame.waitForSelector(".totp-code:not(:empty)");
    const shown = (await frame.locator(".totp-code").textContent()).replace(/\s/g, "");
    assert.match(shown, /^\d{6,8}$/);
    assert.ok(totpAround(shown.length).includes(shown), `host code ${shown} not in ${totpAround(shown.length)}`);
    assert.match(await frame.locator(".totp-card").textContent(), /\d+\s*s/i);
    await snap(page, "vault-totp-light");
  });

  await check("copy 2FA code gives feedback", async () => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => undefined);
    await frame.getByRole("button", { name: "Copy 2FA code" }).click();
    await frame.waitForSelector('button[aria-label="Copied"]', { timeout: 4000 });
  });

  await check("delete asks first: Cancel keeps the item, Undo brings it back after Confirm, and Delete now removes it", async () => {
    await frame.click('.item-row:has-text("Wifi")');
    await frame.getByRole("button", { name: "Delete", exact: true }).click();
    await frame.waitForSelector("text=Delete this item permanently?");
    await frame.click('button:has-text("Cancel")');
    assert.equal(await rows(frame).count(), 3);
    await frame.getByRole("button", { name: "Delete", exact: true }).click();
    await frame.click('button:has-text("Confirm delete")');
    const waits = frame.getByRole("group", { name: "Deleting Wifi" });
    await waits.getByRole("button", { name: "Undo" }).click();
    await frame.waitForFunction(() => document.querySelectorAll(".item-row").length === 3);
    await frame.getByRole("button", { name: "Delete", exact: true }).click();
    await frame.click('button:has-text("Confirm delete")');
    await waits.getByRole("button", { name: "Delete now" }).click();
    await waits.waitFor({ state: "detached" });
    await frame.waitForFunction(() => document.querySelectorAll(".item-row").length === 2);
    assert.deepEqual((await names(frame)).sort(), ["GitHub", "OpenAI prod"]);
  });

  await check("an invalid 2FA secret is refused with a visible message", async () => {
    await newItem(frame, "Login");
    await field(frame, "Site").fill("https://example.org");
    await field(frame, "Username").fill("me");
    await field(frame, "Password").fill("pw");
    // Leaving a weak password says so above the button being pressed, which must not take the press away.
    await moreDetails(frame);
    await frame.getByText(/^Easy to guess: /).waitFor();
    await field(frame, "Name").fill("Broken 2FA");
    await frame.locator('input[placeholder*="Base32"]').fill("!!!not base32!!!");
    await frame.click('button:has-text("Save item")');
    await frame.waitForSelector(".create-card .error[role=alert]", { timeout: 6000 });
    assert.equal((await frame.locator(".error").textContent()).trim().length > 0, true);
    assert.equal(await rows(frame).count(), 2, "an invalid item was stored");
    await snap(page, "vault-form-error-light");
  });

  await check("after a refused save the form keeps what the person typed, and closing it asks first", async () => {
    assert.equal(await field(frame, "Name").inputValue(), "Broken 2FA");
    assert.equal(await field(frame, "Site").inputValue(), "https://example.org");
    await frame.click('button[aria-label="Close new item form"]');
    await frame.getByRole("group", { name: "What you typed is not saved" }).getByRole("button", { name: "Discard it" }).click();
    await frame.waitForSelector(".create-card", { state: "detached" });
  });

  await check("items persist across a reload of the app view", async () => {
    await page.reload();
    await page.waitForSelector("#frame");
    frame = await (await page.waitForSelector("#frame")).contentFrame();
    await frame.waitForSelector(".item-row");
    assert.deepEqual((await names(frame)).sort(), ["GitHub", "OpenAI prod"]);
  });

  await check("the vault holds the same items the host reports (metadata only, no secrets)", async () => {
    const r = await api("GET", "/api/v1/vault/items");
    assert.equal(r.status, 200);
    const list = Array.isArray(r.json) ? r.json : r.json.items;
    // Mini's own two, which open the personal workspace on this computer, stand apart from the person's (apps/vault/src/minis.ts).
    const own = list.filter((i) => i.kind !== "portal_token" && i.username !== "owner@personal.mini");
    assert.deepEqual(own.map((i) => i.name).sort(), ["GitHub", "OpenAI prod"]);
    assert.ok(!JSON.stringify(list).includes("hunter2"), "list leaked a password");
    assert.ok(!JSON.stringify(list).includes("sk-test"), "list leaked an API key");
  });

  await check("locking the vault in the host locks the app live; unlocking brings the items back", async () => {
    assert.equal((await api("POST", "/api/v1/vault/lock")).status, 200);
    await comeBack(page);
    await frame.waitForSelector("text=Your vault is locked", { timeout: 8000 });
    assert.equal(await rows(frame).count(), 0);
    assert.equal(await frame.getByRole("button", { name: "New item" }).count(), 0, "a locked vault offers a new item");
    await snap(page, "vault-locked-light");
    assert.equal((await api("POST", "/api/v1/vault/unlock", {})).status, 200);
    await comeBack(page);
    await frame.waitForSelector("text=Vault unlocked", { timeout: 8000 });
    await frame.waitForFunction(() => document.querySelectorAll(".item-row").length === 2);
  });

  await check("the status widget action reports locked/count and never names an item", async () => {
    const call = () => api("POST", "/api/v1/actions/invoke", { action: "vault.widget.status.v1", input: {} });
    let r = await call();
    assert.equal(r.json.status, "ok", JSON.stringify(r.json));
    assert.equal(r.json.output.value, 2);
    assert.equal(r.json.output.caption, "Unlocked");
    assert.ok(!/GitHub|OpenAI|octocat/.test(JSON.stringify(r.json)));
    await api("POST", "/api/v1/vault/lock");
    r = await call();
    assert.equal(r.json.output.value, "Locked");
    await api("POST", "/api/v1/vault/unlock", {});
  });

  await check("items survive a host restart (encrypted file + keyfile keystore)", async () => {
    await page.close();
    await t.host.restart();
    ({ page, frame } = await t.open("dev.mini.vault", { slot: "full-page", w: 1100, h: 760, fresh: true }));
    await frame.waitForSelector("text=Vault unlocked", { timeout: 15000 });
    await frame.waitForFunction(() => document.querySelectorAll(".item-row").length === 2);
    assert.deepEqual((await names(frame)).sort(), ["GitHub", "OpenAI prod"]);
  });

  await check("password generator: length, character groups, reveal/hide, regenerate", async () => {
    await openGenerator(frame);
    const secret = field(frame, "Generated secret");
    assert.match(await secret.inputValue(), /^[•*]+$/, "the secret starts hidden");
    await frame.click('button[aria-label="Reveal generated secret"]');
    const first = await secret.inputValue();
    assert.equal(first.length, 20);
    await frame.click('button[title="Generate again"]');
    assert.notEqual(await secret.inputValue(), first);
    await frame.locator("input[type=range]").fill("32");
    await frame.click('button[aria-label="Reveal generated secret"]');
    await frame.waitForFunction(() => document.querySelector('input[aria-label="Generated secret"]')?.value.length === 32);
    await frame.getByRole("button", { name: /^Characters/ }).click();
    for (const group of ["A–Z", "0–9", "Symbols"]) await frame.locator(".checks label").filter({ hasText: new RegExp(`^${group}$`) }).click();
    assert.equal(await frame.locator(".checks input[type=checkbox]").first().isDisabled(), true, "the last character group can be unchecked");
    await frame.click('button[aria-label="Reveal generated secret"]');
    assert.match(await secret.inputValue(), /^[a-z]{32}$/);
    await frame.click('button[aria-label="Hide generated secret"]');
    assert.match(await secret.inputValue(), /^[•*]+$/);
  });

  await check("passphrase mode: words joined by dashes, strength badge shown", async () => {
    await frame.click('.segments button:has-text("Passphrase")');
    await frame.click('button[aria-label="Reveal generated secret"]');
    assert.match(await field(frame, "Generated secret").inputValue(), /^([a-z]+-){5}[a-z]+$/);
    assert.equal(await frame.locator(".strength .mini-chip").count(), 1);
    await snap(page, "vault-passphrase-light");
  });
  await check("the host never asked for approval for any of the Vault's own calls in the whole run", async () => {
    assert.deepEqual(asked, [], "a vault approval request was raised for the first-party Vault");
  });
} finally {
  approving = false;
  await approver;
  await t.close();
  rmSync(scratch, { recursive: true, force: true });
}
// Expected, not faults: the fake dev shell's iframe has no clipboard permission (the app falls back to a selection
// copy; the real shell allows it), and the refused-2FA check and the locked-vault checks make the host answer 400 and 403 on purpose.
done(t.errors.filter((e) => !/Permissions policy violation: The Clipboard API|status of (400|403)/.test(String(e))));
