// Where the Canvas's controls are, shared by the canvas*.e2e scripts, so a control that moves is followed in one place.
// `f` is the app's frame, as `open` of lib.mjs gives it.

const row = (f, name) => f.locator("[role=menuitem], [role=menuitemcheckbox], [role=menuitemradio]").filter({ hasText: name }).first();

/** A row of the toolbar's More menu, or of the longer list its last row opens. */
export async function fromMore(f, name) {
  // The header has the only button called just "More" until a selection has a bar of its own.
  await f.locator(".bar").getByRole("button", { name: "More", exact: true }).click();
  await row(f, "Command menu").waitFor();
  if (!(await row(f, name).count())) await row(f, /^More…$/).click();
  await row(f, name).click();
}

/** Layers, beside the board. */
export async function showLayers(f) {
  if (!(await f.locator("ul.layers").count())) await fromMore(f, /^Layers$/);
  await f.locator("ul.layers").waitFor();
}

/** A tool by its name: on the toolbar, or under Pick a shape beside it. */
export async function pickTool(f, name) {
  const tab = f.getByRole("tablist", { name: "Tool" }).getByRole("tab", { name, exact: true });
  if (await tab.count()) return tab.click();
  await f.getByRole("button", { name: "Pick a shape", exact: true }).click();
  await row(f, new RegExp(`^${name}`)).click();
}

/** A row of the menu behind the zoom number. */
export async function zoomTo(f, name) {
  await f.getByRole("button", { name: /^Zoom, now/ }).click();
  await row(f, name).click();
}

/** The board is there and nothing is on it: its first card offers ways to start. */
export const emptyBoard = (f) => f.getByRole("button", { name: "Add a sticky note", exact: true }).waitFor();

/** The names in Layers, the shape on top first. */
export const layerNames = (f) => f.locator("ul.layers .layer-name").allTextContents();
/** Undo and Redo of the toolbar: a notice about a delete has an Undo of its own. */
export const travel = (f, name) => f.locator(".bar").getByRole("button", { name, exact: true });
/** Waits until Layers lists just these: a row that goes shrinks away first. */
export async function layersAre(f, names) {
  await f.waitForFunction((want) => JSON.stringify([...document.querySelectorAll("ul.layers .layer-name")].map((x) => x.textContent)) === want, JSON.stringify(names), { timeout: 5000 })
    .catch(async () => { throw new Error(`Layers says ${JSON.stringify(await layerNames(f))}, not ${JSON.stringify(names)}`); });
}
