// An app that a team uses gets a new name and icon (docs/design/builder-app-icons.md, "For the whole team"): Asha renames the app she
// made and shares it again. Ben has it open and has not pressed Update, and sees the new name and icon all the same: in the sidebar, in
// search and on the notice, with what he is typing left alone. A link from before opens it, and Update brings the version.
//   CHROME=/path/to/chromium node tools/e2e/builder-new-name-team.e2e.mjs [--binary target/debug/mini] [--out DIR] [--bail]
// Not exercised: a model writing the app (a stand-in on this computer answers with fixed pages), and Mini's own window.
import { answer, BUILDER, check, must, plan, run, sleep, team, until, words } from "./builder-rig.mjs";

await run(async () => {
  const { all: [asha, ben] } = await team(["Asha", "Ben"]);
  let id, link, iconBefore, versionBefore;
  const app = (p) => p.frame(id), notice = (p) => p.view.locator(".frame-update");
  const said = async (p) => ((await notice(p).count()) ? (await words(notice(p))).replace(/\s+/g, " ") : "");
  const row = async (p) => (await p.apps()).find((a) => a.id === id);
  const icon = async (p) => { const r = await p.view.request.get(new URL(`/api/v1/apps/${id}/icon`, p.view.url()).href, { headers: { "cache-control": "no-cache" } }); must(r.ok(), `the icon: ${r.status()}`); return r.text(); };
  const toBuilder = async () => { await asha.view.getByRole("button", { name: "Builder", exact: true }).first().click(); await sleep(200); };
  const inSidebar = (p, name) => p.view.getByRole("button", { name, exact: true }).first();

  await check("Ben has the app Asha made", async () => {
    await asha.build("Track leads", [plan("Leads"), answer("Leads", "Our people")], 1);
    await asha.frame(BUILDER).getByRole("button", { name: "Publish", exact: true }).click();
    await asha.frame(BUILDER).getByRole("dialog", { name: "Publish" }).getByRole("button", { name: "Add to my Mini" }).click();
    await until("the app", async () => { const go = asha.view.getByRole("dialog").getByRole("button", { name: "Install", exact: true }); if (await go.count()) await go.last().click({ timeout: 1000 }); id = (await asha.apps()).find((a) => a.manifest.name === "Leads")?.id; return id; });
    await asha.says("Leads is ready"); await asha.press("Open Leads");
    await toBuilder(); await asha.share(); await asha.press("Share"); await asha.says("Shared with everyone"); await asha.press("Done");
    await until("Ben's inbox", async () => (await ben.unread()) >= 1);
    await (await ben.openInbox()).getByRole("button", { name: /See the app/ }).click();
    await until("Ben's copy", async () => { const go = ben.box().getByRole("button", { name: /^(Add|Install|Install for just me)$/ }); if (await go.count()) await go.last().click({ timeout: 1000 }); return (await words(ben.box())).includes("Leads is ready"); });
    await ben.press("Open Leads"); await until("the app", () => app(ben));
    link = `mini://open?app=${id}&item=customer-1`;
    [iconBefore, versionBefore] = [await icon(ben), (await row(ben)).version];
    await app(ben).getByLabel("Name").fill("Cedar");
    await ben.picture("1-before");
  });

  await check("Asha gives it a new name and icon, and is told that her team still sees the old ones", async () => {
    await toBuilder();
    const builder = asha.frame(BUILDER);
    await builder.locator("header").first().getByRole("button", { name: /Leads/ }).first().click();
    const box = builder.getByRole("dialog", { name: "Name and icon" });
    await box.locator("input").first().fill("Customers");
    await box.getByRole("button", { name: "Truck", exact: true }).click();
    await box.getByRole("button", { name: "Save", exact: true }).click();
    await until("the word about her team", async () => (await words(builder.locator("body"))).includes("Your team still sees the old name."));
    await asha.picture("2-tell-the-team");
    await until("her own Mini", async () => { const go = asha.view.getByRole("dialog").getByRole("button", { name: /^(Rename|Install|Update)$/ }); if (await go.count()) await go.last().click({ timeout: 1000 }).catch(() => {}); return (await row(asha))?.manifest.name === "Customers"; });
    must((await row(ben)).manifest.name === "Leads", "Ben has the new name before she shared it");
    await builder.getByRole("button", { name: "Share it now", exact: true }).click();
    const ask = builder.getByRole("dialog");
    await until("Share", async () => { if (await ask.getByRole("button", { name: "Share", exact: true }).count()) await ask.getByRole("button", { name: "Share", exact: true }).click({ timeout: 1000 }).catch(() => {}); return (await asha.view.getByRole("dialog").count()) > 0; });
    await asha.says("They have an earlier version."); await asha.press("Send this version"); await asha.says("New version sent"); await asha.press("Done");
  });

  await check("Ben sees the new name and icon at once, in his own copy, and what he is typing stays", async () => {
    await until("the name", async () => (await row(ben)).manifest.name === "Customers", 60000);
    const now = await row(ben);
    must(now.version === versionBefore, `his version changed to ${now.version}`);
    must(now.nameBefore === "Leads", `it was called ${now.nameBefore}`);
    must((await icon(ben)) !== iconBefore, "the icon is the old one");
    must((await icon(ben)) === (await icon(asha)), "his icon is not hers");
    await until("the sidebar", async () => (await inSidebar(ben, "Customers").count()) && !(await inSidebar(ben, "Leads").count()));
    must((now.manifest.views ?? []).every((v) => v.title !== "Leads"), "a view goes by the old name");
    await until("the picture", async () => (await ben.view.locator(`img[src*="/apps/${id}/icon?v=${now.iconMark}"]`).count()) > 0);
    must((await app(ben).getByLabel("Name").inputValue()) === "Cedar", "what he typed is gone");
    await until("the notice", async () => (await said(ben)).includes("A newer version of Customers is here"), 60000);
    must((await said(ben)).includes("It was called Leads until now."), await said(ben));
    await ben.picture("3-new-name");
    await ben.view.emulateMedia({ colorScheme: "dark" }); await ben.picture("3-new-name-dark"); await ben.view.emulateMedia({ colorScheme: "light" });
  });

  await check("he still finds it by the old name", async () => {
    await ben.view.keyboard.press("Control+Shift+A");
    const all = ben.view.getByRole("dialog").last();
    await all.locator("input").first().fill("leads");
    await until("the app", async () => (await words(all)).includes("Customers"));
    await ben.picture("4-found-by-the-old-name");
    await ben.view.keyboard.press("Escape"); await ben.view.keyboard.press("Escape");
  });

  await check("Update brings the version, and nothing is left of the old name", async () => {
    await app(ben).getByRole("button", { name: "Add", exact: true }).click();
    await notice(ben).getByRole("button", { name: "Update", exact: true }).click();
    await until("the version", async () => (await row(ben)).version !== versionBefore);
    const now = await row(ben);
    must(now.manifest.name === "Customers" && !now.nameBefore && !now.iconMark, JSON.stringify([now.manifest.name, now.nameBefore, now.iconMark]));
    must((await icon(ben)) === (await icon(asha)), "his icon is not hers");
    await until("what he put in", async () => (await words(app(ben).locator("#list"))).includes("Cedar"));
    await ben.picture("5-updated");
  });

  await check("a link from before the new name opens it", async () => {
    const shown = () => ben.view.locator(`iframe[src*="/apps/${id}/"]`).last().isVisible();
    await ben.view.getByRole("button", { name: "Builder", exact: true }).first().click();
    await until("Builder in front", async () => !(await shown()));
    await ben.view.keyboard.press("Control+K");
    await ben.view.getByRole("dialog").last().locator("input").first().fill(link);
    await until("the link's row", async () => (await words(ben.view.getByRole("dialog").last())).includes("Customers"));
    await ben.picture("6-old-link");
    await ben.view.keyboard.press("Enter");
    await until("the app", shown);
  });
});
