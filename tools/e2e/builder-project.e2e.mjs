// An app made for a project, for real (docs/design/projects.md, "In the apps"): Asha makes a project, starts an app in it from the panel that
// adds things, builds it, finds it in the project, and once it is added to Mini the app itself is on the project's band.
//   CHROME=/path/to/chromium node tools/e2e/builder-project.e2e.mjs [--binary target/debug/mini] [--out DIR]
// Not exercised: a model writing the app (a stand-in on this computer answers with fixed pages).
import { answer, BUILDER, check, must, plan, replies, run, sleep, team, until } from "./builder-rig.mjs";

await run(async () => {
  const { all: [asha] } = await team(["Asha"]);
  const { view } = asha, builder = () => asha.frame(BUILDER), side = () => view.locator(".pj-list"), head = () => view.locator(".pj-head");
  const words = async (l) => (await l.first().textContent()).replace(/\s+/g, " ");
  const personal = (await asha.call("GET", "/contexts")).local[0];
  await asha.call("PUT", "/contexts/active", { workspace: personal.id });
  await asha.call("PUT", "/settings", { "labs.projects": true });
  await view.reload();

  await check("a new project offers what can be made in it", async () => {
    await view.getByRole("button", { name: "New project", exact: true }).first().click();
    const name = view.getByRole("textbox", { name: "Project name" });
    await name.fill("Trip");
    await name.press("Enter");
    await until("the empty project", async () => (await words(side())).includes("Nothing in Trip yet."));
    must(await side().getByRole("button", { name: "New app" }).isVisible(), `no New app: ${await words(side())}`);
    await asha.picture("1-empty");
    await head().getByRole("button", { name: "More for Trip" }).click();
    await view.getByRole("menuitem", { name: "Say what it's for…" }).click();
    await view.getByRole("textbox", { name: "What Trip is for" }).fill("A week in Lisbon in May with four friends.");
    await view.keyboard.press("Enter");
  });
  await check("New app opens Builder for the project, with what it is for along", async () => {
    await head().getByRole("button", { name: "Add to Trip" }).click();
    await sleep(400);
    await asha.picture("2-add");
    await view.getByRole("dialog", { name: "Add to Trip" }).getByRole("button", { name: "New app" }).click();
    await until("Builder", () => builder());
    await until("the project's line", async () => (await words(builder().locator(".bd-start-for"))).includes("For Trip"));
    await builder().locator(".bd-start-for summary").click();
    await asha.picture("3-start");
    must((await words(builder().locator(".bd-start-for"))).includes("Lisbon"), "what it is for can't be read");
  });
  await check("the app is in the project while it is made and after", async () => {
    replies([plan("Packing"), answer("Packing", "Packing")]);
    await builder().locator("textarea").first().fill("A packing list");
    await builder().locator("textarea").first().press("Enter");
    await until("the first version", async () => (await words(builder().locator("header"))).includes("Version 1"), 30000);
    await until("the app in the project", async () => (await words(side())).includes("Packing"));
    must(!(await builder().locator("body").textContent()).includes("Lisbon"), "what the project is for shows in the chat");
    await asha.picture("4-made");
  });
  await check("added to Mini, the app itself is on the project's band", async () => {
    await builder().getByRole("button", { name: "Publish", exact: true }).click();
    await builder().getByRole("button", { name: "Add to my Mini" }).click();
    await asha.says("Packing is ready");
    await asha.press("Done");
    await until("the app on the band", async () => await head().getByRole("button", { name: /^Open Packing/ }).isVisible());
    await asha.picture("5-band");
  });
});
