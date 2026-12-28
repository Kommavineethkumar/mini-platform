// Sharing an app under a name that is taken (docs/design/builder-share.md, "The name is taken"), in a workspace with thirty shared apps:
// Asha hears it before anything is sent, looks at the apps that have the name, gives hers another one in Builder and shares it from
// there. Ben then shares one under her name all the same, and is not told again.
//   CHROME=/path/to/chromium node tools/e2e/builder-share-name-taken.e2e.mjs [--binary target/debug/mini] [--out DIR] [--bail]
// Not exercised: a model writing the app (a stand-in on this computer answers with fixed pages), and Mini's own window.
import { readFileSync } from "node:fs";
import { answer, BUILDER, check, must, plan, run, sleep, team, tmp, until, words } from "./builder-rig.mjs";
import { madePackages } from "../team-live.mjs";

await run(async () => {
  const { all: [asha, ben], ws } = await team(["Asha", "Ben"]);
  const shelf = JSON.parse(readFileSync(new URL("../fixtures/thirty-made-apps.json", import.meta.url), "utf8")).map(({ people: _some, ...app }) => app);
  const apps = (p) => p.call("GET", "/catalog");
  const builder = (p) => p.frame(BUILDER), open = async (p) => (await p.view.getByRole("dialog").count()) > 0;
  const toBuilder = async (p) => { await p.view.getByRole("button", { name: "Builder", exact: true }).first().click(); await sleep(200); };
  const library = (p) => p.view.locator(".made-page").last();
  const dialog = (p) => builder(p).getByRole("dialog", { name: "Name and icon" });
  const shareWindow = (p) => until("the Share window", async () => (await open(p)) && (await words(p.box())).includes("Who gets it"));
  const rename = async (p, name) => {
    await p.press("Change the name");
    await until("Name and icon", async () => await dialog(p).count());
    await dialog(p).locator("input").first().fill(name);
    await dialog(p).getByRole("button", { name: "Save", exact: true }).click();
    await until("the offer to share it", async () => (await words(builder(p).locator("body"))).includes(`It is called ${name} now.`));
  };

  await check("the workspace has thirty apps, three of them called Request desk", async () => {
    const context = (await ben.call("GET", "/contexts")).active;
    for (const m of await madePackages([], tmp, [], shelf)) await ben.call("POST", "/packages/publish", { path: m.file, account: context.account, scope: { kind: "workspace", id: ws } });
    const items = await apps(asha);
    must(items.filter((i) => i.name === "Request desk").length === 3, JSON.stringify(items).slice(0, 400));
  });

  await check("Asha is told before she shares that three apps have the name, and can look at them", async () => {
    await asha.build("Track requests", [plan("Request desk"), answer("Request desk", "Requests")], 1);
    await asha.share(); await shareWindow(asha);
    await asha.says("3 apps here are already called Request desk");
    await asha.picture("1-taken");
    await asha.view.emulateMedia({ colorScheme: "dark" }); await asha.picture("1-taken-dark"); await asha.view.emulateMedia({ colorScheme: "light" });
    await asha.view.setViewportSize({ width: 420, height: 820 }); await asha.picture("1-taken-narrow"); await asha.view.setViewportSize({ width: 1280, height: 820 });
    await asha.press("See them");
    await until("the team's apps", async () => (await words(library(asha))).includes("Request desk"));
    must(!(await open(asha)), "the Share window is still there");
  });

  await check("another taken name says who has it, and that app is one press away", async () => {
    await toBuilder(asha); await asha.share(); await shareWindow(asha);
    await rename(asha, "Bugs and feedback");
    must(!(await words(builder(asha).locator("body"))).includes("get a short tour"), "it tells of people who open an app that nobody has");
    await asha.picture("2-renamed");
    await builder(asha).getByRole("button", { name: "Share it now", exact: true }).click();
    await asha.says("Ben already shares an app called Bugs and feedback here");
    await asha.picture("3-one-has-it");
    await asha.press("See that app");
    await until("its page", async () => (await words(library(asha))).includes("Bugs and feedback"));
    await asha.picture("4-that-app");
  });

  await check("under a name of its own it goes out, with nothing said", async () => {
    await toBuilder(asha); await asha.share(); await shareWindow(asha);
    await rename(asha, "Front desk");
    await builder(asha).getByRole("button", { name: "Share it now", exact: true }).click();
    await shareWindow(asha);
    must(!(await words(asha.box())).includes("already"), await words(asha.box()));
    await asha.press("Share"); await asha.says("Shared with everyone"); await asha.press("Done");
    await until("the word about the tour", async () => (await words(builder(asha).locator("body"))).includes("get a short tour"));
    await until("the team's list", async () => (await apps(ben)).some((i) => i.name === "Front desk"));
  });

  await check("Ben shares his own Front desk all the same, and is not told again once it is out", async () => {
    await ben.build("Track visitors", [plan("Front desk"), answer("Front desk", "Visitors")], 1);
    await ben.share(); await shareWindow(ben);
    await ben.says("Asha already shares an app called Front desk here");
    await ben.press("Share"); await ben.says("Shared with everyone"); await ben.press("Done");
    must((await apps(asha)).filter((i) => i.name === "Front desk").length === 2, "his app is not in the list");
    await ben.share(); await shareWindow(ben); await ben.says("Shared with everyone in Sales");
    must(!(await words(ben.box())).includes("already"), await words(ben.box()));
    await ben.press("Done");
  });
});
