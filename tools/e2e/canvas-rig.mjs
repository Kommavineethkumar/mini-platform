// Shared by the end-to-end checks of the Canvas: where its bar and menus keep things today (BoardView.tsx, boardMenus.tsx).
const row = (frame, name) => frame.getByRole("menuitem", { name, exact: true });
/** A press on one row of the bar's More menu, also when it waits behind "More…". */
export async function moreRow(frame, name) {
  await frame.locator(".bar").getByRole("button", { name: "More", exact: true }).click();
  await row(frame, "Command menu").waitFor();
  if (!(await row(frame, name).count())) await row(frame, "More…").click();
  await row(frame, name).click();
}
/** The names of the shapes in "Pick a shape", beside the tools of the bar. */
export async function shapeMenu(frame) {
  await frame.getByRole("button", { name: "Pick a shape", exact: true }).click();
  const menu = frame.getByRole("menu", { name: "Shapes" });
  await menu.waitFor();
  return { menu, names: (await menu.locator(".shape-pick").allTextContents()).map((s) => s.trim()) };
}
/** Takes a tool the way a person does: from the bar, or from "Pick a shape" when it is one of those. */
export async function pickTool(frame, name) {
  const tab = frame.getByRole("tablist", { name: "Tool" }).getByRole("tab", { name, exact: true });
  if (await tab.count()) { await tab.click(); return; }
  await (await shapeMenu(frame)).menu.locator(".shape-pick").getByText(name, { exact: true }).click();
}
export const layerRow = (frame, words) => frame.locator("ul.layers button[data-layer-id]", { hasText: words });
export async function showLayers(frame) {
  if (!(await frame.locator("ul.layers").count())) await moreRow(frame, "Layers");
  await frame.locator("ul.layers").waitFor();
}
/** The names in Layers, front first. */
export const layerNames = async (frame) => (await frame.locator("ul.layers li:not([data-exit]) button[data-layer-id]").allTextContents()).map((s) => s.trim());
/** A press on one row of the zoom figure's menu. */
export async function zoomRow(frame, name) {
  await frame.getByRole("button", { name: /^Zoom, now/ }).click();
  await row(frame, name).click();
}
/** A press on one row of the selection's Arrange menu, also when it waits behind "More…". */
export async function arrange(frame, name) {
  await frame.getByRole("button", { name: "Arrange", exact: true }).click();
  await row(frame, "Bring to front").waitFor();
  if (!(await row(frame, name).count())) await row(frame, "More…").click();
  await row(frame, name).click();
}
