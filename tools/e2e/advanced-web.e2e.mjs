// A bigger web app with its database in the page, from `mini app new` to its removal, in Mini's own window (docs/design/advanced-apps.md,
// way 3): words, an item's own screen, an action beside the open screen, Mini gone and back, a second workspace, an update that changes the
// data, going back, and removed with and without its data.
//   CHROME=/path/to/chromium node tools/e2e/advanced-web.e2e.mjs [--binary target/debug/mini]
// Needs Node 22.18 or newer. No package is fetched and no model is asked. Not exercised: thousands of rows (the starter's own tests do) and
// two windows at once.
import { join } from "node:path";
import { check, done } from "./lib.mjs";
import { mini, must, project, sleep } from "./advanced-rig.mjs";

const id = "dev.local.shelf-web";
let p, m;
try {
  p = project("shelf-web", "react-web");
  m = await mini(id, "Shelf Web");
  // A row of the list is a link: the name, and the note after it.
  const row = (name) => m.app().getByRole("link", { name });
  let first;
  await check("the starter passes its own tests, is built, checked and packed, and its action runs in a throwaway Mini", async () => {
    p.run(process.execPath, ["--test", "src/**/*.test.ts"]);
    first = p.pack("0.1.0");
    const out = JSON.parse(p.run(m.host.binary, ["app", "call", ".", "shelfweb.items.add.v1", '{"name":"Tea"}']));
    must(out.status === "ok" && out.output.id, out);
  });

  await check("what is typed is kept: an item, its note, the words looked for, and all of it when the app is opened again", async () => {
    await m.install(first);
    await m.open();
    await m.add("Tea");
    await m.add("Rice");
    await m.shows("Rice", "Tea");
    await row("Tea").click();
    await m.app().getByLabel("Note").fill("green");
    await m.app().getByRole("button", { name: "Save", exact: true }).click();
    await m.app().getByLabel("Search").fill("GREEN");
    await m.app().getByText("1 of 2").waitFor();
    await m.open();
    await m.shows("Rice", "Tea green");
  });

  await check("the agent's action shows on the open screen at once, and a wrong ask is told as one, not as a fault of the app", async () => {
    must((await m.action("shelfweb.items.add.v1", { name: "Salt" })).status === "ok", "the action failed");
    await row("Salt").waitFor();
    const { error } = await m.action("shelfweb.items.add.v1", { name: " " });
    must(error?.code === "invalid_input" && error.message === "Fill in the name.", error);
  });

  await check("with Mini gone the app says what is not saved, and saves it by itself when Mini is back", async () => {
    await m.host.stop();
    await m.add("Oats");
    await m.app().getByText("1 change is not saved yet.").waitFor();
    await m.host.restart();
    await m.app().getByText("Saved", { exact: true }).waitFor({ timeout: 30_000 });
    await m.open();
    await row("Oats").waitFor();
  });

  await check("another workspace has its own data, and the first is as it was", async () => {
    const one = m.host.workspaceId, two = (await m.call("POST", "/api/v1/local/workspaces", { name: "Second", folder: join(m.profile(), "..") })).body.id;
    await m.switchTo(two);
    await m.app().getByText("No items yet.").waitFor();
    await m.add("Only here");
    await m.shows("Only here");
    await m.switchTo(one);
    await row("Oats").waitFor();
    must((await row("Only here").count()) === 0, "it shows the other workspace's item");
  });

  await check("an update brings the data into its new shape, and going back brings the earlier data", async () => {
    p.edit("src/db/schema.ts", (s) => s.replace("  version: 1,", "  version: 2,").replace(/^ {2}\/\/ upgrade:.*$/m, "  upgrade: { 2: (t) => { for (const i of [...t.items.all()]) t.items.update(i.id, { name: `${i.name} M` }); } },"));
    await m.install(p.pack("0.2.0", 1));
    await row("Oats M").waitFor();
    await m.back();
    await row(/^Oats$/).waitFor();
    await m.add("Beans");
    await row("Beans").waitFor();
  });

  await check("removed without its data, it finds it again; removed with it, it starts empty", async () => {
    await sleep(500); // what was typed last is stored
    must((await m.call("DELETE", `/api/v1/apps/${id}`)).status < 300, "it was not removed");
    await m.install(first);
    await m.open();
    await row("Beans").waitFor();
    must((await m.call("DELETE", `/api/v1/apps/${id}?purge=1`)).status < 300, "it was not removed");
    await m.install(first);
    await m.open();
    await m.app().getByText("No items yet.").waitFor();
  });
} finally {
  await m?.close();
  p?.gone();
}
done(m.problems);
