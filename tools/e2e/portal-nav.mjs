// Portal keeps its admin and operator pages behind a closed "Admin" row in the side nav (it opens on its own only when
// one of them is the open page or has a count waiting). Checks that open those pages go through `portalNav`.

/** The Portal side-nav button `name` (a string matches exactly) in Portal frame `f`, visible: opens the Admin row first
 *  when the button sits hidden inside it. */
export async function portalNav(f, name, { timeout = 15000 } = {}) {
  const nav = f.getByRole("button", { name, exact: typeof name === "string" }).first();
  await f.getByRole("navigation").first().waitFor({ timeout: 30000 });
  // The Admin row opens itself once its count arrives, so a click made on "closed" can land after that and close it
  // again. Read the state again after every click and press only while the button is still hidden.
  for (const end = Date.now() + timeout; !(await nav.isVisible().catch(() => false)) && Date.now() < end;) {
    // A count badge is read straight after the label ("Admin77 waiting"), so there is no word boundary to match on.
    const admin = f.getByRole("button", { name: /^Admin(?![A-Za-z])/ }).first();
    if ((await admin.getAttribute("aria-expanded", { timeout: 2000 }).catch(() => null)) === "false") await admin.click({ timeout: 5000 }).catch(() => {});
    await new Promise((r) => setTimeout(r, 500));
  }
  await nav.waitFor({ state: "visible", timeout });
  return nav;
}
