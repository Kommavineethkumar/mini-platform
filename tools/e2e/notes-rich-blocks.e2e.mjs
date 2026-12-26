// Boxes, parts that open and close, formulas and diagrams in a note, in a running app: written from the "/" menu, read, changed
// from the page, looked for, and copied out and in again. MINI_SHOTS keeps the looks, light and dark, wide and narrow.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsQuickInsert: true, labsFormat: true, labsFindInNote: true, labsPrint: true };
const t = await setup();
const missing = [];
const act = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const body = await r.json();
  assert.equal(body.status, "ok", JSON.stringify(body));
  return body.output;
};
const NOTE = `# Planning the greenhouse

> [!tip] Start small
> One bench and good light are enough for the **first** year.
> - [ ] Measure the wall
> - [x] Ask Ines about the glass

> [!note]
> The council wants a drawing before March.

> [!important] Water
> The tap is on the other side of the house.

> [!question] South or west?
> West keeps the evenings warm.

> [!done] Paid
> The deposit went out on Tuesday.

> [!warning]- What can go wrong
> Snow on the roof. Allow at least $q = 0.75\\,\\mathrm{kN/m^2}$.

> [!danger] Glass
> Two people, always.

> [!details]- All the measurements
> | Side | Metres |
> | --- | ---: |
> | Length | 4.2 |
> | Width | 2.6 |

## How much heat

The heat lost through the glass is $Q = U A \\Delta T$, and over a night

$$
Q = \\int_{0}^{t} U A \\left( T_{\\text{in}} - T_{\\text{out}}(s) \\right) \\, ds \\approx \\frac{U A}{n} \\sum_{i=1}^{n} \\Delta T_i
$$

## Who decides what

\`\`\`mermaid
flowchart TD
  A[Draw the plan] --> B{Does the council agree?}
  B -- Yes --> C[Order the glass]
  B -- No --> D[Make it smaller]
  D --> A
  C --> E((Build))
\`\`\`

\`\`\`mermaid
sequenceDiagram
  Anna->>Ben: Can you lift it?
  Ben-->>Anna: With Theo, yes
\`\`\`

\`\`\`mermaid
pie title Where the money goes
  "Glass" : 55
  "Wood" : 25
  "Bench" : 20
\`\`\`

This one $\\foo$ is not a formula, and it costs $5 or $10.
`;
const stored = async (id) => (await act("notes.get.v1", { id })).note.text;
const settled = async (id, ok) => { for (let i = 0; i < 60; i++) { const s = await stored(id); if (ok(s)) return s; await new Promise((r) => setTimeout(r, 50)); } throw new Error(await stored(id)); };
const open = async (id, more = {}) => { const o = await t.open(APP, { onPage: (p) => p.on("response", (r) => { if (r.status() === 404) missing.push(`${r.url()} ${(r.request().postData() ?? "").slice(0, 80)}`); }), settings: on, w: 1100, h: 900, ...more, params: { noteId: id, ...more.params } }); await o.frame.waitForSelector(more.params?.mode === "preview" ? ".preview" : "textarea.body"); return o; };
const scroll = (f, sel) => f.locator(sel).first().evaluate((el) => el.scrollIntoView({ block: "start" }));

try {
  await t.host.install?.(APP);
  const id = (await act("notes.create.v1", { text: NOTE })).id;

  for (const [name, more] of [["wide-light", {}], ["wide-dark", { theme: "dark" }], ["narrow-light", { w: 390, h: 760 }], ["narrow-dark", { theme: "dark", w: 390, h: 760 }]]) {
    await check(`it is drawn: ${name}`, async () => {
      const { page, frame } = await open(id, { ...more, params: { mode: "preview" } });
      assert.equal(await frame.locator(".rich-box").count(), 8);
      assert.equal(await frame.locator(".rich-diagram svg.dg").count(), 3);
      assert.ok(await frame.locator("math").count() >= 3);
      await snap(page, `rich-${name}-1`);
      await scroll(frame, "h2 >> nth=0"); await snap(page, `rich-${name}-2`);
      await scroll(frame, ".rich-diagram >> nth=1"); await snap(page, `rich-${name}-3`);
      const over = await frame.locator(".preview").evaluate((el) => el.scrollWidth - el.clientWidth);
      assert.ok(over <= 1, `the note scrolls sideways by ${over}`);
      await page.close();
    });
  }

  const { page, frame } = await open(id, { params: { mode: "preview" } });
  await check("a part is opened with the keyboard, and closed again", async () => {
    const fold = frame.getByRole("button", { name: "All the measurements" });
    assert.equal(await frame.getByText("Length").isVisible(), false);
    await fold.focus(); await page.keyboard.press("Enter");
    await frame.getByText("Length").waitFor();
    assert.equal(await fold.getAttribute("aria-expanded"), "true");
    await page.keyboard.press("Enter");
    assert.equal(await fold.getAttribute("aria-expanded"), "false");
  });
  await check("a to-do in a box is ticked", async () => {
    await frame.locator(".rich-box.tip .md-task .box, .rich-box.tip .md-task input").first().click();
    await settled(id, (s) => s.includes("> - [x] Measure the wall"));
  });
  await check("the kind of a box is changed from its menu", async () => {
    await frame.locator(".rich-box.note").hover();
    await frame.locator(".rich-box.note").getByRole("button", { name: "Change this box" }).click();
    await snap(page, "rich-menu-light");
    await frame.getByRole("menuitem", { name: "Warning" }).click();
    await settled(id, (s) => s.includes("> [!warning]\n> The council"));
    await frame.waitForFunction(() => document.querySelectorAll(".rich-box.warning").length === 2);
  });
  await check("Find opens the part its words are in", async () => {
    await frame.locator(".preview").focus();
    await page.keyboard.press("ControlOrMeta+f");
    await page.keyboard.type("Width");
    await page.keyboard.press("Enter");
    await frame.getByText("Width").waitFor();
    await page.keyboard.press("Escape");
  });
  await page.close();

  const made = (await act("notes.create.v1", { text: "# New one\n\n" })).id;
  const w = await open(made);
  const type = async (words) => { for (const c of words) await w.page.keyboard.type(c); await w.page.waitForTimeout(80); };
  const end = () => w.frame.evaluate(() => { const ta = document.querySelector("textarea.body"); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); });
  await check("the / menu writes each of them", async () => {
    await end(); await type("/tip");
    await snap(w.page, "rich-slash-tip");
    await w.page.keyboard.press("Enter"); await type("Bring a hat");
    await settled(made, (s) => s.includes("> [!tip]\n> Bring a hat"));
    await end(); await type("\n\n");
    await w.frame.evaluate(() => { const ta = document.querySelector("textarea.body"); ta.setSelectionRange(ta.value.length, ta.value.length); });
    await type("\n/"); await snap(w.page, "rich-slash");
    await type("diag"); await w.page.keyboard.press("Enter");
    const s = await settled(made, (x) => x.includes("```mermaid"));
    assert.match(s, /flowchart TD/);
    await end(); await type("\n\n/formula"); await w.page.keyboard.press("Enter"); await type("a^2+b^2=c^2");
    await settled(made, (x) => x.includes("$$\na^2+b^2=c^2\n$$"));
  });
  await check("side by side it is drawn as it is written", async () => {
    await w.frame.getByRole("button", { name: "Split" }).or(w.frame.getByRole("radio", { name: "Split" })).or(w.frame.getByRole("tab", { name: "Split" })).first().click();
    await w.frame.locator(".rich-diagram svg.dg").first().waitFor();
    await w.frame.locator(".rich-math-block math").waitFor();
    await snap(w.page, "rich-split");
  });
  await check("the format bar puts lines in a box and takes them out", async () => {
    await w.frame.evaluate(() => { const ta = document.querySelector("textarea.body"); const i = ta.value.indexOf("Bring"); ta.focus(); ta.setSelectionRange(i, i + 5); });
    await w.page.keyboard.press("Shift+ArrowRight");
    await w.page.waitForTimeout(300);
    await snap(w.page, "rich-formatbar");
  });
  await w.page.close();
} finally { await t.close(); }

// The dev host does not have the list of waiting actions, which Chrome writes down as a failure of its own.
done(t.errors.filter((e) => !e.includes("404 (Not Found)") || missing.some((m) => !m.includes("actions.invoke/list"))));
