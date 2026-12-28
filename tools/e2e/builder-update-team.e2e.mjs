// A new version of an app that several people use on the same records (docs/design/builder-updates.md): Asha renames a field of the app
// she made and shares it again. Ravi is in the middle of typing, Mina's Mini is closed, and Omar stays on the version he has.
// Nobody loses anything, each is told what is new, and Asha goes back to the first version with all that people put in since.
//   CHROME=/path/to/chromium node tools/e2e/builder-update-team.e2e.mjs [--binary target/debug/mini] [--out DIR] [--bail]
// Not exercised: a model writing the app (a stand-in on this computer answers with fixed pages).
import { BUILDER, check, must, plan, run, sleep, team, tells, until, words, written } from "./builder-rig.mjs";

/** Leads with a company and a number to reach them on, called `phone` or `mobile`: a list, a form, and a box to change one in place. */
const page = (number, moved = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Leads</title></head><body><main class="page"><h1>Leads by ${number}</h1>
<form id="add" class="toolbar"><input id="company" class="field grow" aria-label="Company"><input id="number" class="field grow" aria-label="${number}"><button class="button primary">Add</button></form><ul id="list" class="list"></ul></main>
<script type="application/json" data-mini-tables>{"leads":{"one":"lead","title":"company","fields":{"company":"text!","${number}":"text"}${moved}}}</script>
<script>
const leads = mini.table("leads"), list = document.getElementById("list"), at = (id) => document.getElementById(id);
function draw() { list.replaceChildren(...leads.all().map((o) => { const li = document.createElement("li"); li.className = "item"; li.textContent = o.company + " · " + (o.${number} || "none"); li.onclick = () => leads.update(o.id, { ${number}: String(o.${number} || "") + "0" }); return li; })); }
leads.onChange(draw); draw();
at("add").addEventListener("submit", (e) => { e.preventDefault(); if (!at("company").value.trim()) return; leads.add({ company: at("company").value.trim(), ${number}: at("number").value.trim() }); e.target.reset(); });
</script></body></html>`;

await run(async () => {
  const { all: [asha, ravi, mina, omar] } = await team(["Asha", "Ravi", "Mina", "Omar"]);
  let id;
  const app = (p) => p.frame(id), notice = (p) => p.view.locator(".frame-update");
  const said = async (p) => ((await notice(p).count()) ? (await words(notice(p))).replace(/\s+/g, " ") : "");
  const lists = async (p, expected) => { let seen; await until(`"${expected}"`, async () => { seen = (await app(p).locator("#list li").allInnerTexts()).sort().join(" / "); return seen === expected; }).catch((e) => { throw new Error(`${e.message}; ${p.name} sees "${seen}"`); }); };
  const heading = (p, text) => until(`${p.name}'s app to say "${text}"`, async () => (await words(app(p).locator("h1"))) === text);
  const toBuilder = async () => { await asha.view.getByRole("button", { name: "Builder", exact: true }).first().click(); await sleep(200); };
  const show = async (p) => { await p.view.getByRole("button", { name: "Leads", exact: true }).first().click(); await until("the app", () => app(p)); };
  const add = async (p, company, number) => { await app(p).getByLabel("Company").fill(company); await app(p).locator("#number").fill(number); await app(p).getByRole("button", { name: "Add", exact: true }).click(); };
  /** Asha gives everyone the version on screen, in her words. */
  const send = async (news) => {
    await toBuilder();
    await asha.frame(BUILDER).getByRole("button", { name: "Share", exact: true }).click();
    const ask = asha.frame(BUILDER).getByRole("dialog");
    await ask.locator("textarea").fill(news);
    await ask.getByRole("button", { name: "Share", exact: true }).click();
    await asha.says("They have an earlier version."); await asha.press("Send this version"); await asha.says("New version sent"); await asha.press("Done");
  };
  const publish = async () => {
    await toBuilder();
    await asha.frame(BUILDER).getByRole("button", { name: "Publish", exact: true }).click();
    return asha.frame(BUILDER).getByRole("dialog", { name: "Publish" });
  };

  await check("four people use one app on the same records", async () => {
    await asha.build("Track leads", [plan("Leads"), written("Leads", page("phone"))], 1);
    await (await publish()).getByRole("button", { name: "Add to my Mini" }).click();
    const made = async () => (await asha.apps()).find((a) => a.manifest.name === "Leads")?.id;
    await until("the app", async () => { const go = asha.view.getByRole("dialog").getByRole("button", { name: "Install", exact: true }); if (await go.count()) await go.last().click({ timeout: 1000 }); id = await made(); return id; });
    await asha.says("Leads is ready");
    await asha.press("Open Leads"); await heading(asha, "Leads by phone");
    await add(asha, "Acme", "111");
    await toBuilder(); await asha.share(); await asha.press("Share"); await asha.says("Shared with everyone"); await asha.press("Done");
    await show(asha);
    await app(asha).getByRole("button", { name: "Share", exact: true }).click();
    await app(asha).getByRole("button", { name: /^Share with my 1 record/ }).click();
    await until("the records to be shared", async () => /shared|everyone/i.test(await words(app(asha).locator("[data-mini-team-bar]"))));
    for (const p of [ravi, mina, omar]) {
      await until(`${p.name}'s inbox`, async () => (await p.unread()) >= 1);
      await (await p.openInbox()).getByRole("button", { name: /See the app/ }).click();
      await until(`${p.name}'s copy`, async () => { const go = p.box().getByRole("button", { name: /^(Add|Install|Install for just me)$/ }); if (await go.count()) await go.last().click({ timeout: 1000 }); return (await words(p.box())).includes("Leads is ready"); });
      await p.press("Open Leads"); await heading(p, "Leads by phone");
      await app(p).getByRole("button", { name: "Open the shared records", exact: true }).click();
      await lists(p, "Acme · 111");
    }
    await add(ravi, "Birch", "222");
    await Promise.all([asha, mina, omar].map((p) => lists(p, "Acme · 111 / Birch · 222")));
  });

  await check("Builder says first what a change means for the others, and waits when something they put in would go", async () => {
    await toBuilder();
    const builder = asha.frame(BUILDER), box = builder.getByLabel("Ask for a change"), chat = () => words(builder.getByRole("log"));
    tells("PEOPLE: A lead no longer has a phone.\nRECORDS: Goes: The phone numbers people put in no longer show.");
    await box.fill("Take the phone out"); await box.press("Enter");
    await until("what goes", async () => (await chat()).includes("The phone numbers people put in no longer show.")); await asha.picture("0-says-first");
    await builder.getByRole("button", { name: "Not now", exact: true }).click();
    await until("the words back in the box", async () => (await box.inputValue()) === "Take the phone out");
    must((await words(builder.locator("header").first())).includes("Version 1"), "it made the change");
    await box.fill("");
    tells("PEOPLE: The phone is called mobile.\nRECORDS: Stays: Every lead is still there.");
  });

  await check("the maker renames a field, and shows what is there in the new one with one press before it goes out", async () => {
    await toBuilder();
    await asha.build("Call the phone mobile", [written("Leads", page("mobile"))], 2);
    // It said that all stays, and the new page shows nothing of it: what is true is said.
    await until("what goes", async () => (await words(asha.frame(BUILDER).getByRole("log"))).includes("people would stop seeing the phone of each lead"));
    await asha.frame(BUILDER).getByText("What changes for people").last().click(); await asha.picture("0-said-after");
    const box = await publish();
    await until("the warning", async () => (await words(box)).includes("The phone of each lead"));
    await asha.picture("1-show-it-in");
    await box.getByRole("button", { name: "Show it in Mobile" }).click();
    await until("the next version", async () => (await words(asha.frame(BUILDER).locator("header").first())).includes("Version 3"));
    must(!(await words(await publish())).includes("stop seeing"), "it still warns");
    await asha.view.keyboard.press("Escape");
    await mina.quit();
  });

  await check("Ravi is in the middle of typing: he is told what is new, takes it, and it waits until he is done", async () => {
    await app(ravi).getByLabel("Company").fill("Ced");
    await send("The phone is called mobile now.");
    await until("the notice", async () => (await said(ravi)).includes("The phone is called mobile now."), 60000);
    await ravi.picture("2-update-notice");
    await ravi.view.emulateMedia({ colorScheme: "dark" }); await ravi.picture("2-update-notice-dark"); await ravi.view.emulateMedia({ colorScheme: "light" });
    await ravi.view.setViewportSize({ width: 420, height: 820 }); await ravi.picture("2-update-notice-narrow"); await ravi.view.setViewportSize({ width: 1280, height: 820 });
    await notice(ravi).getByRole("button", { name: "Update", exact: true }).click();
    await until("the word that it waits", async () => (await said(ravi)).includes("It opens when you finish what you are writing."));
    await ravi.picture("3-waits-for-typing");
    must((await app(ravi).getByLabel("Company").inputValue()) === "Ced", "what he typed is gone");
    await add(ravi, "Cedar", "333");
    await heading(ravi, "Leads by mobile");
    await lists(ravi, "Acme · 111 / Birch · 222 / Cedar · 333");
    await ravi.picture("4-new-version");
  });

  await check("the version before and the new one show the same numbers, whoever changes them", async () => {
    await lists(omar, "Acme · 111 / Birch · 222 / Cedar · 333");
    await app(ravi).getByText("Birch").click();
    await lists(omar, "Acme · 111 / Birch · 2220 / Cedar · 333");
    await app(omar).getByText("Birch").click();
    await lists(ravi, "Acme · 111 / Birch · 22200 / Cedar · 333");
    await omar.picture("5-earlier-version");
  });

  await check("Omar puts it off, and Mina, whose Mini was closed, is offered it when she is back", async () => {
    await until("the notice", async () => (await said(omar)).includes("newer version"), 60000);
    await notice(omar).getByRole("button", { name: "Later" }).click();
    await until("it to be gone", async () => (await said(omar)) === "");
    await mina.start();
    await mina.view.reload(); await show(mina);
    await until("the notice", async () => (await said(mina)).includes("newer version"), 60000);
    await notice(mina).getByRole("button", { name: "Update", exact: true }).click();
    await heading(mina, "Leads by mobile");
    await lists(mina, "Acme · 111 / Birch · 22200 / Cedar · 333");
    await add(mina, "Dune", "444");
    await lists(omar, "Acme · 111 / Birch · 22200 / Cedar · 333 / Dune · 444");
  });

  await check("Asha goes back to the first version, and everyone keeps what was put in since", async () => {
    await (await publish()).getByRole("button", { name: "Earlier versions" }).click();
    await asha.picture("6-earlier-versions");
    await asha.frame(BUILDER).getByRole("dialog", { name: "Publish" }).getByRole("button", { name: /^Put back version 1/ }).click();
    await until("version 4", async () => (await words(asha.frame(BUILDER).locator("header").first())).includes("Version 4"));
    must(!(await words(await publish())).includes("stop seeing"), "going back warns about a field whose values it shows");
    await asha.view.keyboard.press("Escape");
    await send("Back to phone.");
    for (const p of [ravi, omar]) {
      await until("the notice", async () => (await said(p)).includes("Back to phone."), 60000);
      await notice(p).getByRole("button", { name: "Update", exact: true }).click();
      await until("the version", async () => (await said(p)) === "");
      await heading(p, "Leads by phone");
      await lists(p, "Acme · 111 / Birch · 22200 / Cedar · 333 / Dune · 444");
    }
    await ravi.picture("7-after-going-back");
  });
});
