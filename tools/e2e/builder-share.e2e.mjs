// Giving an app made in Builder to other people, for real (docs/design/builder-share.md): one `mini portal`, a workspace admin (Asha)
// and two members (Ravi, Priya) in one workspace, the organization's owner (Olga), and someone with no account (Lee), each with their own `mini serve` and Mini's real
// window in Chromium. Asha builds an app and shares it with one person, who adds it from the inbox; then a newer version, its records,
// stopping, an owner who turns "Members share their own apps" off and on in Settings, a member who then has to ask, and the app as a file for someone outside.
//   CHROME=/path/to/chromium node tools/e2e/builder-share.e2e.mjs [--binary target/debug/mini] [--out DIR]
// Not exercised: a model writing the app (a stand-in on this computer answers with a fixed page).
import { join } from "node:path";
import { answer, BUILDER, check, must, person, plan, run, sleep, team, tmp, until } from "./builder-rig.mjs";

await run(async () => {
  const { all: [asha, ravi, priya, lee], portalUrl, pcall, operator, operatorPassword, org, ws } = await team(["Asha", "Ravi", "Priya", "Lee"]);
  let id, file, olga;

  await check("Asha builds an app, and Share says who would get it and what goes with it before anything is sent", async () => {
    await asha.build("Lunch orders for the team", [plan("Team lunch"), answer("Team lunch", "Team lunch")], 1);
    await asha.share();
    await asha.says("Everyone in Sales");
    await asha.says("This does not share your records");
    const listed = await pcall("GET", `/orgs/${org}/listings`, operator);
    must(listed.listings.length === 0, "something was listed before Share was pressed");
    await asha.picture("1-sender-share");
  });

  await check("shared with Ravi only: Ravi is told, and Priya neither hears of it nor finds it", async () => {
    await asha.choose("Only people I choose");
    await asha.choose("Ravi");
    await asha.press("Share");
    await asha.says("Shared with Ravi");
    await asha.press("Done");
    await until("Ravi's inbox", async () => (await ravi.unread()) === 1);
    id = (await pcall("GET", `/orgs/${org}/listings`, operator)).listings[0].packageId;
    must(await ravi.offered(id), "Ravi's catalogue does not have it");
    must(!(await priya.offered(id)), "Priya's catalogue has it");
    must((await priya.unread()) === 0, "Priya was told");
  });

  await check("Ravi adds it from the inbox with one press, for themselves only, and opens it", async () => {
    const inbox = await ravi.openInbox();
    must((await inbox.innerText()).includes("Asha shared an app with you"), "the inbox does not say who shared it");
    await ravi.picture("2-receiver-inbox");
    await inbox.getByRole("button", { name: /See the app/ }).click();
    await ravi.says("Install Team lunch?");
    await ravi.says("Shared by Asha");
    must(!(await ravi.has(id)), "it was added before the press");
    await ravi.picture("3-receiver-add");
    await ravi.press("Install");
    await ravi.says("Team lunch is ready");
    await ravi.press("Open Team lunch");
    await until("the app to open", async () => (await ravi.frame(id).locator("h1").innerText()) === "Team lunch");
    must((await ravi.apps()).find((a) => a.id === id).scope.kind === "user", "it was added for more than Ravi");
  });

  await check("a newer version is sent to the same person, who gets it with one press and no second notice", async () => {
    await asha.build("Call it Lunch this week", [answer("Team lunch", "Lunch this week")], 2);
    await asha.share();
    await asha.says("They have an earlier version.");
    await asha.picture("4-sender-new-version");
    await asha.press("Send this version");
    await asha.says("New version sent");
    await asha.press("Done");
    const before = await ravi.has(id);
    await ravi.view.getByRole("button", { name: /Update available.*Team lunch/ }).first().click({ timeout: 20000 });
    await until("the new version", async () => { const now = await ravi.has(id); return now && now !== before; });
    must((await ravi.unread()) === 0, "a version made another notice");
  });

  await check("its records are a choice of their own, asked again in the app, and nothing is shared before that press", async () => {
    const b = asha.frame(BUILDER);
    await b.getByRole("button", { name: "Publish", exact: true }).click();
    await b.getByRole("button", { name: "Add to my Mini", exact: true }).click();
    await asha.says("Team lunch is ready");
    must((await asha.has(id)) === (await ravi.has(id)), "Asha's own copy is another version than the shared one");
    await asha.press("Done");
    await asha.share();
    await asha.choose("The app and its records");
    await asha.says("not only the people you chose");
    await asha.picture("5-sender-records");
    await asha.press("Share its records");
    const line = (p) => p.frame(id).locator("[data-mini-team-bar]");
    await until("the app's question", async () => (await line(asha).innerText()).includes("Share this app's records with Sales?"));
    must((await line(ravi).innerText()).includes("Only you can see these records"), "Ravi was offered records before the press");
    await line(asha).getByRole("button", { name: "Share with Sales" }).click();
    await until("Ravi to be asked", async () => (await line(ravi).innerText()).includes("Asha shares this app's records with Sales."));
    await ravi.picture("6-receiver-records");
  });

  await check("stopped, nobody new can add it, and Ravi keeps the copy", async () => {
    await asha.view.getByRole("button", { name: "Builder", exact: true }).first().click();
    await asha.share();
    await asha.press("Stop sharing");
    await asha.says("People who added it keep their copy");
    await asha.press("Stop sharing");
    await asha.says("Sharing stopped");
    await asha.press("Done");
    await until("the catalogue without it", async () => !(await ravi.offered(id)));
    must(await ravi.has(id), "Ravi lost the copy");
  });

  const SWITCH = "Members share their own apps";
  // A window that has just opened may not hear the first call, so it is asked again.
  const settings = async (who) => {
    const s = who.view.getByRole("switch", { name: SWITCH, exact: true });
    await until(`Settings in ${who.name}'s window`, async () => { await who.call("POST", "/views/open", { appId: "core", viewId: "settings", params: { section: "accounts" } }); await sleep(700); return s.isVisible(); });
    await s.evaluate((el) => el.scrollIntoView({ block: "center" }));
    return s;
  };
  const inForce = async () => (await pcall("GET", `/orgs/${org}/policy`, operator)).policies.publishing?.json;
  const isOn = async (s) => (await s.getAttribute("aria-checked")) === "true";

  await check("the organization's owner turns the switch off in Settings; a member and the workspace's admin see it change and cannot press it; the policy says the same", async () => {
    // Other publishing rules are in force, and someone is working on a draft of them.
    await pcall("PUT", `/orgs/${org}/policies/publishing`, operator, { publishRequires: "member", approverCanApproveOrg: true });
    await pcall("POST", `/orgs/${org}/policies/publishing/publish`, operator, {});
    await pcall("PUT", `/orgs/${org}/policies/publishing`, operator, { publishRequires: "developer", approverCanApproveOrg: true });
    olga = await person("Olga", portalUrl, { email: "op@e2e.test", password: operatorPassword }, { org, ws });
    const mine = await settings(olga), his = await settings(ravi), hers = await settings(asha);
    must(await isOn(mine) && await isOn(his) && await isOn(hers), "the switch is not on to begin with");
    must(await mine.isEnabled() && await his.isDisabled() && await hers.isDisabled(), "the wrong person can press the switch");
    must(/Set by your organisation/.test(await ravi.view.locator('[data-setting="org-sharing"]').innerText()), "Ravi is not told who sets it");
    await olga.picture("11-admin-switch-on");
    await mine.click();
    await until("the switch to be off for Olga", async () => !(await isOn(mine)));
    await until("Ravi's window to follow by itself", async () => !(await isOn(his)));
    await until("the notice to go", async () => (await olga.view.getByText("An admin now approves each app").count()) === 0, 15000);
    await olga.picture("12-admin-switch-off");
    await olga.view.emulateMedia({ colorScheme: "dark" });
    await olga.view.setViewportSize({ width: 560, height: 820 });
    await mine.evaluate((el) => el.scrollIntoView({ block: "center" }));
    must(await mine.isVisible(), "the switch is cut off in a narrow window");
    await olga.picture("14-narrow-dark");
    await olga.view.setViewportSize({ width: 1280, height: 820 });
    await olga.view.emulateMedia({ colorScheme: "light" });
    await ravi.picture("13-member-sees-switch");
    const now = await inForce();
    must(now.memberShare === false && now.publishRequires === "member" && now.approverCanApproveOrg === true, `in force: ${JSON.stringify(now)}`);
  });

  await check("where the organization wants it, a member asks; the admin says no with a reason, then yes, and only then does Priya hear of it", async () => {
    await ravi.build("Who sits where", [plan("Desk bookings"), answer("Desk bookings", "Desk bookings")], 1);
    await ravi.share();
    await ravi.says("An admin of Sales says yes before anyone gets it.");
    await ravi.press("Ask to share");
    await ravi.says("Waiting for an admin");
    await ravi.press("Done");
    const answerIt = async () => {
      await until("Asha's inbox", async () => (await asha.unread()) >= 1);
      const inbox = await asha.openInbox();
      await inbox.locator("[data-inbox-row]").filter({ hasText: "Desk bookings" }).first().getByRole("button", { name: /Answer/ }).click();
      await asha.says("Ravi asks to share Desk bookings");
    };
    await answerIt();
    await asha.picture("7-admin-answers");
    await asha.press("Say no…");
    await asha.box().locator("input").fill("Add the floor, please");
    await asha.press("Say no");
    await until("Ravi to hear no", async () => (await ravi.unread()) === 1);
    must((await priya.unread()) === 0, "Priya heard of an app that was refused");
    await ravi.build("Add the floor", [answer("Desk bookings", "Desk bookings by floor")], 2);
    await ravi.share();
    await ravi.says("Add the floor, please");
    await ravi.press("Ask to share");
    await ravi.says("Waiting for an admin");
    await ravi.press("Done");
    await answerIt();
    await asha.press("Let them share it");
    await until("Priya to hear", async () => (await priya.unread()) === 1);
    await priya.library();
    await until("the app on top of the Library", async () => (await priya.view.locator(".lib-shared").first().innerText()).includes("Shared by Ravi"));
    await priya.picture("8-receiver-library");
  });

  await check("where nobody is asked first, the member sends the next version themselves", async () => {
    const s = await settings(olga);
    must(!(await isOn(s)), "the switch does not show what is in force");
    await s.click();
    await until("the switch to be on", () => isOn(s));
    must((await inForce()).memberShare === true, "the policy does not follow the switch");
    const asked = await asha.unread();
    await ravi.build("Add the window seats", [answer("Desk bookings", "Desk bookings by window")], 3);
    await ravi.share();
    must(!(await ravi.box().innerText()).includes("says yes before anyone gets it"), "Ravi is told to wait for an admin");
    await ravi.picture("8b-member-shares");
    await ravi.press("Send this version");
    await ravi.says("New version sent");
    await ravi.press("Done");
    must((await asha.unread()) === asked, "an admin was asked");
  });

  await check("someone outside gets the app as a file, and chooses it without knowing its path", async () => {
    await asha.share();
    await asha.press("Send as a file");
    await asha.says("Your records are not in the file");
    await asha.picture("9-sender-file");
    const [download] = await Promise.all([asha.view.waitForEvent("download"), asha.press("Save the file")]);
    file = join(tmp, download.suggestedFilename());
    await download.saveAs(file);
    must(file.endsWith("Team lunch.minipkg"), `the file is called ${file}`);
    await asha.press("Done");
    await lee.view.getByRole("button", { name: "Skip for now" }).click();
    await lee.library();
    await lee.view.getByRole("button", { name: "More Library actions" }).click();
    await lee.view.getByRole("menuitem", { name: /Install from file/ }).click();
    await lee.view.locator('input[type="file"]').setInputFiles(file);
    await lee.says("Ready to install Team lunch.");
    await lee.picture("10-outsider-file");
    await lee.press("Continue");
    await until("Lee to have it", async () => lee.has(id));
    await lee.says("Team lunch is ready");
  });
});
