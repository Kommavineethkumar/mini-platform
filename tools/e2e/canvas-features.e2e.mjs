import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { arrange, layerNames, layerRow, moreRow, shapeMenu, showLayers } from "./canvas-rig.mjs";
import { check, done, setup } from "./lib.mjs";

// Canvas's newer features in the real app: connectors and the new shape kinds, snapping and tidy, export, the command
// menu, presenting, deep links, Mermaid, mind maps, board history, resizing a turned shape, clipping frames and
// Describe a diagram (Labs). Driven the way a
// person does, inside Mini's own shell (the host's page), because half of this depends on what that shell allows the
// app's frame: the clipboard, downloads, fullscreen, and the palette that opens a pasted link.
//
//   node tools/e2e/canvas-features.e2e.mjs --binary target/debug/mini
//
// Geometry is read from the SVG the app exports (the same numbers the canvas paints), so a case can say "these two
// left edges are equal" without reaching into the app. The model is a scripted OpenAI-compatible server on loopback,
// registered as the host's provider: the request goes app → SDK → host → provider for real, and only the answer is fake.
const APP = "dev.mini.canvas";
const MOD = process.platform === "darwin" ? "Meta" : "Control";
const DIAGRAM = "flowchart TD\n  A[Plan] --> B{Ready?}\n  B -->|yes| C[Ship]\n  B -->|no| A\n";

/**
 * A model that answers every chat completion with DIAGRAM, streamed a line at a time. `asked` is what it was sent.
 * With `stall.on` set it sends the first line and then nothing, keeping the connection open; `stall.closed` resolves
 * when the host closes that connection.
 */
async function startMockModel() {
  const asked = [];
  const stall = { on: false, closed: null };
  const server = createServer((req, res) => {
    if (req.method === "GET") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data: [{ id: "mock-1" }] })); return; }
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", () => {
      const body = JSON.parse(raw || "{}");
      asked.push({ stream: body.stream === true, messages: body.messages ?? [] });
      const chunk = (delta, finish) => ({ id: "c1", object: "chat.completion.chunk", model: body.model, choices: [{ index: 0, delta, ...(finish ? { finish_reason: finish } : {}) }] });
      if (!body.stream) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ id: "c1", object: "chat.completion", model: body.model, choices: [{ index: 0, message: { role: "assistant", content: DIAGRAM }, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 5 } }));
        return;
      }
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      if (stall.on) {
        stall.closed = new Promise((ok) => res.on("close", () => ok(performance.now())));
        res.write(`data: ${JSON.stringify(chunk({ content: "flowchart TD\n" }))}\n\n`);
        return;
      }
      for (const line of DIAGRAM.split(/(?<=\n)/)) res.write(`data: ${JSON.stringify(chunk({ content: line }))}\n\n`);
      res.write(`data: ${JSON.stringify({ ...chunk({}, "stop"), usage: { prompt_tokens: 5, completion_tokens: 5 } })}\n\n`);
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const close = () => new Promise((ok) => { server.close(ok); server.closeAllConnections(); });
  return { asked, stall, url: `http://127.0.0.1:${server.address().port}/v1`, close };
}

const t = await setup();
if (!t.host.install) { await t.close(); throw new Error("canvas-features needs the real host: pass --binary target/debug/mini"); }
const model = await startMockModel();
const consoleOk = (e) => /Failed to load resource/.test(e); // deliberate refusals only
try {
  const api = async (method, path, body) => {
    const r = await fetch(`${t.host.url}/api/v1/${path}`, { method, headers: { authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  };
  // The person's model and the Labs switch, set the way Settings sets them, before the app opens.
  await t.host.install(APP);
  await api("POST", "models/providers", { id: "mock", kind: "openai_compatible", baseUrl: model.url, models: ["mock-1"], default: true });
  await api("PUT", `apps/${APP}/settings`, { labsDiagram: true });

  const { page, frame } = await t.open(APP, { w: 1300, h: 800, shell: "Canvas" });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const canvasOf = (f) => f.getByRole("application", { name: /^Canvas with/ });
  const canvas = canvasOf(frame);
  const bar = frame.locator(".bar");
  const until = async (what, ask, ms = 8000) => { const by = Date.now() + ms; while (!(await ask())) { if (Date.now() > by) throw new Error(`waited in vain for: ${what}`); await page.waitForTimeout(100); } };
  const label = async (f = frame) => (await canvasOf(f).getAttribute("aria-label")) ?? "";
  const waitLabel = async (re, f = frame) => {
    try { await f.waitForFunction((src) => new RegExp(src).test(document.querySelector("canvas")?.getAttribute("aria-label") ?? ""), re.source, { timeout: 10000 }); }
    catch { throw new Error(`canvas label never matched ${re}; it says "${await label(f)}"`); }
  };
  const box = async () => (await canvas.boundingBox());
  /** Drag from (x1,y1) to (x2,y2), screen coordinates inside the canvas. */
  const drag = async (x1, y1, x2, y2) => {
    const b = await box();
    await page.mouse.move(b.x + x1, b.y + y1);
    await page.mouse.down();
    await page.mouse.move(b.x + (x1 + x2) / 2, b.y + (y1 + y2) / 2, { steps: 4 });
    await page.mouse.move(b.x + x2, b.y + y2, { steps: 4 });
    await page.mouse.up();
  };
  const click = async (x, y) => { const b = await box(); await page.mouse.click(b.x + x, b.y + y); };
  /** Draw a shape with the tool on key `k`. */
  const draw = async (k, x1, y1, x2, y2) => { await canvas.focus(); await page.keyboard.press(k); await drag(x1, y1, x2, y2); };
  const layers = async () => { await showLayers(frame); return layerNames(frame); };
  const clear = async () => {
    await canvas.focus();
    await page.keyboard.press("Escape");
    await page.keyboard.press(`${MOD}+a`);
    await page.keyboard.press("Delete");
    await waitLabel(/^Canvas with 0 shapes$/);
  };
  const clipboardText = () => page.evaluate(() => navigator.clipboard.readText());
  const clipboardTypes = () => page.evaluate(async () => (await navigator.clipboard.read()).flatMap((i) => [...i.types]));
  const menuItem = (re) => frame.locator("[role=menuitem], [role=menuitemradio], [role=menuitemcheckbox]").filter({ hasText: re }).first();
  const openExport = async (scope) => {
    await frame.getByRole("button", { name: "Export", exact: true }).click();
    await menuItem(scope).click();
  };
  /** Export through the menu and read the file the browser was handed. */
  const exported = async (what, scope = /^Whole board/) => {
    await openExport(scope);
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 10000 }), menuItem(what).click()]);
    return { name: dl.suggestedFilename(), bytes: readFileSync(await dl.path()) };
  };
  const svgOf = async (scope) => (await exported(/^Download SVG/, scope)).bytes.toString("utf8");
  const attrs = (el) => Object.fromEntries([...el.matchAll(/([\w:-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  /** The boxes written as `<rect>` (rectangles, frames), in paint order, without the picture's own background. */
  const rects = (svg) => {
    const view = (/viewBox="([^"]+)"/.exec(svg)?.[1] ?? "").split(/\s+/).map(Number);
    return [...svg.matchAll(/<rect\b[^>]*>/g)].map((m) => attrs(m[0]))
      .map((a) => ({ x: Number(a.x), y: Number(a.y), w: Number(a.width), h: Number(a.height) }))
      .filter((r) => !(r.x === view[0] && r.y === view[1] && r.w === view[2] && r.h === view[3]));
  };
  const lineEnds = (svg) => {
    const pts = (attrs(/<polyline\b[^>]*>/.exec(svg)?.[0] ?? "").points ?? "").trim().split(/\s+/).map((p) => p.split(",").map(Number));
    return [pts[0], pts[pts.length - 1]];
  };
  /** Open the command menu from the canvas, type, and run the first match. */
  const command = async (words) => {
    await canvas.focus();
    await page.keyboard.press("/");
    await frame.getByRole("combobox", { name: "Search commands" }).waitFor();
    // The field is focused a moment after it is shown: a letter typed before that goes to the canvas, where it is a tool's key.
    await frame.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Search commands");
    await page.keyboard.type(words);
    await frame.getByRole("option").first().waitFor();
    await page.keyboard.press("Enter");
    await frame.getByRole("combobox", { name: "Search commands" }).waitFor({ state: "detached" });
  };
  const history = frame.locator("section.canvas-history");
  const openHistory = async () => { await moreRow(frame, "Board history"); await history.waitFor(); };
  const closeHistory = async () => { await frame.getByRole("button", { name: "Close history" }).click(); await history.waitFor({ state: "detached" }); };

  await frame.getByRole("region", { name: "Start your board" }).waitFor();
  await waitLabel(/^Canvas with 0 shapes$/);
  // The shell keeps placing the app's frame for about a tenth of a second after the view opens (it follows the pane
  // as it opens, then settles by a pixel). Chrome hands a press made within a few milliseconds of such a move to the
  // shell's page, on the iframe element, and the Canvas never sees it: measured, four first drags in six were lost
  // with no wait, and none with one. The Canvas cannot answer a press it is not given, so the wait stays. Nobody
  // draws that fast; a script does.
  await page.evaluate(() => new Promise((ok) => {
    const at = () => { const r = document.querySelector('iframe[title="Canvas"]')?.getBoundingClientRect(); return r ? `${r.x},${r.y},${r.width},${r.height}` : ""; };
    let was = at(), since = performance.now();
    const tick = () => { const now = at(); if (now !== was) { was = now; since = performance.now(); } if (performance.now() - since > 800) ok(); else requestAnimationFrame(tick); };
    tick();
  }));

  // Board history first: the first moment waits only for the board to go quiet, later ones for a minute's gap.
  await check("history: a quiet board is recorded as a moment, with nobody asking", async () => {
    await draw("r", 300, 200, 420, 280);
    await waitLabel(/with 1 shape/);
    let said = "";
    for (let i = 0; i < 14 && !/Version 1 of 1/.test(said); i++) {
      await page.waitForTimeout(i ? 3000 : 16000);
      await openHistory();
      said = (await history.textContent()) ?? "";
      if (!/Version 1 of 1/.test(said)) await closeHistory();
    }
    assert.match(said, /Version 1 of 1/, `no moment after a minute of quiet; history says: ${said.slice(0, 200)}`);
    assert.match(said, /1 shape/);
    await closeHistory();
  });

  await check("history: shapes picked in a moment are copied out to the board", async () => {
    await draw("o", 600, 380, 700, 460);
    await waitLabel(/with 2 shapes/);
    await openHistory();
    await history.getByRole("button", { name: "Zoom to fit", exact: true }).click();
    await page.waitForTimeout(500); // it glides there
    const past = history.locator("canvas").first();
    const b = await past.boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); // the moment's one shape, centred by Fit
    await history.getByRole("button", { name: "Copy 1 to board" }).click();
    await history.waitFor({ state: "detached" }); // it closes by itself, to show the copies on the board
    await waitLabel(/with 3 shapes/);
  });

  await check("history: restoring a moment asks first, puts the board back, and Undo takes the restore back", async () => {
    await openHistory();
    await history.getByRole("button", { name: "Restore this version" }).click();
    const ask = frame.getByRole("alertdialog", { name: "Restore this version?" });
    await ask.waitFor();
    assert.match(await label(), /with 3 shapes/, "nothing is restored before the person confirms");
    await ask.getByRole("button", { name: "Restore", exact: true }).click();
    await waitLabel(/^Canvas with 1 shape/);
    await history.waitFor({ state: "detached" });
    await bar.getByRole("button", { name: "Undo", exact: true }).click(); // the bar's; the notice has one too
    await waitLabel(/with 3 shapes/);
  });

  await check("shapes: diamond, pill, hexagon, cylinder and sticky are tools with keys, and each draws its kind", async () => {
    await clear();
    const tabs = await frame.getByRole("tablist", { name: "Tool" }).getByRole("tab").allTextContents();
    for (const name of ["Sticky note", "Connector"]) assert.ok(tabs.some((x) => x.trim() === name), `${name} tool is in the toolbar (${tabs.join(", ")})`);
    const { names } = await shapeMenu(frame);
    for (const name of ["Diamond", "Pill", "Hexagon", "Cylinder"]) assert.ok(names.includes(name), `${name} is in Pick a shape (${names.join(", ")})`);
    await page.keyboard.press("Escape");
    await frame.getByRole("menu", { name: "Shapes" }).waitFor({ state: "detached" });
    let x = 40;
    for (const k of ["d", "p", "h", "y", "s"]) { await draw(k, x, 120, x + 110, 200); x += 150; }
    await waitLabel(/with 5 shapes/);
    assert.deepEqual((await layers()).map((s) => s.trim()), ["Sticky note", "Cylinder", "Hexagon", "Pill", "Diamond"]);
  });

  await check("connector: drawn from one shape to another, it stays attached when a shape moves", async () => {
    await clear();
    await draw("r", 300, 100, 400, 170);
    await draw("d", 600, 100, 700, 170);
    await draw("l", 350, 135, 650, 135);
    await waitLabel(/with 3 shapes/);
    assert.ok((await layers()).some((s) => s.trim().startsWith("Connector")), "the connector is a layer of its own");
    const [a0, b0] = lineEnds(await svgOf());
    await canvas.focus();
    await page.keyboard.press("Escape");
    await drag(310, 110, 190, 110); // the rectangle, by its corner area, well clear of the line
    const [a1, b1] = lineEnds(await svgOf());
    const moved = [[a0, a1], [b0, b1]].filter(([p, q]) => p[0] !== q[0] || p[1] !== q[1]);
    assert.equal(moved.length, 1, `one end follows the moved shape and the other stays: ${JSON.stringify([a0, b0])} -> ${JSON.stringify([a1, b1])}`);
    const dx = moved[0][1][0] - moved[0][0][0];
    assert.ok(dx <= -100 && dx >= -140, `the attached end moved with its shape (${dx}, shape moved about -120)`);
    assert.match(await label(), /with 3 shapes/);
  });

  await check("snap: a dragged shape lands on a neighbour's edge, and backtick follows the pointer exactly", async () => {
    await clear();
    await draw("r", 100, 100, 220, 180);
    await draw("r", 400, 300, 500, 360);
    const [a, b] = rects(await svgOf());
    await canvas.focus();
    await page.keyboard.press("Escape");
    await drag(450, 330, 450 + (a.x - b.x) + 4, 330 + 33); // 4 px short of lining up with the first one's left edge
    const [, b1] = rects(await svgOf());
    assert.equal(b1.x, a.x, "left edges line up");
    assert.ok(b1.y % 8 === 0 || (b1.y + b1.h) % 8 === 0, `with no neighbour in reach the leading edge lands on the grid (y ${b1.y}, height ${b1.h})`);
    const at = { x: 450 + (b1.x - b.x), y: 330 + (b1.y - b.y) };
    await page.keyboard.down("Backquote");
    await drag(at.x, at.y, at.x + 37, at.y + 3);
    await page.keyboard.up("Backquote");
    const [, b2] = rects(await svgOf());
    assert.deepEqual([b2.x - b1.x, b2.y - b1.y], [37, 3], "with snapping off the shape moves exactly as far as the pointer");
  });

  await check("tidy: align and distribute move the selection as the buttons say", async () => {
    await clear();
    await draw("r", 100, 100, 180, 160);
    await draw("r", 260, 190, 340, 250);
    await draw("r", 560, 300, 640, 360);
    await canvas.focus();
    await page.keyboard.press(`${MOD}+a`);
    await waitLabel(/3 selected/);
    await arrange(frame, "Align top");
    const top = rects(await svgOf());
    assert.equal(new Set(top.map((r) => r.y)).size, 1, `tops are equal: ${JSON.stringify(top)}`);
    await arrange(frame, "Distribute horizontally");
    const [p, q, r] = rects(await svgOf()).sort((m, n) => m.x - n.x);
    assert.ok(Math.abs((q.x - (p.x + p.w)) - (r.x - (q.x + q.w))) <= 1, `gaps are equal: ${JSON.stringify([p, q, r])}`);
    await bar.getByRole("button", { name: "Undo", exact: true }).click();
    assert.deepEqual(rects(await svgOf()), top, "one Undo takes the distribute back");
  });

  await check("export: PNG and SVG download, the SVG is plain vector a drawing tool can read, the selection scopes it", async () => {
    // three rectangles on the board, all selected (from the case above)
    const png = await exported(/^Download PNG/);
    assert.equal(png.name, "canvas-board.png");
    assert.equal(png.bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", "a PNG file");
    assert.ok(png.bytes.readUInt32BE(16) > 100 && png.bytes.readUInt32BE(20) > 50, "with a size");
    const svg = await exported(/^Download SVG/);
    assert.equal(svg.name, "canvas-board.svg");
    const text = svg.bytes.toString("utf8");
    assert.match(text, /^<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    assert.equal(rects(text).length, 3);
    const colours = [...text.matchAll(/\b(?:fill|stroke)="([^"]*)"/g)].map((m) => m[1]);
    const odd = colours.filter((c) => c !== "none" && !/^#[0-9a-f]{6}$/i.test(c));
    assert.deepEqual([...new Set(odd)], [], "every colour is written as #rrggbb (with an opacity beside it), not as the theme's CSS");
    await canvas.focus();
    await page.keyboard.press("Escape");
    await click(120, 120); // one of them: wherever the tidy left it, select by the layer list instead if this misses
    if (!/1 selected/.test(await label())) { await layers(); await layerRow(frame, /./).first().click(); }
    await waitLabel(/1 selected/);
    const one = await exported(/^Download SVG/, /^Selection/);
    assert.equal(one.name, "canvas-selection.svg");
    assert.equal(rects(one.bytes.toString("utf8")).length, 1);
  });

  await check("export: Copy as PNG puts a picture on the clipboard", async () => {
    await page.evaluate(() => navigator.clipboard.writeText("before"));
    await openExport(/^Whole board/);
    await menuItem(/^Copy as PNG/).click();
    await frame.waitForFunction(() => true);
    await assert.doesNotReject(async () => {
      for (let i = 0; i < 20; i++) { if ((await clipboardTypes()).includes("image/png")) return; await page.waitForTimeout(250); }
      throw new Error(`clipboard holds ${JSON.stringify(await clipboardTypes())}`);
    });
  });

  await check("command menu: / and Mod+J open it with the field focused, typing narrows, Enter runs, Escape closes", async () => {
    const field = frame.getByRole("combobox", { name: "Search commands" });
    await canvas.focus();
    await page.keyboard.press("Escape");
    await page.keyboard.press(`${MOD}+j`);
    await field.waitFor();
    // The frame is sandboxed onto its own origin, where browsers ignore the autofocus attribute: the dialog focuses it.
    await frame.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Search commands", null, { timeout: 2000 });
    await page.keyboard.press("Escape");
    await field.waitFor({ state: "detached" });
    await canvas.focus();
    await page.keyboard.press("/");
    await field.waitFor();
    await page.keyboard.type("select all");
    assert.deepEqual((await frame.getByRole("option").allTextContents()).map((s) => s.replace(/\s+/g, " ").trim()).filter((s) => /^Select all/.test(s)).length, 1);
    await page.keyboard.press("Enter");
    await field.waitFor({ state: "detached" });
    await waitLabel(/with 3 shapes, 3 selected/);
  });

  await check("present: frames are slides, arrows step through them, and fullscreen is offered only where the frame may have it", async () => {
    await clear();
    await bar.getByRole("button", { name: "More", exact: true }).click();
    await frame.getByRole("menuitem", { name: "Command menu" }).waitFor();
    assert.equal(await frame.getByRole("menuitem", { name: "Present frames as slides" }).count(), 0, "nothing to present without a frame");
    await page.keyboard.press("Escape");
    await frame.getByRole("menuitem", { name: "Command menu" }).waitFor({ state: "detached" });
    await draw("f", 60, 80, 360, 300);
    await draw("f", 420, 80, 720, 300);
    await waitLabel(/with 2 shapes/);
    await moreRow(frame, "Present frames as slides");
    const deck = frame.locator('[data-mini-region="presentation"]');
    await deck.waitFor();
    const slide = async (n) => {
      try { await frame.waitForFunction((want) => (document.querySelector('[data-mini-region="presentation"] [role=status]')?.textContent ?? "").startsWith(want), `Slide ${n} of 2`, { timeout: 5000 }); }
      catch { throw new Error(`expected slide ${n} of 2; the show says "${await deck.getByRole("status").textContent()}", focus is on ${await frame.evaluate(() => `${document.activeElement?.tagName}.${document.activeElement?.className}`)}`); }
    };
    await slide(2); // the show begins at the selected frame, which is the one just drawn
    await frame.waitForFunction(() => document.activeElement?.closest('[data-mini-region="presentation"]') != null, null, { timeout: 2000 }); // the show takes the keys
    await page.keyboard.press("ArrowLeft");
    await slide(1);
    await page.keyboard.press("ArrowRight");
    await slide(2);
    // Mini's shell does not hand an app's frame the fullscreen permission, so the person gets the slides in the pane
    // and no button that would only fail; where a host does allow it, the button is there.
    const allowed = await frame.evaluate(() => document.fullscreenEnabled === true);
    assert.equal(await deck.getByRole("button", { name: /full ?screen/i }).count(), allowed ? 1 : 0, `fullscreenEnabled is ${allowed}`);
    await page.keyboard.press("Escape");
    await deck.waitFor({ state: "detached" });
    assert.match(await label(), /with 2 shapes/);
  });

  await check("mermaid: pasted text becomes shapes, the import dialog previews before it adds, Copy as Mermaid writes it back", async () => {
    await clear();
    await page.evaluate(() => navigator.clipboard.writeText("graph LR\n  X[One] --> Y[Two]"));
    await canvas.focus();
    await page.keyboard.press(`${MOD}+v`);
    await waitLabel(/with 3 shapes/);
    await command("Import Mermaid");
    const dialog = frame.getByRole("dialog", { name: "Import Mermaid" });
    await dialog.locator("textarea").fill("flowchart TD\n  A[Start] --> B{Ok?}\n  B -->|yes| C[Done]\n  B -->|no| A");
    await dialog.getByText(/adds 3 shapes and 3 connectors/).waitFor();
    assert.match(await label(), /with 3 shapes/, "nothing is added while the dialog is only previewing");
    await dialog.getByRole("button", { name: "Insert", exact: true }).click();
    await waitLabel(/with 9 shapes/);
    await openExport(/^Whole board/);
    await menuItem(/^Copy as Mermaid/).click();
    let text = "";
    for (let i = 0; i < 20 && !/^flowchart/.test(text); i++) { await page.waitForTimeout(200); text = await clipboardText(); }
    assert.match(text, /^flowchart /);
    for (const word of ["One", "Two", "Start", "Ok?", "Done", "yes", "no"]) assert.ok(text.includes(word), `"${word}" is in the copied Mermaid:\n${text}`);
    assert.equal((text.match(/--/g) ?? []).length >= 4, true, "with its four edges");
  });

  await check("line styles: a dashed and a thick Mermaid edge keep their style on the board, in the SVG and in Copy as Mermaid", async () => {
    await clear();
    await page.evaluate(() => navigator.clipboard.writeText("graph LR\n  P[Plain] --> Q[Dotted]\n  Q -.-> R[Heavy]\n  R ==> S[End]"));
    await canvas.focus();
    await page.keyboard.press(`${MOD}+v`);
    await waitLabel(/with 7 shapes/);
    const lines = [...(await svgOf()).matchAll(/<polyline\b[^>]*>/g)].map((m) => m[0]);
    assert.equal(lines.length, 3, "three connectors are exported");
    const width = (l) => Number(/stroke-width="([^"]+)"/.exec(l)?.[1]);
    const dashed = lines.filter((l) => l.includes("stroke-dasharray="));
    assert.equal(dashed.length, 1, `exactly the dashed edge is exported dashed:\n${lines.join("\n")}`);
    const widths = lines.map(width).sort((a, b) => a - b);
    assert.deepEqual(widths, [1.5, 1.5, 3], "the thick edge is exported twice as wide as the other two");
    assert.equal(width(dashed[0]), 1.5, "the dashed edge has the plain width");
    await openExport(/^Whole board/);
    await menuItem(/^Copy as Mermaid/).click();
    let text = "";
    for (let i = 0; i < 20 && !/^flowchart/.test(text); i++) { await page.waitForTimeout(200); text = await clipboardText(); }
    assert.match(text, /-\.->/, `the dashed edge is written dashed:\n${text}`);
    assert.match(text, /==>/, `the thick edge is written thick:\n${text}`);
    assert.equal((text.match(/-->/g) ?? []).length, 1, `the plain edge stays plain:\n${text}`);
  });

  await check("mind map: New mind map, then Tab adds a child and Enter (once to finish the text, once more) a sibling", async () => {
    await clear();
    await moreRow(frame, "New mind map");
    await frame.getByRole("textbox", { name: "Text" }).waitFor();
    await page.keyboard.type("Root");
    await page.keyboard.press("Tab");
    await waitLabel(/with 3 shapes/);
    await page.keyboard.type("Child one");
    await page.keyboard.press("Enter");
    await frame.getByRole("textbox", { name: "Text" }).waitFor({ state: "detached" });
    assert.match(await label(), /with 3 shapes, 1 selected/, "the first Enter only finishes the text");
    await page.keyboard.press("Enter");
    await waitLabel(/with 5 shapes/);
    await frame.getByRole("textbox", { name: "Text" }).waitFor();
    await page.keyboard.type("Child two");
    await page.keyboard.press("Escape");
    await frame.getByRole("textbox", { name: "Text" }).waitFor({ state: "detached" });
    const svg = await svgOf();
    for (const word of ["Root", "Child one", "Child two"]) assert.ok(svg.includes(word), `"${word}" is on the board`);
    assert.equal((svg.match(/<polyline\b/g) ?? []).length, 2, "each child hangs off the root by a connector");
  });

  await check("describe a diagram (Labs): the person's model is asked once, streamed, previewed, and inserted only on Insert", async () => {
    await clear();
    model.asked.length = 0;
    await moreRow(frame, "Describe a diagram");
    const dialog = frame.getByRole("dialog", { name: "Describe a diagram" });
    await dialog.getByRole("textbox", { name: "Describe the diagram" }).fill("How a release goes from plan to ship");
    await dialog.getByRole("button", { name: "Generate", exact: true }).click();
    await dialog.getByText(/adds 3 shapes and 3 connectors/).waitFor({ timeout: 15000 });
    assert.equal(model.asked.length, 1, "one request to the model");
    assert.equal(model.asked[0].stream, true, "streamed");
    const sent = JSON.stringify(model.asked[0].messages);
    assert.ok(sent.includes("How a release goes from plan to ship"), "the person's words reach the model");
    assert.match(await label(), /^Canvas with 0 shapes$/, "nothing is on the board before Insert");
    await dialog.getByRole("button", { name: "Insert", exact: true }).click();
    await waitLabel(/with 6 shapes/);
    const svg = await svgOf();
    for (const word of ["Plan", "Ready?", "Ship"]) assert.ok(svg.includes(word), `"${word}" is on the board`);
  });

  await check("resize: a turned rectangle's side handle moves that side along the shape's own axis, the opposite side stays put", async () => {
    // Rotation is typed in Inspect, which is a Labs panel: on for this case, as Settings would set it, and off again after.
    await api("PUT", `apps/${APP}/settings`, { labsDiagram: true, labsReviewRound: true });
    try {
      await until("Inspect in More", async () => {
        await bar.getByRole("button", { name: "More", exact: true }).click();
        await frame.getByRole("menuitem", { name: "Command menu" }).waitFor();
        const there = await frame.getByRole("menuitem", { name: "Inspect" }).count();
        await page.keyboard.press("Escape");
        await frame.getByRole("menuitem", { name: "Command menu" }).waitFor({ state: "detached" });
        return there;
      });
      if (!(await frame.locator('[data-mini-region="inspect"]').count())) await moreRow(frame, "Inspect");
      await clear();
      await draw("r", 300, 200, 420, 260);
      await waitLabel(/with 1 shape/);
      // Where the canvas puts a board point on screen, read from what was just drawn rather than assumed.
      const [flat] = rects(await svgOf());
      const zoom = 120 / flat.w, origin = { x: flat.x - 300 / zoom, y: flat.y - 200 / zoom };
      if (!/1 selected/.test(await label())) await click(360, 230);
      await waitLabel(/1 selected/);
      const rotation = frame.getByLabel("Rotation in degrees");
      await rotation.fill("90");
      await rotation.press("Enter");
      /** The turned rectangle as exported: its own width and height, and where a point of its own box is on the board. */
      const turned = async () => {
        const svg = await svgOf();
        const m = (/<g transform="matrix\(([^)]+)\)"/.exec(svg)?.[1] ?? "").trim().split(/[\s,]+/).map(Number);
        assert.equal(m.length, 6, `the turned rectangle is written with its transform: ${svg.slice(0, 400)}`);
        const [r] = rects(svg);
        return { w: r.w, h: r.h, m, at: (x, y) => ({ x: m[0] * (r.x + x) + m[2] * (r.y + y) + m[4], y: m[1] * (r.x + x) + m[3] * (r.y + y) + m[5] }) };
      };
      const before = await turned();
      assert.ok(Math.abs(before.m[0]) < 1e-6 && Math.abs(before.m[1] - 1) < 1e-6, `a quarter turn: ${before.m}`);
      const screen = (p) => ({ x: (p.x - origin.x) * zoom, y: (p.y - origin.y) * zoom });
      // The handle in the middle of the shape's own right side, which a quarter turn has put at the bottom of what is
      // seen; pulled 40 pixels the way that side faces.
      const grip = screen(before.at(before.w, before.h / 2)), west = before.at(0, before.h / 2);
      await drag(grip.x, grip.y, grip.x + 40 * before.m[0], grip.y + 40 * before.m[1]);
      const after = await turned();
      assert.equal(after.h, before.h, "the other dimension is left alone");
      assert.ok(Math.abs(after.w - (before.w + 40 / zoom)) <= 8, `the width follows the pull, to the grid: ${before.w} became ${after.w}`);
      const stays = after.at(0, after.h / 2);
      assert.ok(Math.hypot(stays.x - west.x, stays.y - west.y) <= 1, `the opposite side stays where it was: ${JSON.stringify(west)} is now ${JSON.stringify(stays)}`);
    } finally {
      await api("PUT", `apps/${APP}/settings`, { labsDiagram: true });
    }
  });

  await check("clip: a clipping frame hides what reaches past its edge, on the board (a click there finds nothing) and in the SVG", async () => {
    await clear();
    await draw("f", 300, 200, 500, 360);
    await draw("r", 440, 240, 540, 300); // its middle is in the frame, its right 40 pixels are past the frame's edge
    await waitLabel(/with 2 shapes/);
    const clipPaths = async () => ((await svgOf()).match(/<clipPath\b/g) ?? []).length;
    /** Click the part of the rectangle that is outside the frame, with nothing selected, and say what the canvas has selected. */
    const clickOutside = async () => {
      await canvas.focus();
      await page.keyboard.press("Escape");
      await waitLabel(/with 2 shapes$/);
      await click(525, 270);
      await page.waitForTimeout(300);
      return label();
    };
    const selectAll = async () => { await canvas.focus(); await page.keyboard.press("Escape"); await drag(270, 150, 580, 400); await waitLabel(/selected/); };
    const plain = await clipPaths();
    assert.match(await clickOutside(), /1 selected/, "unclipped, the part past the edge is drawn and can be clicked");
    await selectAll();
    await command("Clip frame contents");
    assert.equal(await clickOutside(), "Canvas with 2 shapes", "clipped, a click on the hidden part finds nothing");
    await click(470, 270);
    await waitLabel(/1 selected/);
    const svg = await svgOf();
    assert.equal((svg.match(/<clipPath\b/g) ?? []).length, plain + 1, "the SVG carries one clip for the frame");
    assert.match(svg, /<g clip-path="url\(#[^)]+\)"/, "and the frame's contents are a group inside it");
    await selectAll();
    await command("Show all frame contents");
    assert.match(await clickOutside(), /1 selected/, "turned off, the part past the edge is back");
    assert.equal(await clipPaths(), plain, "and the SVG has no clip again");
  });

  await check("describe a diagram (Labs): Cancel hangs up on a model that has gone silent mid-answer", async () => {
    await clear();
    model.asked.length = 0;
    model.stall.on = true;
    try {
      await moreRow(frame, "Describe a diagram");
      const dialog = frame.getByRole("dialog", { name: "Describe a diagram" });
      await dialog.getByRole("textbox", { name: "Describe the diagram" }).fill("A model that stops answering");
      await dialog.getByRole("button", { name: "Generate", exact: true }).click();
      await dialog.getByText("Asking the model…").waitFor({ timeout: 15000 });
      const until = Date.now() + 15000;
      while (!model.stall.closed && Date.now() < until) await new Promise((ok) => setTimeout(ok, 20));
      assert.ok(model.stall.closed, "the model was asked and its answer stalled");
      // Let the one chunk reach Canvas, so the host is waiting on a silent connection when Cancel is pressed.
      await new Promise((ok) => setTimeout(ok, 500));
      const closed = model.stall.closed;
      const t0 = performance.now();
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      const took = await Promise.race([closed.then((at) => at - t0), new Promise((ok) => setTimeout(() => ok(null), 5000))]);
      assert.ok(took !== null, "the connection to the model is still open 5 s after Cancel");
      assert.ok(took < 1000, `the connection to the model closed ${Math.round(took)} ms after Cancel`);
      await dialog.getByRole("textbox", { name: "Describe the diagram" }).waitFor({ timeout: 5000 });
      assert.equal(model.asked.length, 1, "cancelling asks nothing more of the model");
      assert.match(await label(), /^Canvas with 0 shapes$/, "nothing reached the board");
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached", timeout: 5000 });
    } finally {
      model.stall.on = false;
    }
  });

  await check("deep link: a copied link, pasted into Mini's palette, opens Canvas at that shape; a link asking for more opens nothing", async () => {
    await clear();
    await draw("r", 100, 100, 220, 180);
    await draw("o", 400, 300, 520, 400);
    await waitLabel(/with 2 shapes, 1 selected/);
    await command("Copy link to selection");
    let link = "";
    for (let i = 0; i < 20 && !/^mini:/.test(link); i++) { await page.waitForTimeout(200); link = await clipboardText(); }
    // The link names the workspace it was copied in, so it opens this board for whoever follows it.
    assert.match(link, /^mini:\/\/open\?app=dev\.mini\.canvas&view=main&go=[a-z0-9]+:\d+&ws=[A-Za-z0-9][A-Za-z0-9_.:/-]*(&prj=[A-Za-z0-9][A-Za-z0-9_./-]*)?$/);
    await canvas.focus();
    await page.keyboard.press("Escape");
    await waitLabel(/^Canvas with 2 shapes$/);
    const scrim = page.locator(".pal-scrim");
    /** Open Mini's palette and put `text` in its field, as a paste does. */
    const paste = async (text) => {
      await page.getByRole("button", { name: /Search, open or ask/ }).first().click();
      await page.waitForFunction(() => document.activeElement?.tagName === "INPUT" && /search/i.test(document.activeElement.getAttribute("placeholder") ?? ""));
      await page.keyboard.insertText(text);
    };
    await paste(`${link}&run=delete`);
    await page.getByRole("option").filter({ hasText: 'Canvas does not take "run" from a link.' }).waitFor();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(500);
    assert.equal(await label(), "Canvas with 2 shapes", "a refused link changes nothing");
    for (let i = 0; i < 3 && await scrim.count(); i++) { await page.keyboard.press("Escape"); await page.waitForTimeout(200); }
    assert.equal(await scrim.count(), 0, "Escape closes the palette");
    // A link for a workspace the person is not in: the row offers it, choosing it opens nothing and says one sentence.
    await paste(link.replace(/&ws=[^&]+(&prj=[^&]+)?/, "&ws=acct_e2e/ws_nobody"));
    await page.getByRole("option").filter({ hasText: "Open Canvas at the linked place" }).waitFor();
    await page.keyboard.press("Enter");
    await page.getByText("That link is for a workspace you are not in.").first().waitFor();
    assert.equal(await label(), "Canvas with 2 shapes", "a link for someone else's workspace changes nothing");
    for (let i = 0; i < 3 && await scrim.count(); i++) { await page.keyboard.press("Escape"); await page.waitForTimeout(200); }
    // A link to another board, with the Canvas open: a copy that is not on this device is never made, and the board stays.
    await paste(`${link}&board=canvas.copy.e2enothere`);
    await page.getByRole("option").filter({ hasText: "Open Canvas at the linked place" }).waitFor();
    await page.keyboard.press("Enter");
    let said = "";
    for (let i = 0; i < 40 && !said; i++) {
      await page.waitForTimeout(250);
      const views = page.frames().filter((f) => !f.isDetached() && f.url().includes(`/apps/${APP}/`));
      const found = await Promise.all(views.map(async (f) => (await f.getByText("That link is for a copy of a board that is not on this device.").count().catch(() => 0)) ? label(f).catch(() => "") : ""));
      said = found.find(Boolean) ?? "";
    }
    assert.equal(said, "Canvas with 2 shapes", "the shared board stays, nothing selected, and the Canvas says the copy is not here");
    for (let i = 0; i < 3 && await scrim.count(); i++) { await page.keyboard.press("Escape"); await page.waitForTimeout(200); }
    await paste(link);
    await page.getByRole("option").filter({ hasText: "Open Canvas at the linked place" }).waitFor();
    await page.keyboard.press("Enter");
    // Canvas's view is a full page, which the shell opens afresh: the linked place is in the view it shows now.
    let landed = "";
    for (let i = 0; i < 40 && !/with 2 shapes, 1 selected/.test(landed); i++) {
      await page.waitForTimeout(250);
      const views = page.frames().filter((f) => !f.isDetached() && f.url().includes(`/apps/${APP}/`));
      landed = (await Promise.all(views.map((f) => label(f).catch(() => "")))).find((s) => /1 selected/.test(s)) ?? "";
    }
    assert.equal(landed, "Canvas with 2 shapes, 1 selected", "the linked shape is selected in the Canvas that opened");
  });
} finally {
  await t.close();
  await model.close();
}
done(t.errors.filter((e) => !consoleOk(e)));
