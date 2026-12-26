// Copy a project to another workspace, for real (docs/design/projects.md, "Copying a project to another workspace"): Asha has a project
// in Personal with a page, a note and an app made in it, copies it to the team's workspace, opens it there, and copies it again later, when one app fails at first.
//   CHROME=/path/to/chromium node tools/e2e/project-carry.e2e.mjs [--binary target/debug/mini] [--builder FILE.minipkg] [--out DIR]
// `--builder` puts in a Builder that was packed after the program was built. With MINI_DEV_UI the shell comes from a folder.
// The page and the note are put in the saved project, not opened. Not exercised: a model writing the app (a stand-in answers with fixed pages).
import { readFileSync } from "node:fs";
import { answer, BUILDER, check, must, plan, replies, run, sleep, team, until } from "./builder-rig.mjs";

const at = process.argv.indexOf("--builder"), own = at > 0 ? process.argv[at + 1] : undefined;
await run(async () => {
  const { all: [asha] } = await team(["Asha"]);
  if (own) {
    await asha.call("DELETE", `/apps/${BUILDER}?scope=user`);
    const r = await asha.call("POST", "/apps/install", { source: { kind: "bytes", base64: readFileSync(own).toString("base64") }, scope: { kind: "user" } });
    if (r.status === "review") await asha.call("POST", "/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.map((c) => c.id) });
  }
  const { view } = asha, builder = () => asha.frame(BUILDER), side = () => view.locator(".pj-list"), head = () => view.locator(".pj-head");
  const words = async (l) => (await l.first().textContent()).replace(/\s+/g, " ");
  const tree = await asha.call("GET", "/contexts"), personal = tree.local[0], sales = tree.accounts[0].orgs[0].workspaces[0];
  const saved = (ws) => view.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null")?.projects ?? [], `mini.projects.v1.${ws}`);
  const openWindow = async () => {
    await head().getByRole("button", { name: "More for Trip" }).click();
    await view.getByRole("menuitem", { name: "Copy to another workspace…" }).click();
    await until("what is known there", async () => await asha.box().getByRole("button", { name: `Copy to ${sales.name}`, exact: true }).isEnabled());
  };
  await asha.call("PUT", "/contexts/active", { workspace: personal.id });
  await asha.call("PUT", "/settings", { "labs.projects": true });
  await asha.call("PUT", `/apps/${BUILDER}/settings`, { labsCarry: true });
  await view.evaluate(([key, value]) => localStorage.setItem(key, value), [`mini.projects.v1.${personal.id}`, JSON.stringify({ v: 1, projects: [{
    id: "pj_trip0001", name: "Trip", color: "green", about: "A week in Lisbon in May with four friends.", apps: [], openedAt: 1, createdAt: 1,
    env: { kind: "research", guide: "Say where each finding came from.", folder: "/tmp/trip", vars: [{ name: "PORT", value: "3000" }], setup: [] },
    items: [{ appId: "dev.mini.browser", id: "page:https://lisbon.example/", kind: "tab", title: "Lisbon guide", url: "https://lisbon.example/", addedAt: 1 }, { appId: "dev.mini.notes", id: "note-1", kind: "item", title: "Secret plans", addedAt: 1 }],
  }] })]);
  await view.reload();

  await check("an app made in the project is in it", async () => {
    await view.locator('.pj-row[data-project="pj_trip0001"] .sb-r').first().click();
    await head().getByRole("button", { name: "Add to Trip" }).click();
    await view.getByRole("dialog", { name: "Add to Trip" }).getByRole("button", { name: "New app" }).click();
    await until("Builder", () => builder());
    replies([plan("Packing"), answer("Packing", "Packing")]);
    await builder().locator("textarea").first().fill("A packing list");
    await builder().locator("textarea").first().press("Enter");
    await until("the first version", async () => (await words(builder().locator("header"))).includes("Version 1"), 30000);
    await until("the app in the project", async () => (await words(side())).includes("Packing"));
  });
  await check("the window says what goes and what stays, and nothing is written before the press", async () => {
    await openWindow();
    for (const text of ["Copy Trip to another workspace", sales.name, "Acme", "Its name, colour and what it is for", "1 page, as a link", "1 app made in Builder", "How the Agent should work in it", "Its folder and variables", `1 note stays in ${personal.name}. It belongs to that workspace.`, `Only you see it in ${sales.name}. The team sees only what you press Share on.`]) await asha.says(text);
    must((await saved(sales.id)).length === 0, "something was written there already");
    await asha.picture("1-window");
    await view.emulateMedia({ colorScheme: "dark" }); await view.setViewportSize({ width: 420, height: 760 });
    await asha.picture("2-window-dark-narrow");
    await view.emulateMedia({ colorScheme: "light" }); await view.setViewportSize({ width: 1280, height: 820 });
  });
  await check("one press copies it, and says so", async () => {
    await asha.press(`Copy to ${sales.name}`);
    await view.getByText(`Trip is in ${sales.name} too.`).first().waitFor();
    await asha.picture("3-done");
    const [p] = await saved(sales.id);
    must(p?.name === "Trip" && p.items.length === 2 && p.items.some((i) => i.id.startsWith("app:")), JSON.stringify(p));
    must(!JSON.stringify(p).includes("Secret plans") && !p.env.folder && p.env.vars.length === 0, `more went than was said: ${JSON.stringify(p)}`);
  });
  await check("Open it there goes to the project in the other workspace, and the app opens from it", async () => {
    await view.getByRole("button", { name: "Open it there", exact: true }).last().click();
    await until("the other workspace", async () => (await asha.call("GET", "/contexts")).active.workspace === sales.id);
    await until("the project there", async () => (await words(head())).includes("Trip") && /Lisbon guide.*Packing|Packing.*Lisbon guide/.test(await words(side())));
    await asha.picture("4-there");
    await side().getByText("Packing").first().click();
    await until("the copy in Builder", async () => builder() && (await words(builder().locator("header"))).includes("Packing"));
    await asha.picture("5-app-there");
  });
  await check("copied again, only what is new goes in the project that is there", async () => {
    await asha.call("PUT", "/contexts/active", { workspace: personal.id });
    await view.reload();
    await view.locator('.pj-row[data-project="pj_trip0001"] .sb-r, .pj-head').first().click();
    await until("the project", async () => (await words(head())).includes("Trip"));
    await sleep(500);
    await openWindow();
    await asha.says(`${sales.name} has a project called Trip.`);
    await asha.picture("6-again");
    // The first time the other Builder does not answer: the window stays and says so, and Try again copies the app.
    let refused = false;
    await view.route("**/api/v1/actions/invoke", (r) => {
      if (refused || !r.request().postData()?.includes("builder.app.copies.v1")) return r.continue();
      refused = true;
      return r.abort();
    });
    await asha.press(`Copy to ${sales.name}`);
    await asha.says("Not copied");
    await asha.picture("7-not-copied");
    await asha.press("Try again");
    await view.getByText(`Trip is in ${sales.name} too.`).first().waitFor();
    await until("the window to close", async () => await view.getByRole("dialog").count() === 0);
    const there = await saved(sales.id);
    must(there.length === 1 && there[0].items.length === 2, JSON.stringify(there));
  });
});
