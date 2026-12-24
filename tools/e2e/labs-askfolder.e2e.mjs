// End-to-end check of Files' lab "Ask this folder" (`labsAskFolder`) against the real Mini host: real worker, real folder on disk.
// There is no model here, so the Agent's reply is a stand-in put into the frame; everything else is real.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files";
try {
  assert.ok(t.host.install, "labs-askfolder.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const put = (p, body) => { const file = join(t.host.workspace, p); mkdirSync(join(file, ".."), { recursive: true }); writeFileSync(file, body); };
  put("Shop/Lease notes.md", "# 14 Harbour Street\n\n## Rent and deposit\n\nThe rent is 1,450 a month.\n\n## Ending the lease\n\nThe lease runs until 31 March 2028. We can end it early if we write six months before.\n");
  put("Shop/Letter to the landlord.md", "Dear Marta,\n\nWe would like a break in the lease after the first year.\n");
  put("Shop/Invoices.csv", "Invoice,Client,Amount,Due\n2041,Harbour cafe,310,2026-05-12\n2042,North bakery,145,2026-05-20\n");
  put("Shop/Signed lease.pdf", "%PDF-1.4");
  const open = async (opts = {}) => {
    const v = await t.open(APP, { w: 1100, h: 760, settings: { labsAskFolder: true, labsPreviews: true }, ...opts });
    await v.frame.locator(".file-row", { hasText: "Shop" }).click();
    await v.frame.locator(".file-row", { hasText: "Lease notes.md" }).waitFor();
    await v.frame.getByRole("button", { name: "More", exact: true }).click();
    return v;
  };
  const panel = (f) => f.getByRole("region", { name: "Ask this folder" });

  await check("switch off: no row in the menu", async () => {
    const { page, frame } = await open({ settings: {} });
    await frame.getByRole("menuitem", { name: "Open Trash" }).waitFor();
    assert.equal(await frame.getByRole("menuitem", { name: "Ask this folder…" }).count(), 0);
    await page.close();
  });

  for (const [theme, w] of [["light", 1100], ["dark", 1100], ["light", 360]]) {
    await check(`a question, its passages, an answer and a source: ${theme}, ${w} px`, async () => {
      const { page, frame } = await open({ theme, w });
      await frame.getByRole("menuitem", { name: "Ask this folder…" }).click();
      await frame.evaluate(() => {
        const real = window.fetch;
        window.asked = [];
        window.fetch = (url, init) => {
          const body = typeof init?.body === "string" ? init.body : "";
          if (!String(url).includes("/actions/invoke") || !body.includes('"agent.ask.v1"')) return real(url, init);
          window.asked.push(JSON.parse(body));
          return Promise.resolve(new Response(JSON.stringify({ status: "ok", invocation: "inv", output: { text: "Yes, if you write six months before [1]. It also says more [9].", status: "done", steps: 0, conversationId: "c1" } }), { headers: { "content-type": "application/json" } }));
        };
      });
      await panel(frame).getByRole("textbox").fill("Can we end the lease early?");
      await page.keyboard.press("Enter");
      await panel(frame).getByText("Where your files talk about this").waitFor();
      assert.equal(await panel(frame).locator(".ask-source strong").first().textContent(), "Lease notes.md");
      assert.equal(await frame.evaluate(() => window.asked.length), 0, "nothing is sent by looking");
      await snap(page, `ask-found-${theme}-${w}`);
      await page.keyboard.press("Enter");
      await panel(frame).locator(".ask-answer").waitFor();
      const { action, input } = await frame.evaluate(() => window.asked[0]);
      assert.equal(action, "agent.ask.v1");
      assert.deepEqual({ ...input, prompt: "" }, { prompt: "", mode: "read", dryRun: true, maxSteps: 1 });
      assert.equal(await panel(frame).locator(".ask-cite").count(), 1, "a source that was not sent is dropped");
      await snap(page, `ask-answer-${theme}-${w}`);
      await panel(frame).locator(".ask-cite").click();
      await frame.getByRole("heading", { name: "Ending the lease" }).waitFor();
      await frame.waitForFunction(() => !globalThis.CSS?.highlights || CSS.highlights.has("ask-here"));
      await snap(page, `ask-source-${theme}-${w}`);
      await page.close();
    });
  }
} finally { await t.close(); }
done(t.errors);
