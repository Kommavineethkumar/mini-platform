// "Ask a table in a note" (labs, Notes `labsTableAsk`) against the real built package and host: nothing fetched while it is off
// or no table is on screen, sorting and the total, a question and the rows behind a figure, keeping the answer with one Undo in
// Split and in Preview, the saved text, the keyboard, dark and 320 px.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsTableAsk: true };
const t = await setup();
const act = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const body = await r.json();
  assert.equal(body.status, "ok", JSON.stringify(body));
  return body.output;
};
const NOTE = `# Spring open studio

Maya looks after the guest list, Theo the lights.

| Item | Who | Paid | Cost |
| --- | --- | --- | --- |
| Bread and coffee | Theo | Yes | 140 |
| Printed maps | Maya | Yes | 60 |
| **Lanterns** | Ines | No | 215.50 |
| Soup for helpers | Maya | No | 85 |
| [Extension leads](https://example.com/leads) | Theo | Yes | 48 |

Paid from the studio account, receipts to Ines.
`;
const KEPT = /\| \[Extension leads\]\(https:\/\/example\.com\/leads\) \| Theo \| Yes \| 48 \|\n\nCost added up for each Who: \*\*548\.50\*\* in all, from all 5 rows\. Worked out on \d+ \w+ \d{4}\.\n\n\| Who \| Cost added up \|\n\| --- \| ---: \|\n\| Ines \| 215\.50 \|\n\| Theo \| 188\.00 \|\n\| Maya \| 145\.00 \|\n\| All together \| 548\.50 \|\n\nPaid from/;
const items = (frame) => frame.locator(".tc").first().locator("tbody tr td:first-child").allTextContents();
const heading = (frame, name) => frame.locator(".tc thead").getByRole("button", { name, exact: true });
const mode = (frame, name) => frame.locator(".mini-seg").getByText(name, { exact: true }).click();
const ask = async ({ page, frame }, words) => { await frame.getByRole("button", { name: "Ask about this table" }).click(); await page.keyboard.type(words); await page.keyboard.press("Enter"); await frame.locator(".tb-big").waitFor(); };

try {
  await t.host.install?.(APP);
  const { id } = await act("notes.create.v1", { text: NOTE });
  const plain = await act("notes.create.v1", { text: "# No table here\n\nOnly words." });
  const saved = async () => (await act("notes.list.v1", {})).notes.find((n) => n.id === id)?.text;
  const open = async (opts = {}) => { const fetched = []; const v = await t.open(APP, { params: { noteId: id }, settings: on, w: 1100, h: 760, onPage: (p) => p.on("request", (r) => { if (/TableCard/.test(r.url())) fetched.push(r.url()); }), ...opts }); await v.frame.waitForSelector("textarea.body, .preview"); return { ...v, fetched }; };

  await check("off, or on with no table in sight: nothing is fetched and a table is drawn as before", async () => {
    const off = await open({ settings: {} });
    await mode(off.frame, "Preview"); await off.frame.locator(".md-table").waitFor(); await off.page.waitForTimeout(300);
    assert.deepEqual([await off.frame.locator(".tc").count(), off.fetched], [0, []]);
    await off.page.close();
    const none = await open({ params: { noteId: plain.id } });
    await mode(none.frame, "Preview"); await none.page.waitForTimeout(300);
    assert.deepEqual(none.fetched, []);
    await none.page.close();
  });

  const v = await open(), { page, frame } = v;
  await check("a heading sorts, twice the other way, a third time as the note has it; the total stays", async () => {
    await mode(frame, "Preview");
    assert.match(await frame.locator(".tc tfoot").textContent(), /Total\s*548\.50/);
    const was = await items(frame);
    await heading(frame, "Cost").click();
    assert.deepEqual((await items(frame)).slice(0, 2), ["Extension leads", "Printed maps"]);
    await heading(frame, "Cost").click();
    assert.equal((await items(frame))[0], "Lanterns");
    await snap(page, "tableask-sorted");
    await heading(frame, "Cost").click();
    assert.deepEqual(await items(frame), was);
  });
  await check("a question is answered under the table, and a figure shows its rows", async () => {
    await ask(v, "cost for each who");
    await frame.getByRole("button", { name: "Maya: 145.00, 2 rows" }).click();
    assert.deepEqual(await frame.locator(".tc tr.lit td:first-child").allTextContents(), ["Printed maps", "Soup for helpers"]);
    await snap(page, "tableask-answer");
    assert.equal(await saved(), NOTE);
  });
  await check("the answer is kept under the table in one step, saved, and taken back", async () => {
    await frame.getByRole("button", { name: "Keep this answer in the note" }).click();
    await frame.locator(".foot").getByText("Saved").waitFor();
    assert.match(await saved(), KEPT);
    await snap(page, "tableask-kept");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(1200);
    assert.equal(await saved(), NOTE);
  });
  await check("in Split the text box's own Undo has the step", async () => {
    await mode(frame, "Split"); await ask(v, "cost for each who");
    await frame.getByRole("button", { name: "Keep this answer in the note" }).click();
    assert.match(await frame.locator("textarea.body").inputValue(), KEPT);
    await frame.locator("textarea.body").focus();
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await frame.locator("textarea.body").inputValue(), NOTE);
  });
  await check("Escape clears the question, then closes the field and goes back to where it was opened", async () => {
    await mode(frame, "Preview"); await ask(v, "total cost");
    await page.keyboard.press("Escape");
    assert.equal(await frame.locator(".tb-big").count(), 0);
    await page.keyboard.press("Escape");
    await frame.locator(".tc-panel").waitFor({ state: "detached" });
    await page.waitForTimeout(50);
    assert.equal(await frame.evaluate(() => document.activeElement?.textContent), "Ask about this table");
  });
  await page.close();

  await check("dark, and 320 px wide", async () => {
    for (const [theme, w, h] of [["dark", 1100, 760], ["light", 320, 640], ["dark", 320, 640]]) {
      const n = await open({ theme, w, h });
      await mode(n.frame, "Preview"); await ask(n, "cost for each who where paid is no");
      assert.ok(await n.frame.evaluate(() => { const p = document.querySelector(".tc-panel"), v = document.querySelector(".preview"); return p.scrollWidth <= p.clientWidth + 1 && v.scrollWidth <= v.clientWidth + 1; }), "nothing slides sideways but the table");
      await snap(n.page, `tableask-${theme}-${w}`); await n.page.close();
    }
  });
} finally { await t.close(); }
done(t.errors);
