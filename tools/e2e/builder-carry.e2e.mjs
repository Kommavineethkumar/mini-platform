// Copy an app to another workspace, for real (docs/design/builder-carry.md): Asha makes an app in Personal, copies it to the team's
// workspace, opens it there, changes the first one and brings the copy up to it.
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
  const carry = async () => { await more(); await builder().getByRole("menuitem", { name: "Copy to another workspace…" }).click(); await until("what is known there", async () => !(await asha.box().locator("button.primary, .btn.primary").last().isDisabled())); };
  const header = async () => (await builder().locator("header").first().textContent()).replace(/\s+/g, " ");
  await asha.call("PUT", "/contexts/active", { workspace: personal.id });
  await asha.view.reload();

  await check("nothing about it shows until the lab is on", async () => {
    await asha.build("A list of orders", [plan("Orders"), answer("Orders", "Orders")], 1);
    await more();
    must(!(await builder().getByRole("menu").textContent()).includes("another workspace"), "the row shows with the lab off");
    await asha.view.keyboard.press("Escape");
    await asha.call("PUT", `/apps/${BUILDER}/settings`, { labsCarry: true });
    await sleep(500);
  });
  await check("the window says what goes and what stays, and copies in one press", async () => {
    await carry();
    const said = await text();
    for (const words of ["Copy Orders to another workspace", sales.name, "Acme", "version 1", "What people put in it", `Only you see it in ${sales.name}`]) must(said.includes(words), `it does not say "${words}": ${said}`);
    await asha.picture("1-window");
    await asha.view.emulateMedia({ colorScheme: "dark" }); await asha.view.setViewportSize({ width: 420, height: 760 });
    await asha.picture("2-window-dark-narrow");
    await asha.view.emulateMedia({ colorScheme: "light" }); await asha.view.setViewportSize({ width: 1280, height: 820 });
    await asha.press(`Copy to ${sales.name}`);
    await asha.view.getByText(`Orders is in ${sales.name} too.`).first().waitFor();
    await asha.picture("3-done");
  });
  await check("a copy that is there is brought to the next version, as one more version of it", async () => {
    await asha.build("Call it Orders this week", [answer("Orders", "Orders this week")], 2);
    await carry();
    must((await text()).includes(`${sales.name} has a copy from version 1.`), await text());
    await asha.picture("4-again");
    await asha.press("Bring it to version 2");
    await asha.view.getByText(`Orders in ${sales.name} has version 2 now.`).first().waitFor();
  });
  await check("Open it there goes to the other workspace, with Builder on the copy", async () => {
    const first = builder();
    await asha.view.getByRole("button", { name: "Open it there", exact: true }).last().click();
    await until("the other workspace", async () => (await asha.call("GET", "/contexts")).active.workspace === sales.id);
    // The first app is at version 2 as well: the copy is in a Builder of its own.
    await until("the copy", async () => builder() && builder() !== first && (await header()).includes("Version 2"));
    await asha.picture("5-there");
    await builder().getByRole("button", { name: "Undo", exact: true }).click();
    await until("the version before", async () => (await header()).includes("Version 1"));
  });
});
