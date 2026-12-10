// Expected homes of the original nine default-on switches. The row ids stay stable for old links.
export const PREFERENCE_SECTIONS = new Map([
  ["kin", "General"], ["gravity", "General"], ["bar", "General"], ["premended", "General"],
  ["point", "Appearance"], ["a11ypreview", "Appearance"],
  ["touch", "Privacy and data"], ["receipt", "Privacy and data"],
  ["tide", "Notifications"],
]);

/** Open the owning section without reloading the shell, including while a notice is on screen. */
export async function openFeature(page, id) {
  const nav = page.locator(".set-layout nav:visible").first();
  if (!(await nav.isVisible())) await page.getByRole("button", { name: "Settings", exact: true }).first().click();
  const name = PREFERENCE_SECTIONS.get(id) ?? "Labs";
  const tab = nav.getByRole("button", { name, exact: true }).first();
  if ((await tab.getAttribute("aria-current")) !== "page") await tab.click();
  // Labs initially draws disabled switches while it reads the host.
  await page.locator(`[data-setting="lab-${id}"] [role=switch]:not([disabled])`).waitFor();
}

export function featureControls(page, boot) {
  const labSwitch = (id) => page.locator(`[data-setting="lab-${id}"] [role=switch]`);
  const setLab = async (id, on) => {
    await openFeature(page, id);
    const sw = labSwitch(id);
    await sw.scrollIntoViewIfNeeded();
    if ((await sw.getAttribute("aria-checked")) !== String(on)) await sw.click();
    await page.locator(`[data-setting="lab-${id}"] [role=switch][aria-checked="${on}"]:not([disabled])`).waitFor();
    await page.waitForTimeout(400);
  };
  const reloaded = async (id) => {
    await page.reload();
    await boot();
    await openFeature(page, id);
    return (await labSwitch(id).getAttribute("aria-checked")) === "true";
  };
  return { labSwitch, setLab, reloaded };
}
