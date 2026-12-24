// @vitest-environment happy-dom
// Records a workspace shares, in the page Builder ships (docs/design/builder-team-data.md): the packaged boot, the app's
// script and Mini's own share script, run for two people against one pretend Portal.
import { describe, expect, it, vi } from "vitest";
import { office } from "./office";
import { withApp } from "../src/core/app/history";
import { isTeamKey, newTeamKey, teamKeyFor } from "../src/core/app/team";
import { draftOf } from "../src/core/blueprints";
import { revive } from "../src/core/edit";
import { installPackage } from "../src/core/package";
import { unzipStored } from "../src/core/zip";
import type { AppDraft, Draft } from "../src/core/types";

const TABLES = '<script type="application/json" data-mini-tables>{"deals":{"one":"deal","title":"name","fields":{"name":"text!","stage":"choice: New | Won"}}}</script>';
const SCRIPT = `
const deals = mini.table("deals"), list = document.getElementById("list");
window.people = () => mini.people();
window.drop = () => deals.remove(deals.all()[0].id);
const draw = () => { list.textContent = deals.all().map((d) => d.name + ":" + d.stage).join(","); };
deals.onChange(draw); draw();
document.getElementById("add").addEventListener("click", () => { deals.add({ name: document.getElementById("name").value }); });
document.getElementById("win").addEventListener("click", () => { deals.update(deals.all()[0].id, { stage: "Won" }); });
document.body.setAttribute("data-started", "");
`;
const html = (tables = TABLES, script = SCRIPT) => `<!doctype html><html><head><title>Deals</title></head><body><main class="page"><ul id="list"></ul><input id="name"><button id="add">Add</button><button id="win">Win</button></main>${tables}<script>${script}</script></body></html>`;
const app = (page = html()): AppDraft => ({ html: page, header: { name: "Deals", description: "Deals.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} });
const draft = (page = html()): Draft => withApp(draftOf("focus"), app(page));
const pageOf = (d: Draft) => unzipStored(installPackage(d))["ui/index.html"] ?? "";

describe("which apps can share", () => {
  it("an app gets one key, keeps it through changes and storage, and carries it only when it keeps records", () => {
    const d = draft();
    expect(isTeamKey(d.teamKey)).toBe(true);
    expect(withApp(d, app()).teamKey).toBe(d.teamKey);
    expect(revive(JSON.parse(JSON.stringify(d)), "focus").teamKey).toBe(d.teamKey);
    expect(newTeamKey()).not.toBe(newTeamKey());
    expect(teamKeyFor(d, { tables: [{} as never] })).toBe(d.teamKey);
    expect(pageOf(d)).toContain(`"team":"${d.teamKey}"`);
    const none = draft(html("", "document.title = localStorage.getItem('app:x') || 'x';"));
    expect(pageOf(none)).not.toContain("__mbTeam =");
    expect(pageOf(none)).not.toContain('"team"');
  });
});

const see = (what: () => unknown, want: unknown) => vi.waitFor(() => expect(what()).toEqual(want), { timeout: 3000 });
const says = (p: { bar(): string }, text: string) => vi.waitFor(() => expect(p.bar()).toContain(text), { timeout: 3000 });

describe("two people and one app", () => {
  it("records are private until one shares and the other joins; then both see and change the same ones", async () => {
    const o = office(draft()), sam = o.person("Sam");
    await says(sam, "Only you can see these records");
    sam.add("Acme");
    await see(sam.list, "Acme:New");
    await vi.waitFor(() => expect([...sam.kv.keys()].some((k) => k.startsWith("tb:deals:"))).toBe(true));
    expect(o.text()).not.toContain("Acme");

    sam.press("Share");
    await says(sam, "Share this app's records with Sales?");
    sam.press("Share with my 1 record");
    await says(sam, "Shared with Sales");
    expect(sam.list()).toBe("Acme:New");

    const kim = o.person("Kim");
    await says(kim, "Sam shares this app's records with Sales.");
    kim.add("Kim's own");
    await see(kim.list, "Kim's own:New");
    expect(o.text()).not.toContain("Kim's own");
    kim.press("Open the shared records");
    await see(kim.list, "Acme:New");
    kim.el("#win").click();
    await see(sam.list, "Acme:Won");
    const names = (p: typeof sam) => JSON.stringify((p.win as unknown as { people(): unknown }).people());
    await see(() => names(sam), '[{"name":"Kim","me":false},{"name":"Sam","me":true}]');
    await see(() => names(kim), '[{"name":"Kim","me":true},{"name":"Sam","me":false}]');
    sam.add("Beta");
    await see(kim.list, "Acme:Won,Beta:New");

    kim.press("Manage"); await says(kim, "Sam shared them.");
    kim.press("Use only my own records");
    await see(kim.list, "Kim's own:New");
  });

  it("says who else has the app open and what they changed, and a press on a change shows the record", async () => {
    const o = office(draft()), sam = o.person("Sam");
    await says(sam, "Only you can see these records");
    sam.press("Share"); await says(sam, "Share this app's records");
    sam.press("Share with Sales"); await says(sam, "Shared with Sales");
    const kim = o.person("Kim");
    await says(kim, "Sam shares"); kim.press("Open the shared records");
    await says(sam, "Kim has it open too.");
    // What was there when Kim came is not news; it is known once the records were on screen for a moment.
    await vi.waitFor(() => expect(JSON.stringify([...kim.kv.keys()])).toContain('/visit"'), { timeout: 6000 });
    expect(kim.bar()).not.toContain("new change");
    sam.add("Beta");
    await says(kim, "1 new change");
    expect(sam.bar()).not.toContain("new change");
    kim.press("1 new change");
    await says(kim, "Sam added Beta");
    kim.press("Sam added Beta");
    // The app has no page for one deal, so Mini shows it.
    await vi.waitFor(() => expect(kim.win.document.querySelector("mini-record")).not.toBeNull(), { timeout: 3000 });
    kim.press("Got it");
    await vi.waitFor(() => expect(kim.bar()).not.toContain("Beta"), { timeout: 3000 });
    expect(kim.bar()).not.toContain("new change");
  }, 15_000);

  it("a person sees which field a teammate changed, and puts back a record a teammate removed, for both", async () => {
    const o = office(draft()), sam = o.person("Sam");
    await says(sam, "Only you can see these records");
    sam.add("Acme"); await see(sam.list, "Acme:New");
    sam.press("Share"); await says(sam, "Share this app's records");
    sam.press("Share with my 1 record"); await says(sam, "Shared with Sales");
    const kim = o.person("Kim");
    await says(kim, "Sam shares"); kim.press("Open the shared records");
    await see(kim.list, "Acme:New");
    await vi.waitFor(() => expect(JSON.stringify([...kim.kv.keys()])).toContain('/visit"'), { timeout: 6000 });
    sam.el("#win").click();
    await says(kim, "1 new change"); kim.press("1 new change");
    await says(kim, "Sam changed AcmeStage: Won");
    (sam.win as unknown as { drop(): void }).drop();
    await see(sam.list, ""); await see(kim.list, "");
    await says(kim, "Sam removed Acme");
    kim.press("Put it back");
    await see(kim.list, "Acme:Won"); await see(sam.list, "Acme:Won");
    await vi.waitFor(() => expect(kim.bar()).not.toContain("removed"), { timeout: 3000 });
    // For Sam it is Kim who brought it back; nothing is said of it at Kim's.
    await says(sam, "1 new change");
    expect(kim.bar()).not.toContain("new change");
  }, 15_000);

  it("says that a teammate works on the same records with a newer version of the app, and who is still on an older one", async () => {
    const o = office(draft()), sam = o.person("Sam");
    await says(sam, "Only you can see these records");
    sam.press("Share"); await says(sam, "Share this app's records"); sam.press("Share with Sales"); await says(sam, "Shared with Sales");
    const kim = o.person("Kim", "member", { version: "0.1.1" });
    await says(kim, "Sam shares"); kim.press("Open the shared records");
    await says(sam, "Kim has a newer version of this app.");
    expect(kim.bar()).not.toContain("version");
    sam.press("Manage"); await says(sam, "0.1.1, and you have 0.1.0.");
    kim.press("Manage"); await says(kim, "Sam has an older version of this app than you.");
  });

  it("a task a teammate puts one's name on stands first, and says so before the list is opened", async () => {
    const tables = TABLES.replace('"stage":', '"owner":"text","stage":');
    const o = office(draft(html(tables, `${SCRIPT}\nwindow.give = (name, owner) => deals.add({ name, owner });`))), sam = o.person("Sam");
    await says(sam, "Only you can see these records");
    sam.press("Share"); await says(sam, "Share this app's records"); sam.press("Share with Sales"); await says(sam, "Shared with Sales");
    const kim = o.person("Kim");
    await says(kim, "Sam shares"); kim.press("Open the shared records"); await says(sam, "Kim has it open too.");
    await vi.waitFor(() => expect(JSON.stringify([...kim.kv.keys()])).toContain('/visit"'), { timeout: 6000 });
    const { give } = sam.win as unknown as { give(name: string, owner: string): void };
    const names = (kim.win as unknown as { people(): { name: string; me: boolean }[] }).people();
    give("Call Acme", names.find((p) => p.me)?.name ?? ""); await says(kim, "1 new change, with your name");
    give("Print it", "Sam"); await says(kim, "2 new changes, 1 with your name");
    kim.press("2 new changes, 1 with your name");
    await says(kim, "Sam added Call AcmeOwner: you");
    expect(kim.bar().indexOf("Call Acme")).toBeLessThan(kim.bar().indexOf("Print it"));
  }, 15_000);

  it("what is said about a record stays with it, in the app itself, and reaches the person it names", async () => {
    const o = office(draft()), sam = o.person("Sam");
    await says(sam, "Only you can see these records");
    expect(sam.bar()).not.toContain("Comment");
    sam.add("Acme"); await see(sam.list, "Acme:New");
    sam.press("Share"); await says(sam, "Share this app's records"); sam.press("Share with my 1 record"); await says(sam, "Shared with Sales");
    const kim = o.person("Kim");
    await says(kim, "Sam shares"); kim.press("Open the shared records"); await see(kim.list, "Acme:New");
    await vi.waitFor(() => expect(JSON.stringify([...kim.kv.keys()])).toContain('/visit"'), { timeout: 6000 });
    const type = (p: typeof sam, text: string) => { const b = p.el("[data-mini-team-bar] .mt-box"); b.value = text; b.dispatchEvent(new p.win.Event("input", { bubbles: true }) as unknown as Event); };
    sam.press("Comment"); await says(sam, "Everyone in Sales can read these.");
    sam.press("Acme"); await says(sam, "Comments on Acme");
    type(sam, "@Kim, who calls them?"); sam.press("Comment");
    await says(sam, "@Kim, who calls them?You");
    await says(kim, "1 new comment, with your name");
    kim.press("1 new comment, with your name"); await says(kim, "Sam commented on Acme");
    kim.press("Sam commented on Acme"); await says(kim, "@Kim, who calls them?Sam");
    type(kim, "I do, today."); kim.press("Comment");
    await says(sam, "I do, today.Kim");
    // The records are what they were: nothing said about one is in it.
    expect(kim.list()).toBe("Acme:New");
    kim.press("Back"); await says(kim, "New since you were last here"); kim.press("Got it"); await says(kim, "2 comments");
  }, 15_000);

  it("the team's \"What changed\" hears that something was done, not to what, and a press there opens what is new", async () => {
    const o = office(draft()), sam = o.person("Sam");
    const did = (p: typeof sam) => p.toShell.filter((m) => m.type === "shared.did").map((m) => ({ words: m.words, item: m.item }));
    await says(sam, "Only you can see these records");
    sam.add("Mine"); await see(sam.list, "Mine:New");
    expect(did(sam)).toEqual([]);
    sam.press("Share"); await says(sam, "Share this app's records");
    sam.press("Share with my 1 record"); await says(sam, "Shared with Sales");
    const item = { key: "records:deals", title: "Deals" };
    await see(() => did(sam), [{ words: "shared these records", item }]);

    const kim = o.person("Kim");
    await says(kim, "Sam shares"); kim.press("Open the shared records");
    await vi.waitFor(() => expect(JSON.stringify([...kim.kv.keys()])).toContain('/visit"'), { timeout: 6000 });
    expect(did(kim)).toEqual([]);
    sam.add("Secret name");
    await says(kim, "1 new change");
    sam.el("#win").click(); await see(kim.list, "Mine:Won,Secret name:New");
    await see(() => did(sam).slice(1), [{ words: "added a deal", item }, { words: "changed a deal", item }]);
    expect(JSON.stringify(did(sam))).not.toContain("Secret name");
    // What a teammate did and arrived here is theirs to tell.
    expect(did(kim)).toEqual([]);

    kim.send({ type: "command", id: "c1", name: "view.params", args: { sharedItem: "records:deals" } });
    await says(kim, "New since you were last here");
    expect(kim.bar()).toContain("Sam added Secret name");
    kim.press("Got it");
    await vi.waitFor(() => expect(kim.bar()).not.toContain("New since"), { timeout: 3000 });
    kim.send({ type: "command", id: "c2", name: "view.params", args: { sharedItem: "records:deals" } });
    kim.send({ type: "command", id: "c3", name: "view.params", args: { sharedItem: "somebody's words" } });
    expect(kim.bar()).not.toContain("New since");
  }, 15_000);

  it("a viewer who tries to change a shared record is told, and sees what is really there", async () => {
    const o = office(draft()), sam = o.person("Sam");
    await says(sam, "Only you");
    sam.press("Share"); await says(sam, "Share this app"); sam.press("Share with Sales");
    await says(sam, "Shared with Sales");
    sam.add("Acme");
    const vi1 = o.person("Vi", "viewer");
    await says(vi1, "Sam shares");
    vi1.press("Open the shared records");
    await see(vi1.list, "Acme:New");
    await says(vi1, "You can look but not change them.");
    vi1.el("#win").click();
    // In Mini's own line over the app, with what they typed to copy.
    const line = () => (vi1.el("[data-mini-saves]") as HTMLElement | null)?.shadowRoot?.querySelector("section")?.textContent ?? "";
    await vi.waitFor(() => expect(line()).toContain("That wasn't savedYou can look at these records but not change them.Copy itGot it"), { timeout: 3000 });
    await see(vi1.list, "Acme:New");
    expect(o.portal.filter((c) => c.startsWith("Vi POST"))).toEqual([]);
  });

  it("Mini's Agent changes shared records as the person: with their name and their role, and never the private ones", async () => {
    const d = draft(), o = office(d), sam = o.person("Sam");
    const ask = async (p: typeof sam, what: string, args: object) => {
      const id = `c${Math.random()}`;
      p.send({ type: "command", id, name: `${d.id}.deals.${what}-shared.v1`, args });
      return vi.waitFor(() => { const m = p.toShell.find((x) => x.re === id) as { output?: { item?: Record<string, unknown> }; error?: { message: string } } | undefined; if (!m) throw new Error("no answer"); return m; }, { timeout: 3000 });
    };
    // Asked while the app is still opening.
    expect((await ask(sam, "change", { name: "X" })).error?.message).toBe("These records are not shared.");
    await says(sam, "Only you");
    expect(sam.list()).toBe("");
    sam.press("Share"); await says(sam, "Share this app"); sam.press("Share with Sales");
    await says(sam, "Shared with Sales");
    const kim = o.person("Kim");
    await says(kim, "Sam shares"); kim.press("Open the shared records"); await says(kim, "Shared with");
    const made = await ask(kim, "change", { name: "Acme" });
    expect(made.output?.item).toMatchObject({ name: "Acme", stage: "New" });
    await see(sam.list, "Acme:New");
    expect(o.text()).toContain('"addedBy":"Kim"');
    await ask(sam, "change", { id: "Acme", stage: "won" });
    await see(kim.list, "Acme:Won");
    expect((await ask(sam, "change", { id: "Acme", stage: "Lost" })).error?.message).toMatch(/New or Won/);
    const vi1 = o.person("Vi", "viewer");
    await says(vi1, "Sam shares"); vi1.press("Open the shared records"); await see(vi1.list, "Acme:Won");
    for (const [what, args] of [["change", { name: "Vi's" }], ["change", { id: "Acme", stage: "New" }], ["remove", { id: "Acme" }]] as const)
      expect((await ask(vi1, what, args)).error?.message).toBe("You can look at these records but not change them.");
    expect(o.portal.filter((c) => c.startsWith("Vi POST"))).toEqual([]);
    await ask(kim, "remove", { id: "Acme" });
    await see(sam.list, "");
  });

  it("an app that can share declares those changes as ones that reach others, so the Agent is asked in every mode", () => {
    const m = JSON.parse(unzipStored(installPackage(draft()))["manifest.json"] ?? "{}") as { actions: { id: string; sideEffect: string; handler: string }[] };
    expect(m.actions.filter((a) => a.id.endsWith("-shared.v1")).map((a) => [a.id.split(".").at(-2), a.sideEffect, a.handler])).toEqual([["change-shared", "external", "ui"], ["remove-shared", "destructive", "ui"]]);
  });

  it("in a personal workspace nothing about sharing shows and the Portal is never asked", async () => {
    const o = office(draft()), me = o.person("Me", "member", { team: false });
    await vi.waitFor(() => expect(me.el("[data-started]")).toBeTruthy());
    me.add("Acme");
    await see(me.list, "Acme:New");
    expect(me.bar()).toBe("");
    expect((me.win as unknown as { people(): unknown }).people()).toEqual([]);
    expect(o.portal).toEqual([]);
  });

  it("the app's script is given no way to the Portal or the token", async () => {
    const o = office(draft()), sam = o.person("Sam");
    await says(sam, "Only you");
    const mb = JSON.stringify(Object.keys((sam.win as unknown as { __mbTeam: object }).__mbTeam));
    expect(mb).toBe('["open","version"]');
    expect(JSON.stringify(sam.toShell)).not.toContain("token-of");
  });
});
