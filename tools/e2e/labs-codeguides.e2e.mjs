// Editor, Labs "See how code is nested" (`labsGuides`): guides, the names on top and stray white space, in a real browser, and
// how smooth a file of 20,000 lines stays with it.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const ws = t.host.workspace, APP = "dev.mini.editor", on = { labsGuides: true, stickyLines: false }; // the names on top stand where the lines themselves are not kept there ("Keep what you are inside of at the top")
mkdirSync(join(ws, "src"));
const method = (n) => `
    def visit_${n}(self, shift, limit=${n}):
        total = 0
        for day in shift.days:
            if day.open:
                for hour in day.hours:
                    if hour.busy:
                        total += hour.people
                    else:
                        total += 1
            elif day.note:
                self.notes.append(day.note)
        return min(total, limit)
`;
writeFileSync(join(ws, "src/rota.py"), `"""The rota."""


class Rota:
    """Who stands where."""

    def __init__(self):
        self.notes = []
${Array.from({ length: 6 }, (_, i) => method(i + 1)).join("")}

def main():
    print(Rota())
`);
writeFileSync(join(ws, "src/Basket.tsx"), `export function Basket({
  items,
  onPay,
}: Props) {
  const total = items.reduce((a, b) => a + b.price, 0);

  const pay = async () => {
    if (!items.length) {
      return;
    }
    for (const item of items) {
      await onPay(item);
\t  await wait(20);
    }
  };

  return (
    <section>
      <h2>Basket</h2>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <b>{item.name}</b>   
            <span>{item.price}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
`);
// 20,000 lines in one class: the names have the whole file to read back over.
let long = "class Everything:\n", lines = 1;
for (let i = 0; lines < 20_000; i++) { const m = method(i); long += m; lines += m.split("\n").length - 1; }
writeFileSync(join(ws, "src/long.py"), long);

const open = async (path, o) => {
  const { page, frame } = await t.open(APP, { w: 1100, h: 700, params: { path }, ...o });
  await frame.waitForSelector(`.tab[data-on="true"][title="${path}"]`); // not the file that was in front the last time
  await frame.waitForSelector(".cm-line span[class]");
  return { page, frame };
};
const names = (frame) => frame.evaluate(() => { const b = document.querySelector(".cm-around"); return !b || b.hidden ? null : b.textContent; });
const scrollTo = (page, frame, top) => frame.evaluate((y) => { document.querySelector(".cm-scroller").scrollTop = y; }, top).then(() => page.waitForTimeout(150));
const guided = (frame) => frame.evaluate(() => document.querySelectorAll('.cm-line[style*="--guide"]').length);
/** Milliseconds the page's own thread worked per step (its processor time, so a busy computer does not count), while `run` does `n` steps. */
const cost = async (page, frame, n, run) => {
  const cdp = await page.context().newCDPSession(frame).catch(() => page.context().newCDPSession(page));
  await cdp.send("Performance.enable", { timeDomain: "threadTicks" });
  const now = async () => (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "TaskDuration").value * 1000;
  const from = await now();
  await run();
  const ms = Math.round(((await now()) - from) / n * 100) / 100;
  await cdp.detach();
  return ms;
};
const scroll = (frame) => frame.evaluate(async () => {
  const s = document.querySelector(".cm-scroller");
  for (let i = 0; i < 120; i++) {
    s.scrollTop = (s.scrollHeight - s.clientHeight) * ((i % 40) / 40) + i * 37;
    await new Promise((r) => { requestAnimationFrame(() => { requestAnimationFrame(r); }); });
  }
});

try {
  await check("switch off: no guides, no names, nothing fetched for it", async () => {
    const { page, frame } = await open("src/rota.py", { fresh: true });
    await scrollTo(page, frame, 400);
    assert.equal(await guided(frame), 0);
    assert.equal(await frame.locator(".cm-around").count(), 0);
    assert.equal(await frame.evaluate(() => performance.getEntriesByType("resource").some((r) => /guidesField/.test(r.name))), false);
    await page.close();
  });

  const { page, frame } = await open("src/rota.py", { settings: on });
  await check("guides at each step, the caret's block stronger, on the text's own columns", async () => {
    await frame.waitForSelector('.cm-line[style*="--guide"]');
    assert.equal(await names(frame), null, "nothing on top at the start of the file");
    await frame.click('.cm-line:has-text("if day.open")');
    await page.waitForTimeout(150);
    assert.ok(await frame.locator('.cm-line[style*="--guide-on"]').count() >= 4);
    const off = await frame.evaluate(() => {
      const l = [...document.querySelectorAll(".cm-line")].find((x) => x.textContent.includes("total += hour.people")), r = document.createRange(), box = l.getBoundingClientRect(), node = document.createTreeWalker(l, NodeFilter.SHOW_TEXT).nextNode();
      const steps = getComputedStyle(l).backgroundPosition.split(",").map((p) => Number.parseFloat(p));
      return steps.map((x, i) => { r.setStart(node, Math.min(i * 4, node.length - 1)); r.setEnd(node, Math.min(i * 4 + 1, node.length)); return Math.abs(x - (r.getBoundingClientRect().left - box.left)); });
    });
    assert.ok(off.length === 6 && off.every((d) => d <= 1), `off by ${off}`);
    await snap(page, "guides-light");
  });

  await check("the names stay on top inside a long class, and a press goes there", async () => {
    await scrollTo(page, frame, 520);
    assert.match(await names(frame), /^Rota›visit_\d$/);
    await snap(page, "guides-names");
    const was = await names(frame);
    await frame.focus(".cm-around button:last-child");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    const line = await frame.evaluate(() => document.querySelector(".cm-activeLine")?.textContent);
    assert.ok(line.includes(was.split("›")[1]), line);
    assert.equal(await frame.evaluate(() => document.activeElement?.classList.contains("cm-content")), true);
    await page.keyboard.press("ControlOrMeta+End");
    await page.waitForTimeout(200);
    // The caret moving up is never under the names.
    await frame.click('.cm-line:has-text("print(Rota())")');
    for (let i = 0; i < 30; i++) await page.keyboard.press("ArrowUp");
    await page.waitForTimeout(150);
    const [bar, caret] = await frame.evaluate(() => [document.querySelector(".cm-around").getBoundingClientRect().bottom, document.querySelector(".cm-activeLine").getBoundingClientRect().top]);
    assert.ok(caret >= bar - 1, `caret line at ${caret}, names end at ${bar}`);
  });

  await check("as people have it, the lines themselves stay on top and the names are not said twice", async () => {
    const { page, frame } = await open("src/rota.py", { settings: { labsGuides: true }, fresh: true });
    await scrollTo(page, frame, 520);
    await frame.locator(".cm-kept-line", { hasText: "class Rota" }).waitFor();
    assert.equal(await frame.locator(".cm-around:visible").count(), 0);
    assert.ok(await guided(frame) > 0);
    await page.close();
  });

  await check("arguments over several lines, a wrapped file and the find panel", async () => {
    await frame.click('.trow[data-path="src"]').catch(() => {});
    if (!await frame.locator('.trow[data-path="src/Basket.tsx"]').count()) await frame.click('.trow[data-path="src"]');
    await frame.click('.trow[data-path="src/Basket.tsx"]');
    await frame.waitForSelector('.cm-line:has-text("Basket")');
    await page.evaluate(() => { document.querySelector("iframe").style.height = "360px"; });
    await page.waitForTimeout(300);
    await scrollTo(page, frame, 215);
    assert.equal(await names(frame), "Basket›pay");
    await frame.click('.cm-line:has-text("await wait")');
    await page.waitForTimeout(100);
    assert.equal(await frame.locator(".cm-stray-mixed").count(), 1);
    await snap(page, "guides-stray");
    await page.keyboard.press("ControlOrMeta+f");
    await page.waitForTimeout(250);
    const [panel, bar] = await frame.evaluate(() => [document.querySelector(".cm-panels-top").getBoundingClientRect().bottom, document.querySelector(".cm-around").getBoundingClientRect().top]);
    assert.ok(Math.abs(panel - bar) <= 1.5, `the names start at ${bar}, the panel ends at ${panel}`);
    await snap(page, "guides-find");
    await page.keyboard.press("Escape");
    await page.evaluate(() => { document.querySelector("iframe").style.height = ""; });
    await page.evaluate(() => { document.querySelector("iframe").style.width = "420px"; });
    await page.waitForTimeout(300);
    await scrollTo(page, frame, 200);
    await snap(page, "guides-narrow");
    await page.close();
  });

  await check("dark, and wrapped lines", async () => {
    const { page, frame } = await open("src/rota.py", { settings: { ...on, wrapLines: true }, theme: "dark" });
    await frame.waitForSelector('.cm-line[style*="--guide"]');
    await scrollTo(page, frame, 520);
    await frame.click('.cm-line:has-text("if hour.busy")');
    await page.waitForTimeout(200);
    await snap(page, "guides-dark");
    await page.close();
  });

  await check("20,000 lines in one class scroll and type as smoothly as without it", async () => {
    const run = async (settings) => {
      const { page, frame } = await open("src/long.py", { settings });
      await page.waitForTimeout(1500);
      const step = await cost(page, frame, 120, () => scroll(frame));
      await frame.evaluate(() => { const c = document.querySelector(".cm-scroller"); c.scrollTop = c.scrollHeight * 0.95; });
      await page.waitForTimeout(300);
      if (settings.labsGuides) assert.match(await names(frame), /^Everything›visit_\d+$/);
      await frame.locator('.cm-line:has-text("total = 0")').first().click();
      const key = await cost(page, frame, 40, () => page.keyboard.type(`${"total ".repeat(6)}sums`, { delay: 30 }));
      await page.close();
      return { step, key };
    };
    const off = [], withIt = [];
    for (let i = 0; i < 2; i++) { off.push(await run({ labsGuides: false })); withIt.push(await run(on)); }
    const best = (l, k) => Math.min(...l.map((x) => x[k]));
    console.log(`       ms of work: a scrolled screen ${best(off, "step")} without, ${best(withIt, "step")} with it; a key ${best(off, "key")} without, ${best(withIt, "key")} with it`);
    // Each step is a whole new screen of lines, the most there is to draw.
    assert.ok(best(withIt, "step") < best(off, "step") * 1.7 + 2, "scrolling");
    assert.ok(best(withIt, "key") < best(off, "key") * 1.3 + 2, "typing");
  });
} finally { await t.close(); }
// CodeMirror's own word when a jump lands among wrapped lines whose height it had only guessed: it measures again in the next frame.
done(t.errors.filter((e) => !/Measure loop restarted/.test(e)));
