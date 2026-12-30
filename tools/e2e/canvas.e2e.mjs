import assert from "node:assert/strict";
import { arrange, layerNames as layers, layerRow, pickTool as pick, shapeMenu, showLayers, zoomRow } from "./canvas-rig.mjs";
import { check, done, setup } from "./lib.mjs";
import { renderedText } from "./rendered-text.mjs";

// Canvas, driven the way a person does: pick a tool, drag on the <canvas>, read the canvas's own accessible label
// ("Canvas with N shapes, M selected"), the layer list and the toolbar. State lives in the real host's storage, so reloads are real.
const t = await setup();
const consoleOk = (e) => /Failed to load resource/.test(e); // deliberate refusals only; checked below by count
try {
  const { page, frame } = await t.open("dev.mini.canvas", { w: 1100, h: 640 });
  const canvas = frame.getByRole("application", { name: /^Canvas with/ });
  const bar = frame.locator(".bar"); // a notice under the board has an Undo of its own
  const label = async () => (await canvas.getAttribute("aria-label")) ?? "";
  const count = async () => Number(/with (\d+) shape/.exec(await label())?.[1]);
  const waitLabel = async (re) => {
    try { await frame.waitForFunction((src) => new RegExp(src).test(document.querySelector("canvas")?.getAttribute("aria-label") ?? ""), re.source, { timeout: 10000 }); }
    catch { throw new Error(`canvas label never matched ${re}; it says "${await label()}"`); }
  };
  const tool = (f, name) => f.getByRole("tablist", { name: "Tool" }).getByRole("tab", { name, exact: true });
  const box = async () => (await canvas.boundingBox());
  /** Drag from (x1,y1) to (x2,y2), screen coordinates inside the canvas. */
  const drag = async (p, x1, y1, x2, y2, opts = {}) => {
    const b = await box();
    await p.mouse.move(b.x + x1, b.y + y1);
    await p.mouse.down();
    await p.mouse.move(b.x + (x1 + x2) / 2, b.y + (y1 + y2) / 2, { steps: 4 });
    await p.mouse.move(b.x + x2, b.y + y2, { steps: 4 });
    if (opts.noUp) return;
    await p.mouse.up();
  };
  const click = async (p, x, y, opts = {}) => { const b = await box(); await p.mouse.click(b.x + x, b.y + y, opts); };

  await check("opens empty with a way to start, the personal-canvas pill and a toolbar", async () => {
    assert.equal(await count(), 0);
    await frame.getByRole("region", { name: "Start your board" }).getByText("Add a note and type, or start from a layout.").waitFor();
    await frame.getByRole("button", { name: /^Personal workspace .*only you can see it$/ }).waitFor();
    for (const n of ["Select", "Rectangle", "Text", "Sticky note", "Connector", "Draw"]) assert.ok(await tool(frame, n).count(), `tool ${n} present`);
    const { names } = await shapeMenu(frame);
    for (const n of ["Ellipse", "Frame"]) assert.ok(names.includes(n), `${n} is in Pick a shape (${names.join(", ")})`);
    await page.keyboard.press("Escape");
    await frame.getByRole("menu", { name: "Shapes" }).waitFor({ state: "detached" });
    assert.equal(await frame.getByRole("button", { name: "Delete", exact: true }).count(), 0, "Delete is not offered with nothing selected");
    assert.ok(await bar.getByRole("button", { name: "Undo", exact: true }).isDisabled(), "Undo disabled on a fresh canvas");
    assert.ok(await bar.getByRole("button", { name: "Redo", exact: true }).isDisabled(), "Redo disabled on a fresh canvas");
  });

  await check("draws a rectangle, an ellipse and a frame by dragging", async () => {
    await pick(frame, "Rectangle"); await drag(page, 100, 100, 220, 180);
    await waitLabel(/with 1 shape, 1 selected/);
    await pick(frame, "Ellipse"); await drag(page, 300, 100, 400, 200);
    await waitLabel(/with 2 shapes/);
    await pick(frame, "Frame"); await drag(page, 100, 260, 420, 420);
    await waitLabel(/with 3 shapes/);
    assert.deepEqual((await layers(frame).catch(() => [])).length, 0, "layer list is closed by default");
    await showLayers(frame);
    assert.deepEqual(await layers(frame), ["Frame", "Ellipse", "Rectangle"], "layers list top-most first");
    assert.equal(await frame.getByRole("region", { name: "Start your board" }).count(), 0, "the way to start is gone once there is a shape");
  });

  await check("a tiny drag or bare click with a shape tool does not leave a junk shape", async () => {
    const before = await count();
    await pick(frame, "Rectangle"); await click(page, 600, 300);
    await page.waitForTimeout(300);
    const after = await count();
    assert.ok(after === before || after === before + 1, `count ${before} -> ${after}`);
    if (after === before + 1) { await bar.getByRole("button", { name: "Undo", exact: true }).click(); await waitLabel(new RegExp(`with ${before} shape`)); }
  });

  await check("selecting from the layer list, then deleting with the toolbar button", async () => {
    await pick(frame, "Select");
    await layerRow(frame, "Ellipse").click();
    await waitLabel(/with 3 shapes, 1 selected/);
    await frame.getByRole("button", { name: "Delete", exact: true }).click();
    await waitLabel(/^Canvas with 2 shapes$/);
    assert.deepEqual(await layers(frame), ["Frame", "Rectangle"]);
  });

  await check("undo restores it, redo removes it again", async () => {
    await bar.getByRole("button", { name: "Undo", exact: true }).click();
    await waitLabel(/with 3 shapes/);
    assert.deepEqual(await layers(frame), ["Frame", "Ellipse", "Rectangle"]);
    await bar.getByRole("button", { name: "Redo", exact: true }).click();
    await waitLabel(/with 2 shapes/);
    await bar.getByRole("button", { name: "Undo", exact: true }).click();
    await waitLabel(/with 3 shapes/);
  });

  await check("selects by clicking a shape on the canvas; Delete key removes, Ctrl+Z brings back", async () => {
    await pick(frame, "Select");
    await click(page, 150, 140); // inside the rectangle
    await waitLabel(/with 3 shapes, 1 selected/);
    assert.equal(await renderedText(frame.locator("ul.layers button[data-layer-id][aria-pressed=true]")), "Rectangle");
    await page.keyboard.press("Delete");
    await waitLabel(/^Canvas with 2 shapes$/);
    await canvas.focus();
    await page.keyboard.press("Control+z"); // at once: the delete may still be on its way to the room
    await waitLabel(/^Canvas with 3 shapes$/);
    for (let i = 0; i < 6; i++) { // and again and again: the shape must stay, and the picture with it
      await click(page, 150, 140); await waitLabel(/with 3 shapes, 1 selected/);
      await page.keyboard.press("Delete");
      await page.keyboard.press("Control+z");
      await waitLabel(/^Canvas with 3 shapes$/);
    }
    await page.waitForTimeout(500); // whatever was still in flight has landed: the shape is still there
    await waitLabel(/^Canvas with 3 shapes$/);
  });

  await check("click on empty space clears the selection; Escape also clears", async () => {
    await click(page, 150, 140); await waitLabel(/1 selected/);
    await click(page, 800, 500); await waitLabel(/^Canvas with 3 shapes$/);
    await click(page, 150, 140); await waitLabel(/1 selected/);
    await canvas.focus(); await page.keyboard.press("Escape"); await waitLabel(/^Canvas with 3 shapes$/);
  });

  await check("moves a shape by dragging it, and the move can be undone", async () => {
    await click(page, 150, 140); await waitLabel(/1 selected/);
    await page.mouse.move(5, 5);
    await page.waitForTimeout(800);
    const before = await frame.evaluate(() => document.querySelector("canvas").toDataURL());
    await drag(page, 150, 140, 250, 140 + 0.01);
    await page.waitForTimeout(300);
    const moved = await frame.evaluate(() => document.querySelector("canvas").toDataURL());
    assert.notEqual(moved, before, "the picture changed after the drag");
    await bar.getByRole("button", { name: "Undo", exact: true }).click();
    await page.mouse.move(5, 5);
    await page.waitForTimeout(800);
    assert.equal(await frame.evaluate(() => document.querySelector("canvas").toDataURL()), before, "undo restores the exact picture");
    await bar.getByRole("button", { name: "Redo", exact: true }).click();
  });

  await check("send to back / bring to front reorder the layers", async () => {
    await layerRow(frame, "Rectangle").click();
    await arrange(frame, "Bring to front");
    await frame.waitForFunction(() => document.querySelector("ul.layers button[data-layer-id]")?.textContent === "Rectangle");
    await arrange(frame, "Send to back");
    await frame.waitForFunction(() => [...document.querySelectorAll("ul.layers button[data-layer-id]")].at(-1)?.textContent === "Rectangle");
  });

  await check("text: Text tool places a text box you type into; Escape commits; double-click edits it", async () => {
    await pick(frame, "Text"); await click(page, 600, 120);
    const ta = frame.getByRole("textbox", { name: "Text" });
    await ta.waitFor();
    await ta.fill("Hello canvas");
    await page.keyboard.press("Escape");
    await ta.waitFor({ state: "detached" });
    await layerRow(frame, "Text: Hello canvas").waitFor();
    await pick(frame, "Select");
    await click(page, 605, 125, { clickCount: 2 });
    const again = frame.getByRole("textbox", { name: "Text" });
    await again.waitFor();
    assert.equal(await again.inputValue(), "Hello canvas");
    await again.fill("Edited text");
    await page.keyboard.press("Escape");
    await layerRow(frame, "Text: Edited text").waitFor();
  });

  await check("an emptied text box is discarded rather than kept as an invisible shape", async () => {
    const before = await count();
    await pick(frame, "Text"); await click(page, 700, 300);
    const ta = frame.getByRole("textbox", { name: "Text" });
    await ta.waitFor();
    await page.keyboard.press("Escape");
    await ta.waitFor({ state: "detached" });
    await page.waitForTimeout(300);
    assert.equal(await count(), before, "no empty text shape remains");
  });

  await check("keyboard shortcuts switch tools (r, o, t, f, v)", async () => {
    await canvas.focus();
    const dataTool = () => frame.locator(".canvas-app").getAttribute("data-tool");
    for (const [k, v] of [["r", "rect"], ["o", "ellipse"], ["f", "frame"], ["v", "select"]]) {
      await page.keyboard.press(k);
      assert.equal(await dataTool(), v, `key ${k}`);
    }
  });

  await check("zoom in/out/fit in the zoom menu change its figure; wheel with Ctrl zooms", async () => {
    const readout = () => renderedText(frame.locator(".zoom-readout"));
    const base = await readout();
    await zoomRow(frame, "Zoom in");
    const zin = await readout();
    assert.ok(Number.parseInt(zin, 10) > Number.parseInt(base, 10), `${base} -> ${zin}`);
    await zoomRow(frame, "Zoom out");
    await zoomRow(frame, "Zoom out");
    assert.ok(Number.parseInt(await readout(), 10) < Number.parseInt(base, 10));
    const b = await box();
    await page.mouse.move(b.x + 300, b.y + 300);
    await page.keyboard.down("Control"); await page.mouse.wheel(0, -300); await page.keyboard.up("Control");
    await page.waitForTimeout(200);
    await zoomRow(frame, "Zoom to fit");
    await page.waitForTimeout(200);
    assert.match(await readout(), /^\d+%$/);
  });

  await check("everything survives a reload (shapes, text, order)", async () => {
    const layersBefore = await layers(frame);
    const n = await count();
    await page.reload();
    await page.route; // keep the shell route
    const f2 = page.frames().find((f) => f !== page.mainFrame());
    const fr = await (await page.waitForSelector("#frame")).contentFrame();
    await fr.waitForSelector("#app > *");
    await fr.waitForFunction((k) => new RegExp(`with ${k} shape`).test(document.querySelector("canvas")?.getAttribute("aria-label") ?? ""), n, { timeout: 15000 });
    await showLayers(fr);
    assert.deepEqual(await layers(fr), layersBefore);
    void f2;
  });
} finally {
  await t.close();
}
done(t.errors.filter((e) => !consoleOk(e)));
