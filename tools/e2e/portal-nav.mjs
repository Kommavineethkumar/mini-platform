// Portal keeps its admin and operator pages behind a closed "Admin" row in the side nav (it opens on its own only when
// one of them is the open page or has a count waiting). Checks that open those pages go through `portalNav`.

/** The Portal side-nav button `name` (a string matches exactly) in Portal frame `f`, visible: opens the Admin row first
 *  when the button sits hidden inside it. */
export async function portalNav(f, name, { timeout = 15000 } = {}) {
  const nav = f.getByRole("button", { name, exact: typeof name === "string" }).first();
  await f.getByRole("navigation").first().waitFor({ timeout: 30000 });
  if (!(await nav.isVisible().catch(() => false))) {
    const admin = f.getByRole("button", { name: /^Admin\b/ }).first();
    if ((await admin.getAttribute("aria-expanded", { timeout }).catch(() => null)) === "false") await admin.click({ timeout });
  }
  await nav.waitFor({ state: "visible", timeout });
  return nav;
}
