// Copy an app to another workspace, for real (docs/design/builder-carry.md): Asha makes an app in Personal, copies it to the team's
// workspace, opens it there, changes the first one and brings the copy up to it. Last, the first one moves there, and Undo brings it back. Then the copy is changed there and goes back to
// Personal, both are changed and put together, and the copy gets that version from its own window.
//   CHROME=/path/to/chromium node tools/e2e/builder-carry.e2e.mjs [--binary target/debug/mini] [--builder FILE.minipkg] [--out DIR]
// `--builder` puts in a Builder that was packed after the program was built. With MINI_DEV_UI the shell comes from a folder.
// Not exercised: a model writing the app (a stand-in on this computer answers with fixed pages).
import { readFileSync } from "node:fs";
import { answer, BUILDER, check, must, plan, run, sleep, team, until } from "./builder-rig.mjs";

const at = process.argv.indexOf("--builder"), own = at > 0 ? process.argv[at + 1] : undefined;
await run(async () => {
  const { all: [asha] } = await team(["Asha"]);
  if (own) {
    await asha.call("DELETE", `/apps/${BUILDER}?scope=user`);
    const r = await asha.call("POST", "/apps/install", { source: { kind: "bytes", base64: readFileSync(own).toString("base64") }, scope: { kind: "user" } });
    if (r.status === "review") await asha.call("POST", "/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.map((c) => c.id) });
  }
  const tree = await asha.call("GET", "/contexts"), personal = tree.local[0], sales = tree.accounts[0].orgs[0].workspaces[0];
  const text = async () => (await asha.box().textContent()).replace(/\s+/g, " ");
  const builder = () => asha.frame(BUILDER);
  const more = async () => { await builder().getByRole("button", { name: "More", exact: true }).click(); };
  const carry = async () => { await more(); await builder().getByRole("menuitem", { name: "Move or copy to another workspace…" }).click(); await until("what is known there", async () => !(await asha.box().locator("button.primary, .btn.primary").last().isDisabled())); };
  /** A button on the notice in front: the ones before it lie behind it and take no press. */
  const notice = (label) => asha.view.locator(".mini-toast:not([inert])").getByRole("button", { name: label, exact: true });
  const header = async () => (await builder().locator("header").first().textContent()).replace(/\s+/g, " ");
  await asha.call("PUT", "/contexts/active", { workspace: personal.id });
  await asha.view.reload();

  await check("nothing about it shows with the setting off", async () => {
    await asha.call("PUT", `/apps/${BUILDER}/settings`, { labsCarry: false });
    await asha.build("A list of orders", [plan("Orders"), answer("Orders", "Orders")], 1);
    await more();
    must(!(await builder().getByRole("menu").textContent()).includes("another workspace"), "the row shows with the setting off");
    await asha.view.keyboard.press("Escape");
    await asha.call("PUT", `/apps/${BUILDER}/settings`, { labsCarry: true });
    await sleep(500);
  });
  await check("the window says what goes and what stays, and copies in one press", async () => {
    await carry();
    const said = await text();
    for (const words of ["Move or copy Orders to another workspace", "Who can see it there", "Only me", sales.name, "Acme", "version 1", "What people put in it", `Only you see it in ${sales.name}`]) must(said.includes(words), `it does not say "${words}": ${said}`);
    await asha.picture("1-window");
    await asha.view.emulateMedia({ colorScheme: "dark" }); await asha.view.setViewportSize({ width: 420, height: 760 });
    await asha.picture("2-window-dark-narrow");
    await asha.view.emulateMedia({ colorScheme: "light" }); await asha.view.setViewportSize({ width: 1280, height: 820 });
    await asha.press(`Copy to ${sales.name}`);
    await asha.view.getByText(`Orders is in ${sales.name} too.`).first().waitFor();
    await asha.picture("3-done");
  });
  await check("a copy that is there is brought to the next version, as one more version of it", async () => {
    await asha.build("Call it Weekly list", [answer("Orders", "Weekly list")], 2);
    await carry();
    must((await text()).includes(`${sales.name} has a copy from version 1.`), await text());
    await asha.picture("4-again");
    await asha.press("Bring it to version 2");
    await asha.view.getByText(`Orders in ${sales.name} has version 2 now.`).first().waitFor();
  });
  await check("Open it there goes to the other workspace, with Builder on the copy", async () => {
    const first = builder();
    await notice("Open it there").click();
    await until("the other workspace", async () => (await asha.call("GET", "/contexts")).active.workspace === sales.id);
    // The first app is at version 2 as well: the copy is in a Builder of its own.
    await until("the copy", async () => builder() && builder() !== first && (await header()).includes("Version 2"));
    await asha.picture("5-there");
    await builder().getByRole("button", { name: "Undo", exact: true }).click();
    await until("the version before", async () => (await header()).includes("Version 1"));
  });

  // Builder keeps a change after a short pause.
  const go = async (id, where = {}) => { await sleep(1000); await asha.call("PUT", "/contexts/active", { ...where, workspace: id }); await asha.view.reload(); await until("the shell", async () => (await asha.call("GET", "/contexts")).active.workspace === id); await asha.view.getByRole("button", { name: "Builder", exact: true }).first().waitFor(); };
  const openOrders = async (version) => {
    await asha.view.getByText("Orders", { exact: true }).first().click();
    await until(`version ${version} of the app`, async () => builder() && await builder().locator("header").count() && (await header()).includes(`Version ${version}`));
  };
  // One page with two places far enough apart to change by themselves.
  const page = (name, top, end) => answer(name, top).replace("</body>", `<p>1</p>\n<p>2</p>\n<p>3</p>\n<footer>${end}</footer>\n</body>`);
  const shows = async (words) => until(`the app to say "${words}"`, async () => (await Promise.all(asha.view.frames().map((f) => f.locator("body").textContent().catch(() => "")))).some((t) => t.includes(words)));
  await check("a copy that was changed goes back to the app it was copied from, as its next version", async () => {
    await builder().getByRole("button", { name: "Redo", exact: true }).click();
    await until("the version after", async () => (await header()).includes("Version 2"));
    await asha.build("Call it Team list", [page("Orders", "Team list", "End")], 3);
    await carry();
    must((await text()).includes(`${personal.name} has the app this was copied from.`), await text());
    await asha.picture("6-back");
    await asha.press("Bring it to this version");
    await asha.view.getByText(`Orders in ${personal.name} has version 3 now.`).first().waitFor();
  });
  await check("changes on both sides are put together in one version there", async () => {
    await asha.build("Call it Garden list", [page("Orders", "Garden list", "End")], 4);
    await go(personal.id); await openOrders(3);
    await asha.build("Put a line at the end", [page("Orders", "Team list", "Thank you")], 4);
    await go(sales.id, { account: tree.accounts[0].id, org: tree.accounts[0].orgs[0].id }); await openOrders(4);
    await carry();
    must((await text()).includes("Try it there before you use it"), await text());
    await asha.picture("7-both");
    await asha.view.emulateMedia({ colorScheme: "dark" }); await asha.view.setViewportSize({ width: 420, height: 760 });
    await asha.picture("8-both-dark-narrow");
    await asha.view.emulateMedia({ colorScheme: "light" }); await asha.view.setViewportSize({ width: 1280, height: 820 });
    await asha.press("Put both together");
    await asha.view.getByText(`Orders in ${personal.name} has version 5 now.`).first().waitFor();
  });
  await check("the copy gets that version from its own window, and Builder shows it at once", async () => {
    await carry();
    must((await text()).includes(`The app this was copied from was changed in ${personal.name}, and nothing is new here.`), await text());
    await asha.picture("9-fetch");
    await asha.press("Bring this app to version 5");
    await until("the new version in the open Builder", async () => (await header()).includes("Version 5"));
    await shows("Garden list"); await shows("Thank you");
    await asha.picture("10-fetched");
    await carry();
    must((await text()).includes(`${personal.name} has this version already`), await text());
    await asha.view.keyboard.press("Escape");
  });
  await check("an app moves to the other workspace, and Undo brings it back", async () => {
    await go(personal.id); await openOrders(5);
    await carry();
    await asha.press("Move");
    await asha.view.getByText(`Moved “Orders” to ${sales.name}.`).first().waitFor();
    await until("the app to be gone from here", async () => (await builder().locator("body").textContent()).includes("1 app was moved to another workspace."));
    await asha.picture("11-moved");
    await notice("Undo").click();
    await until("the app to be back", async () => !(await builder().locator("body").textContent()).includes("was moved to another workspace"));
  });
});
