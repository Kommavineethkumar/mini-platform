// See files, not just names (Labs, Files' labsPreviews) against the real host: pictures drawn, Markdown laid out, the Pictures grid,
// and nothing new while the switch is off. The pictures are drawn here with canvas, so the check carries no image files.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files", ON = { labsPreviews: true };
const ws = t.host.workspace;
const put = (p, body) => { mkdirSync(join(ws, p, ".."), { recursive: true }); writeFileSync(join(ws, p), body); };

const PAGE = `# Harbour app launch

We open sign-ups on **Monday 9 March**. This page is the plan the team works from; see the [release notes](notes/release-notes.md) for what changed, or go to [who does what](#who-does-what).

![Welcome screen](pictures/welcome-screen.png)

## What is left

- [x] Final icon in every size
- [x] Welcome screen, light and dark
- [ ] Prices checked by *Priya*
- [ ] Help page for lost codes
  - plain words
  - one picture for each step

## Who does what

| Part | Person | Ready | Days left |
|:-----|:-------|:-----:|----------:|
| Website | Amara | yes | 0 |
| Help pages | Jonas | nearly | 2 |
| Prices | Priya | no | 4 |

> Keep the first week small. We would rather answer every message than reach everyone.

## Try it

\`\`\`sh
# not a heading
harbour preview --theme dark
\`\`\`

Questions go to [the project site](https://example.com/harbour). A script stays text: <script>window.pwned = 1</script>

## Later

1. Offline use
2. Shared lists

---

Last read through by Jonas.
`;

const drawer = await t.browser.newPage();
const draw = async (w, h, code, type = "image/png") => Buffer.from((await drawer.evaluate(([w, h, code, type]) => {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  new Function("g", "w", "h", code)(c.getContext("2d"), w, h);
  return c.toDataURL(type, 0.9);
}, [w, h, code, type])).split(",")[1], "base64");
const sky = (a, b, sun) => `const s=g.createLinearGradient(0,0,0,h);s.addColorStop(0,"${a}");s.addColorStop(1,"${b}");g.fillStyle=s;g.fillRect(0,0,w,h);g.fillStyle="${sun}";g.beginPath();g.arc(w*.7,h*.35,h*.12,0,7);g.fill();g.fillStyle="rgba(20,40,60,.75)";g.beginPath();g.moveTo(0,h*.8);for(let i=0;i<=8;i++)g.lineTo(w*i/8,h*(.68+.1*Math.sin(i*1.7)));g.lineTo(w,h);g.lineTo(0,h);g.fill();`;
const screen = (bg, ink, bar) => `g.fillStyle="${bg}";g.fillRect(0,0,w,h);g.fillStyle="${bar}";g.fillRect(0,0,w*.22,h);g.fillStyle="${ink}";g.font="600 "+h*.07+"px sans-serif";g.fillText("Welcome aboard",w*.3,h*.3);g.globalAlpha=.25;for(let i=0;i<4;i++)g.fillRect(w*.3,h*(.42+i*.09),w*(.55-.08*i),h*.03);g.globalAlpha=1;g.fillStyle="#2f6fe4";g.beginPath();g.roundRect(w*.3,h*.82,w*.18,h*.09,h*.02);g.fill();`;
put("pictures/welcome-screen.png", await draw(1600, 1000, screen("#fbfaf7", "#1c2430", "#e8edf3")));
put("pictures/welcome-screen-dark.png", await draw(1600, 1000, screen("#14181f", "#eef2f7", "#1f2731")));
put("pictures/harbour-morning.jpg", await draw(2400, 1600, sky("#f7c59f", "#8fb8de", "#fff3d6"), "image/jpeg"));
put("pictures/harbour-evening-from-the-north-pier.jpg", await draw(2400, 1600, sky("#33415c", "#e07a5f", "#ffd9a0"), "image/jpeg"));
put("pictures/icon-anchor.png", await draw(512, 512, `g.strokeStyle="#16324f";g.lineWidth=40;g.lineCap="round";g.beginPath();g.arc(256,110,50,0,7);g.moveTo(256,160);g.lineTo(256,440);g.moveTo(170,220);g.lineTo(342,220);g.moveTo(90,320);g.quadraticCurveTo(110,440,256,440);g.quadraticCurveTo(402,440,422,320);g.stroke();`));
put("pictures/route-map.svg", `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420" viewBox="0 0 640 420"><script>parent.pwned=1;window.pwned=1</script><path d="M40 360C160 300 180 120 320 160S520 300 600 60" fill="none" stroke="#2f6fe4" stroke-width="8" stroke-dasharray="18 12"/><circle cx="40" cy="360" r="16" fill="#178542"/><circle cx="600" cy="60" r="16" fill="#cc292e"/></svg>`);
put("pictures/logo-mark.svg", `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M3 18c3 0 3-2 6-2s3 2 6 2 3-2 6-2M12 3v10M6 8h12" stroke="#db660f" stroke-width="2" fill="none"/></svg>`);
put("pictures/broken.png", "not a picture");
put("pictures/poster-print.bmp", Buffer.alloc(11 * 1024 * 1024));
put("tokens/private.png", await draw(10, 10, ""));
put("pictures/captions.txt", "Morning, evening\n");
put("Launch plan.md", PAGE);
put("notes/release-notes.md", "# Release notes\n\nFaster start.\n");
put("notes/release-notes.txt", "Faster start.\n");

const openFile = async (frame, name) => { await frame.locator(".file-row", { hasText: name }).first().click(); };
const openFolder = async (frame, name) => { await openFile(frame, name); await frame.locator(".file-row", { hasText: "welcome-screen.png" }).waitFor(); };
const view = async (settings, opts = {}) => { const v = await t.open(APP, { w: 1100, h: 700, settings, ...opts }); await v.frame.waitForSelector(".file-row"); return v; };

await check("off: Files is as it was, with no picture read, no grid and raw Markdown", async () => {
  const reads = [];
  const { page, frame } = await view({}, { onPage: (p) => p.on("request", (r) => { if (/base64/.test(r.postData() ?? "")) reads.push(r.postData()); }) });
  await openFile(frame, "Launch plan.md");
  await frame.locator("pre.markdown").waitFor();
  assert.equal(await frame.locator(".pv, .outline button").count(), 0);
  await openFolder(frame, "pictures");
  assert.equal(await frame.getByRole("button", { name: "Pictures", exact: true }).count(), 0);
  await openFile(frame, "harbour-morning.jpg");
  await frame.getByText("Image previews are metadata only.").waitFor();
  assert.equal(await frame.locator("img").count(), 0);
  assert.deepEqual(reads, []);
  await page.close();
});

await check("Markdown is a page: headings, boxes, table, code, a picture beside it; the script stays text; the outline goes to its heading", async () => {
  const { page, frame } = await view(ON);
  await openFile(frame, "Launch plan.md");
  const doc = frame.locator(".pv-page");
  await doc.getByRole("heading", { name: "Harbour app launch" }).waitFor();
  await doc.getByRole("img", { name: "Welcome screen" }).waitFor();
  assert.equal(await doc.getByRole("checkbox").count(), 4);
  assert.equal(await doc.getByRole("checkbox", { disabled: true, checked: true }).count(), 2);
  assert.equal(await doc.locator("th").count(), 4);
  assert.match(await doc.textContent(), /<script>window\.pwned/);
  assert.equal(await frame.evaluate(() => window.pwned), undefined);
  assert.deepEqual(await frame.locator(".pv-outline button").allInnerTexts(), ["Harbour app launch", "What is left", "Who does what", "Try it", "Later"]);
  await snap(page, "page-light-wide");
  await frame.locator(".pv-outline").getByRole("button", { name: "Try it" }).focus();
  await page.keyboard.press("Enter");
  assert.equal(await frame.evaluate(() => document.activeElement?.textContent), "Try it");
  await snap(page, "page-outline");
  await frame.getByRole("tab", { name: "Text" }).click();
  assert.equal(await frame.locator("pre.markdown").textContent(), PAGE);
  const kept = await frame.evaluate(() => { const s = document.querySelector(".pv-scroll"); return s.scrollTop; });
  assert.ok(kept > 0, "the place is kept");
  await snap(page, "page-text");
  await frame.getByRole("tab", { name: "Page" }).click();
  await doc.getByRole("button", { name: "release notes" }).click();
  await doc.getByRole("heading", { name: "Release notes" }).waitFor();
  assert.equal(readFileSync(join(ws, "Launch plan.md"), "utf8"), PAGE);
  await page.close();
});

await check("a picture is drawn to fit, a press shows its actual size and back, and one line says its size", async () => {
  const { page, frame } = await view(ON);
  await openFolder(frame, "pictures");
  await openFile(frame, "harbour-morning.jpg");
  await frame.getByText(/^2,400 × 1,600 · JPEG · /).waitFor();
  await snap(page, "picture-light-wide");
  const width = () => frame.locator(".pv-stage img").evaluate((el) => el.getBoundingClientRect().width);
  assert.ok(await width() < 800);
  await frame.getByRole("button", { name: "Show harbour-morning.jpg at actual size" }).focus();
  await page.keyboard.press("Enter");
  assert.equal(await width(), 2400);
  await snap(page, "picture-actual");
  await frame.getByRole("button", { name: "Fit", exact: true }).click();
  assert.ok(await width() < 800);
  await openFile(frame, "icon-anchor.png");
  await frame.getByText(/^512 × 512 · PNG/).waitFor();
  await snap(page, "picture-clear-light");
  await openFile(frame, "route-map.svg");
  await frame.getByText(/^640 × 420 · SVG/).waitFor();
  assert.equal(await frame.evaluate(() => window.pwned), undefined);
  assert.equal(await page.evaluate(() => window.pwned), undefined);
  assert.equal(await frame.locator(".pv svg path[stroke-dasharray]").count(), 0, "the SVG is never put into the page");
  await openFile(frame, "logo-mark.svg");
  await frame.getByText(/^SVG · /).waitFor();
  await openFile(frame, "broken.png");
  await frame.locator(".mini-empty-panel-body", { hasText: "The file may be damaged" }).waitFor();
  await snap(page, "picture-broken");
  await openFile(frame, "poster-print.bmp");
  await frame.locator(".pv .mini-empty-panel-title", { hasText: "Too large to show" }).waitFor();
  await snap(page, "picture-large");
  await page.close();
});

for (const theme of ["light", "dark"]) await check(`the Pictures grid (${theme}): the arrows move, Enter opens`, async () => {
  const { page, frame } = await view(ON, { theme });
  await openFolder(frame, "pictures");
  await frame.getByRole("button", { name: "Pictures", exact: true }).click();
  const grid = frame.getByRole("list", { name: "Pictures" });
  assert.equal(await grid.getByRole("listitem").count(), 9);
  await frame.waitForFunction(() => document.querySelectorAll(".pv-thumb img").length >= 7);
  await grid.getByRole("button").first().focus();
  await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowDown");
  const name = await frame.evaluate(() => document.activeElement?.getAttribute("aria-label"));
  await page.keyboard.press("Enter");
  await frame.locator(".preview-title strong", { hasText: name.split(". ")[0] }).waitFor();
  await frame.locator(".pv-stage img, .pv .mini-empty-panel").first().waitFor();
  await snap(page, `grid-${theme}-wide`);
  await page.close();
});

await check("dark and narrow", async () => {
  let v = await view(ON, { theme: "dark" });
  await openFile(v.frame, "Launch plan.md");
  await v.frame.getByRole("img", { name: "Welcome screen" }).waitFor();
  await snap(v.page, "page-dark-wide");
  await openFolder(v.frame, "pictures");
  await openFile(v.frame, "icon-anchor.png");
  await v.frame.getByText(/^512 × 512/).waitFor();
  await snap(v.page, "picture-clear-dark");
  await v.page.close();
  v = await view(ON, { w: 420, h: 700 });
  await openFile(v.frame, "Launch plan.md");
  await v.frame.getByRole("img", { name: "Welcome screen" }).waitFor();
  await snap(v.page, "page-light-narrow");
  await v.frame.getByRole("button", { name: "Back to files" }).click();
  await openFolder(v.frame, "pictures");
  await v.frame.getByRole("button", { name: "Pictures", exact: true }).click();
  await v.frame.waitForFunction(() => document.querySelectorAll(".pv-thumb img").length >= 7);
  await snap(v.page, "grid-light-narrow");
  await v.frame.getByRole("button", { name: "welcome-screen.png" }).focus();
  await v.page.keyboard.press("Enter");
  await v.frame.getByText(/^1,600 × 1,000/).waitFor();
  await snap(v.page, "picture-light-narrow");
  await v.frame.getByRole("button", { name: "Back to files" }).click();
  assert.equal(await v.frame.evaluate(() => document.activeElement?.getAttribute("aria-label")), "welcome-screen.png");
  await v.page.close();
});

await t.close();
done(t.errors);
