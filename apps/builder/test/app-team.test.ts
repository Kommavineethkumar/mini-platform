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
import { composeApp } from "../src/core/ready/compose";
import { SPECS } from "../src/core/ready/specs";
import { unzipStored } from "../src/core/zip";
import type { AppDraft, Draft } from "../src/core/types";

const TABLES = '<script type="application/json" data-mini-tables>{"deals":{"one":"deal","title":"name","fields":{"name":"text!","stage":"choice: New | Won"}}}</script>';
const SCRIPT = `
const deals = mini.table("deals"), list = document.getElementById("list");
window.people = () => mini.people();
window.first = () => deals.all()[0].id;
window.drop = () => { window.gone = deals.remove(deals.all()[0].id); };
window.undo = () => deals.restore(window.gone);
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
    // Mini finds the key there for whoever goes on with the app: the first options in the page, as one JSON value (builder_team_key in crates/mini-host/src/apps.rs).
    const page = pageOf(d), at = page.search(/,\{"kv":(?:true|false),"notify":/), first = (end = page.indexOf("}", at)): unknown => {
      expect(end).toBeGreaterThan(at);
      try { return JSON.parse(page.slice(at + 1, end + 1)); } catch { return first(page.indexOf("}", end + 1)); }
    };
    expect(at).toBeGreaterThan(0);
    expect(first()).toMatchObject({ team: d.teamKey });
    const none = draft(html("", "document.title = localStorage.getItem('app:x') || 'x';"));
    expect(pageOf(none)).not.toContain("__mbTeam =");
    expect(pageOf(none)).not.toContain('"team"');
  });
});

const see = (what: () => unknown, want: unknown) => vi.waitFor(() => expect(what()).toEqual(want), { timeout: 3000 });
const says = (p: { bar(): string }, text: string) => vi.waitFor(() => expect(p.bar()).toContain(text), { timeout: 3000 });
/** Who said what in the comments that are open. */
const talk = (p: { win: unknown }) => [...(p.win as Window).document.querySelectorAll("[data-mini-team-bar] li.mt-c")].map((x) => `${x.querySelector(".mt-field")?.textContent}: ${x.querySelector(".mt-say")?.textContent}`);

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

  it("the Undo of a removal leaves the record as a teammate has it who put it back first and went on with it", async () => {
    const o = office(draft()), sam = o.person("Sam"), did = sam.win as unknown as { drop(): void; undo(): void };
    await says(sam, "Only you can see these records");
    sam.add("Acme"); await see(sam.list, "Acme:New");
    sam.press("Share"); await says(sam, "Share this app's records");
    sam.press("Share with my 1 record"); await says(sam, "Shared with Sales");
    const kim = o.person("Kim");
    await says(kim, "Sam shares"); kim.press("Open the shared records");
    await see(kim.list, "Acme:New");
    await vi.waitFor(() => expect(JSON.stringify([...kim.kv.keys()])).toContain('/visit"'), { timeout: 6000 });
    // Nobody else had it back: Undo is Sam's.
    did.drop(); await see(kim.list, "");
    did.undo(); await see(kim.list, "Acme:New");
    did.drop(); await see(kim.list, "");
    await says(kim, "1 new change");
    kim.press("1 new change"); await says(kim, "Sam removed Acme");
    kim.press("Put it back"); await see(sam.list, "Acme:New");
    kim.el("#win").click(); await see(sam.list, "Acme:Won");
    did.undo();
    await new Promise((r) => setTimeout(r, 300));
    expect([sam.list(), kim.list()]).toEqual(["Acme:Won", "Acme:Won"]);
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
    await see(() => talk(sam), ["You: @Kim, who calls them?"]);
    await says(kim, "1 new comment, with your name");
    kim.press("1 new comment, with your name"); await says(kim, "Sam commented on Acme");
    kim.press("Sam commented on Acme"); await see(() => talk(kim), ["Sam: @Kim, who calls them?"]);
    type(kim, "I do, today."); kim.press("Comment");
    await see(() => talk(sam), ["You: @Kim, who calls them?", "Kim: I do, today."]);
    // The records are what they were: nothing said about one is in it.
    expect(kim.list()).toBe("Acme:New");
    kim.press("Back"); await says(kim, "New since you were last here"); kim.press("Got it"); await says(kim, "2 comments");
  }, 15_000);

  it("the app's own page can lead to the comments on one record, and says how many there are", async () => {
    const own = `${SCRIPT}
const talk = document.createElement("button"); talk.id = "talk"; document.body.append(talk);
const say = () => { const d = deals.all()[0], c = d && mini.comments("deals", d.id); talk.textContent = c ? c.count + " comments" : "none"; talk.onclick = () => c.open(); };
deals.onChange(say); say();
window.keys = () => Object.keys(mini.comments("deals", deals.all()[0].id));
window.other = () => { try { mini.comments("people", "x"); } catch (e) { return e.message; } };`;
    const o = office(draft(html(TABLES, own))), sam = o.person("Sam");
    await says(sam, "Only you can see these records");
    sam.add("Acme"); await see(sam.list, "Acme:New");
    // Private records have nobody to say anything about them.
    expect(sam.el("#talk").textContent).toBe("none");
    sam.press("Share"); await says(sam, "Share this app's records"); sam.press("Share with my 1 record"); await says(sam, "Shared with Sales");
    await see(() => sam.el("#talk").textContent, "0 comments");
    const kim = o.person("Kim"), vi1 = o.person("Vi", "viewer");
    for (const p of [kim, vi1]) { await says(p, "Sam shares"); p.press("Open the shared records"); await see(p.list, "Acme:New"); }
    sam.el("#talk").focus(); sam.el("#talk").click();
    await says(sam, "Comments on Acme");
    // Who only looks has nothing to open until somebody said something.
    expect(vi1.el("#talk").textContent).toBe("none");
    const box = sam.el("[data-mini-team-bar] .mt-box"); box.value = "Who calls them?"; box.dispatchEvent(new sam.win.Event("input", { bubbles: true }) as unknown as Event);
    sam.press("Comment");
    for (const p of [sam, kim, vi1]) await see(() => p.el("#talk").textContent, "1 comments");
    kim.el("#talk").click(); await see(() => talk(kim), ["Sam: Who calls them?"]);
    // The app learns how many there are and no word of them.
    expect((kim.win as unknown as { keys(): string[] }).keys()).toEqual(["count", "open", "hand"]);
    expect((kim.win as unknown as { other(): string }).other()).toBe('This app has no table called "people".');
    // Closed again, the person is back on what they pressed.
    sam.press("Close"); await see(() => (sam.win.document.activeElement as unknown as HTMLElement | null)?.id, "talk");
  }, 15_000);

  it("so does the window Mini draws for a record, which makes way for them", async () => {
    const o = office(draft()), sam = o.person("Sam");
    // The window's own shadow root is closed to the page; the test holds on to it.
    let root: ShadowRoot | undefined;
    const proto = sam.win.Element.prototype as unknown as { attachShadow(i: object): ShadowRoot }, was = proto.attachShadow;
    proto.attachShadow = function (this: object, i: object) { const r = was.call(this, i); if ((this as Element).tagName === "MINI-RECORD") root = r; return r; };
    const feet = () => [...(root?.querySelectorAll("footer button") ?? [])] as HTMLElement[];
    const show = () => { const id = (sam.win as unknown as { first(): string }).first(); sam.send({ type: "command", name: "view.params", args: { table: "deals", record: id } }); };
    await says(sam, "Only you can see these records");
    sam.add("Acme"); await see(sam.list, "Acme:New");
    show(); await see(() => feet().map((b) => b.textContent), ["Archive", "Edit"]);
    sam.press("Share"); await says(sam, "Share this app's records"); sam.press("Share with my 1 record"); await says(sam, "Shared with Sales");
    show(); await see(() => feet().map((b) => b.textContent), ["Comment", "Hand to a teammate…", "Add to the Board", "Archive", "Edit"]);
    feet()[0]?.click();
    await says(sam, "Comments on Acme");
    expect(root?.querySelector("dialog")?.open ?? false).toBe(false);
  }, 15_000);

  it("and leads to its history, in Mini's own window for a record and in what the app is given", async () => {
    const o = office(draft(), { past: true }), sam = o.person("Sam"), roots: Record<string, ShadowRoot> = {};
    const proto = sam.win.Element.prototype as unknown as { attachShadow(i: object): ShadowRoot }, was = proto.attachShadow;
    proto.attachShadow = function (this: object, i: object) { const r = was.call(this, i); if ((this as Element).ownerDocument === (sam.win.document as unknown)) roots[(this as Element).tagName] = r; return r; };
    await says(sam, "Only you can see these records");
    sam.add("Acme"); await see(sam.list, "Acme:New");
    sam.press("Share"); await says(sam, "Share this app's records"); sam.press("Share with my 1 record"); await says(sam, "Shared with Sales");
    await says(sam, "History");
    const kim = o.person("Kim");
    await says(kim, "Sam shares"); kim.press("Open the shared records"); await see(kim.list, "Acme:New");
    kim.el("#win").click(); await see(sam.list, "Acme:Won");
    const id = (sam.win as unknown as { first(): string }).first();
    sam.send({ type: "command", name: "view.params", args: { table: "deals", record: id } });
    const feet = () => [...(roots["MINI-RECORD"]?.querySelectorAll("footer button") ?? [])] as HTMLElement[];
    await see(() => feet().map((b) => b.textContent), ["Comment", "Hand to a teammate…", "Add to the Board", "History", "Archive", "Edit"]);
    feet().find((b) => b.textContent === "History")?.click();
    const past = () => roots["MINI-HISTORY"]?.querySelector("dialog")?.textContent ?? "";
    await vi.waitFor(() => expect(past()).toContain("Kim changed it"), { timeout: 3000 });
    expect(past()).toContain("Stage: was New→, now Won");
    expect(o.portal.at(-1)).toMatch(/^Sam GET .+\.t-deals\/past$/);
  }, 15_000);

  it("and the record's page in a ready-made app", async () => {
    const spec = SPECS.find((s) => s.id === "customers") ?? SPECS[0];
    if (!spec) throw new Error("no ready-made app");
    const d = draft(composeApp(spec).html), o = office(d), sam = o.person("Sam", "member", { kv: [["tb:customers:c1", { id: "c1", createdAt: 1, updatedAt: 1, name: "Bo Lind" }]] });
    // happy-dom has no Option constructor; every browser does.
    // biome-ignore lint/complexity/useArrowFunction: the page calls it with new, which an arrow function does not allow
    vi.stubGlobal("Option", function (words: string, value: string) { const el = sam.win.document.createElement("option"); el.textContent = words; el.setAttribute("value", value); return el; });
    await says(sam, "Only you can see these records");
    const said = sam.el("#record-open");
    sam.send({ type: "command", name: "view.params", args: { table: "customers", record: "c1" } });
    await see(() => sam.el("#record-name").textContent, "Bo Lind");
    expect(said.hidden).toBe(true);
    sam.press("Share"); await says(sam, "Share this app's records"); sam.press("Share with my 1 record"); await says(sam, "Shared with Sales");
    // The shared records take the place of the person's own; the page stays on the same one.
    await see(() => [sam.el("#record").hidden, sam.el("#record-name").textContent, said.hidden, said.textContent], [false, "Bo Lind", false, "Comment"]);
    // Nothing here has a date yet, so nothing is said of one.
    expect([sam.el("#record-remind").hidden, sam.el("#record-due").textContent]).toEqual([true, ""]);
    said.click();
    await says(sam, "Comments on Bo Lind");
    vi.unstubAllGlobals();
  }, 15_000);

  it("a ready-made app offers only what this person may do", async () => {
    const spec = SPECS.find((x) => x.id === "customers");
    if (!spec) throw new Error("no ready-made app");
    const o = office(draft(composeApp(spec).html), { levels: true });
    const sam = o.person("Sam", "member", { kv: [["tb:customers:c1", { id: "c1", createdAt: 1, updatedAt: 1, name: "Bo Lind", stage: "New" }]] });
    // biome-ignore lint/complexity/useArrowFunction: the page calls it with new, which an arrow function does not allow
    vi.stubGlobal("Option", function (words: string, value: string) { const el = sam.win.document.createElement("option"); el.textContent = words; el.setAttribute("value", value); return el; });
    await says(sam, "Only you can see these records");
    sam.press("Share"); await says(sam, "Share this app's records"); sam.press("Share with my 1 record"); await says(sam, "Shared with Sales");
    const kim = o.person("Kim");
    await says(kim, "Sam shares"); kim.press("Open the shared records"); await says(kim, "Shared with Sales");
    const field = (sel: string) => kim.el(sel) as HTMLInputElement;
    const offered = () => [field("#add").hidden, field("#record-edit").hidden, field("#record-quick select").disabled, field("#note-form").hasAttribute("data-mini-off")];
    kim.send({ type: "command", name: "view.params", args: { table: "customers", record: "c1" } });
    await see(() => kim.el("#record-name").textContent, "Bo Lind");
    await see(offered, [true, false, false, false]);
    o.say("Sam", "add");
    await see(offered, [true, true, true, false]);
    o.say("Sam", "view");
    await see(offered, [true, true, true, true]);
    kim.el("#back").click();
    await see(() => field("#add").hidden, true);
    o.say("Sam", "add");
    await see(() => field("#add").hidden, false);
    vi.unstubAllGlobals();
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

  it("somebody taken out of the workspace while offline hears it from Mini, with what they wrote", async () => {
    const o = office(draft()), sam = o.person("Sam");
    await says(sam, "Only you can see these records"); sam.press("Share"); await says(sam, "Share this app's records"); sam.press("Share with Sales"); await says(sam, "Shared with Sales");
    const kim = o.person("Kim"); await says(kim, "Sam shares"); kim.press("Open the shared records"); await says(kim, "Shared with Sales");
    sam.add("Acme"); await see(kim.list, "Acme:New");
    kim.portal = "down";
    kim.add("From the train"); await see(kim.list, "Acme:New,From the train:New"); await says(kim, "You are offline.");
    kim.portal = "gone";
    kim.send({ type: "host.event", event: { type: "portal.resync", orgId: "org_1" } });
    await says(kim, "You can no longer see the records");
    expect(kim.toShell.filter((m) => m.type === "toast")).toEqual([{ mini: 1, type: "toast", tone: "error", text: expect.stringContaining("your change was not sent"), copy: "From the train" }]);
    expect(o.text()).not.toContain("From the train");
  }, 15_000);

  it("a shared record is one of the team's items: it is handed over from its page, and opened at by whoever gets it", async () => {
    const spec = SPECS.find((s) => s.id === "customers");
    if (!spec) throw new Error("no ready-made app");
    const row = (id: string, name: string): [string, unknown] => [`tb:customers:${id}`, { id, createdAt: 1, updatedAt: 1, name }];
    const o = office(draft(composeApp(spec).html)), sam = o.person("Sam", "member", { kv: [row("c1", "Bo Lind")] });
    const shown = (p: typeof sam) => p.toShell.filter((m) => m.type === "shared.show").map((m) => m.item);
    const asked = (p: typeof sam) => p.toShell.filter((m) => m.type === "shared.ask").map((m) => m.act);
    const info = (p: typeof sam, key: string) => p.send({ type: "shared.info", key, available: true, comments: 0, unread: 0, resolved: false });
    const page = (p: typeof sam) => (p.el("#record").hidden ? null : p.el("#record-name").textContent);
    await says(sam, "Only you can see these records");
    sam.send({ type: "command", name: "view.params", args: { table: "customers", record: "c1" } });
    await see(() => page(sam), "Bo Lind");
    // A private one is nobody's business.
    expect([sam.el("#record-hand").hidden, sam.el("#record-history").hidden, shown(sam)]).toEqual([true, true, []]);
    sam.press("Share"); await says(sam, "Share this app's records"); sam.press("Share with my 1 record"); await says(sam, "Shared with Sales");
    const item = { key: "record:customers:c1", title: "Bo Lind", discussion: "handOver" };
    await see(() => shown(sam).at(-1), item);
    await see(() => sam.el("#record-hand").hidden, false);
    sam.el("#record-hand").click();
    info(sam, item.key);
    await see(() => asked(sam), ["handOver"]);
    sam.el("#back").click();
    await see(() => shown(sam).at(-1), null);

    // Kim keeps records of her own. She is asked first, and then sees the one she was sent.
    const kim = o.person("Kim", "member", { kv: [row("k1", "Kim's own")] });
    await says(kim, "Sam shares");
    kim.send({ type: "command", id: "h1", name: "view.params", args: { sharedItem: item.key } });
    await says(kim, "What you opened is in the records Sam shares with Sales.");
    expect(page(kim)).toBeNull();
    kim.press("Open the shared records");
    await see(() => page(kim), "Bo Lind");
    // A viewer reads it and has nothing to hand over; one that is gone is said.
    const vi1 = o.person("Vi", "viewer");
    await says(vi1, "Sam shares"); vi1.press("Open the shared records"); await says(vi1, "You can look but not change them.");
    vi1.send({ type: "command", id: "h2", name: "view.params", args: { sharedItem: item.key } });
    await see(() => page(vi1), "Bo Lind");
    expect(vi1.el("#record-hand").hidden).toBe(true);
    kim.el("#back").click();
    kim.send({ type: "command", id: "h3", name: "view.params", args: { sharedItem: "record:customers:gone" } });
    // Mini's own window says it, once the record had time to arrive.
    await vi.waitFor(() => expect(kim.win.document.querySelector("mini-record")).not.toBeNull(), { timeout: 6000 });
    expect(page(kim)).toBeNull();
    // When sharing stops, Mini lets go of what it kept of them for the team.
    sam.press("Manage"); await says(sam, "Stop sharing for everyone"); sam.press("Stop sharing for everyone"); await says(sam, "Stop sharing for everyone?"); sam.press("Stop sharing");
    await see(() => sam.toShell.filter((m) => m.type === "shared.gone"), [{ mini: 1, type: "shared.gone", under: "record:" }]);
  }, 20_000);

  it("who was asked to approve a record says so in Mini's own window, and the app and everyone in it see who has answered", async () => {
    const HERE = `${SCRIPT} window.stands = () => { const l = mini.links("deals", deals.all()[0].id), a = l && l.approval; return a && { state: a.state, lines: a.lines, yours: !!a.yours, changed: !!a.changed, answer: !!l.answer, keys: Object.keys(a).sort().join() }; }; window.answer = () => mini.links("deals", deals.all()[0].id).answer();`;
    const o = office(draft(html(TABLES, HERE))), sam = o.person("Sam");
    await says(sam, "Only you"); sam.add("Acme"); await see(sam.list, "Acme:New");
    sam.press("Share"); await says(sam, "Share this app"); sam.press("Share with my 1 record"); await says(sam, "Shared with Sales");
    const kim = o.person("Kim"), vi1 = o.person("Vi", "viewer");
    for (const p of [kim, vi1]) { await says(p, "Sam shares"); p.press("Open the shared records"); await see(p.list, "Acme:New"); }
    const w = (p: typeof sam) => p.win as unknown as { stands(): { lines?: string[] } | null; first(): string; answer(): void }, id = w(sam).first(), key = `record:deals:${id}`;
    const asked = (p: typeof sam) => p.toShell.filter((m) => m.type === "shared.ask").map((m) => m.act), info = (p: typeof sam) => p.send({ type: "shared.info", key, available: true, comments: 0, unread: 0, resolved: false, asks: ["approve", "board", "answer"] });
    expect(w(kim).stands()).toBeNull();
    // As the Mini of whoever asked writes it, and then the Mini of whoever answered.
    const links = [...o.rooms.keys()].find((n) => n.endsWith(".comments"))?.replace(/comments$/, "links") ?? "";
    const says2 = (who: string, value: object) => o.write(who, links, `approval:deals:${id}`, { v: 1, by: "Sam", from: "Sam", ask: "m1", but: ["stage"], ...value });
    const lee = { id: "lee", name: "Lee Wu", said: "good", at: Date.now(), mark: "old" };
    says2("Sam", { state: "asked", note: "Is it final?", people: [lee, { id: "Kim", name: "Kim" }] });
    await see(() => w(kim).stands(), { state: "asked", lines: ["Sam asked for approval: Is it final?", "Lee approved it: It was changed since.", "It waits for your answer"], yours: true, changed: true, answer: true, keys: "by,changed,lines,note,people,state,yours" });
    expect(w(sam).stands()?.lines).toEqual(["You asked for approval: Is it final?", "Lee approved it: It was changed since.", "Kim has not answered yet"]);
    expect(w(vi1).stands()).toMatchObject({ yours: false, answer: false });
    await says(kim, "1 to approve"); await says(sam, "1 approval open"); expect(vi1.bar()).not.toContain("approv");
    kim.press("1 to approve"); await says(kim, "Sam asked for approval: Is it final?");
    kim.press("Answer…"); info(kim); await see(() => asked(kim), ["answer"]);
    w(kim).answer(); info(kim); await see(() => asked(kim), ["answer", "answer"]);
    says2("Kim", { state: "approved", to: ["Lee Wu", "Kim"], people: [lee, { id: "Kim", name: "Kim", said: "good", at: Date.now() }] });
    await see(() => w(sam).stands()?.lines, ["Lee approved it: It was changed since.", "Kim approved it"]);
    await vi.waitFor(() => { for (const p of [sam, kim]) expect(p.bar()).not.toMatch(/to approve|approval open/); }, { timeout: 3000 });
  }, 20_000);

  it("Mini's window of a record says who has answered in the app's own language", async () => {
    const o = office(draft(html(TABLES, `${SCRIPT} window.first = () => deals.all()[0].id;`).replace("<html>", '<html lang="de">'))), sam = o.person("Sam");
    await says(sam, "Only you"); sam.add("Acme"); await see(sam.list, "Acme:New");
    sam.press("Share"); await says(sam, "Share this app"); sam.press("Share with my 1 record"); await says(sam, "Shared with Sales");
    const kim = o.person("Kim"); await says(kim, "Sam shares"); kim.press("Open the shared records"); await see(kim.list, "Acme:New");
    const id = (sam.win as unknown as { first(): string }).first(), key = `record:deals:${id}`, links = [...o.rooms.keys()].find((n) => n.endsWith(".comments"))?.replace(/comments$/, "links") ?? "";
    o.write("Sam", links, `approval:deals:${id}`, { v: 1, by: "Sam", from: "Sam", ask: "m1", but: [], state: "asked", note: "Final?", people: [{ id: "lee", name: "Lee Wu", said: "changes", note: "Zu teuer", at: Date.now() }, { id: "Kim", name: "Kim" }] });
    let root: ShadowRoot | null = null;
    const proto = kim.win.Element.prototype as unknown as { attachShadow(i: object): ShadowRoot }, was = proto.attachShadow;
    proto.attachShadow = function (this: object, i: object) { const r = was.call(this, i); if ((this as Element).tagName === "MINI-RECORD") root = r; return r; };
    kim.send({ type: "command", id: "h1", name: "view.params", args: { sharedItem: key } });
    const words = () => root?.textContent ?? "";
    await vi.waitFor(() => expect(words()).toContain("Lee Wu möchte Änderungen: Zu teuer"), { timeout: 6000 });
    for (const text of ["Kim hat noch nicht geantwortet", ": Final?", "Antworten…"]) expect(words()).toContain(text);
    expect(words()).not.toMatch(/answered|asked for|Answer…/);
  }, 20_000);

  it("the open comments go along with the record's page, and a record a teammate sent opens with its own", async () => {
    const spec = SPECS.find((s) => s.id === "customers");
    if (!spec) throw new Error("no ready-made app");
    const row = (id: string, name: string): [string, unknown] => [`tb:customers:${id}`, { id, createdAt: 1, updatedAt: 1, name }];
    const o = office(draft(composeApp(spec).html)), sam = o.person("Sam", "member", { kv: [row("c1", "Bo Lind"), row("c2", "Ada Berg")] });
    const page = () => (sam.el("#record").hidden ? null : sam.el("#record-name").textContent);
    const about = () => /Comments on (Bo Lind|Ada Berg)/.exec(sam.bar())?.[1] ?? null;
    const box = () => sam.el("[data-mini-team-bar] .mt-box");
    const write = (text: string) => { box().value = text; box().dispatchEvent(new sam.win.Event("input", { bubbles: true }) as unknown as Event); };
    const search = (record: string) => sam.send({ type: "command", name: "view.params", args: { table: "customers", record } });
    await says(sam, "Only you can see these records");
    sam.press("Share"); await says(sam, "Share this app's records"); sam.press("Share with my 2 records"); await says(sam, "Shared with Sales");
    search("c1"); await see(page, "Bo Lind");
    await see(() => sam.el("#record-open").hidden, false);
    sam.el("#record-open").click(); await see(about, "Bo Lind");
    write("Who calls them?");
    // Back to the list: nothing is open, so there is nothing to talk about. What was begun is there with the record.
    sam.el("#back").focus(); sam.el("#back").click(); await see(about, null);
    search("c1"); await see(page, "Bo Lind");
    sam.el("#record-open").click(); await see(about, "Bo Lind"); expect(box().value).toBe("Who calls them?");
    // "Open" in Mini's inbox, while this person stands in the box: they asked for the other one.
    sam.send({ type: "command", id: "h1", name: "view.params", args: { sharedItem: "record:customers:c2" } });
    await see(page, "Ada Berg"); expect([about(), box().value]).toEqual(["Ada Berg", ""]);
    sam.send({ type: "command", id: "h2", name: "view.params", args: { sharedItem: "record:customers:c1" } });
    await see(page, "Bo Lind"); expect([about(), box().value]).toEqual(["Bo Lind", "Who calls them?"]);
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

  it("somebody who only adds sees what they may do: marked controls, mini.can, Mini's window for a record and the line", async () => {
    const marked = html(TABLES, `${SCRIPT}
      deals.onChange(() => { for (const d of deals.all()) if (!document.getElementById("e" + d.id)) { const b = document.createElement("button"); b.id = "e" + d.id; b.dataset.miniNeeds = "edit deals"; b.dataset.miniRecord = d.id; b.style.display = "flex"; document.querySelector("main").append(b); } });
      window.can = (what, one) => mini.can(what, "deals", one);`).replace('<button id="add">', '<button id="add" data-mini-needs="add deals">').replace('<button id="win">', '<button id="win" data-mini-needs="edit deals">');
    const o = office(draft(marked), { levels: true }), sam = o.person("Sam");
    const off = (p: typeof sam, id: string) => p.el(`#${id}`)?.hasAttribute("data-mini-off"), can = (p: typeof sam, what: string, one?: string) => (p.win as unknown as { can(w: string, o?: string): boolean }).can(what, one);
    await says(sam, "Only you");
    sam.add("Acme"); await see(sam.list, "Acme:New");
    const acme = (sam.win as unknown as { first(): string }).first();
    sam.press("Share"); await says(sam, "Who can do what…"); sam.press("Share with my 1 record"); await says(sam, "Shared with Sales");
    const kim = o.person("Kim");
    await says(kim, "Sam shares"); kim.press("Open the shared records"); await see(kim.list, "Acme:New");
    expect([off(kim, "add"), off(kim, "win"), can(kim, "edit", acme)]).toEqual([false, false, true]);
    // As Mini's own window writes it, while Kim has the app open.
    o.say("Sam", "add");
    await says(kim, "You can add, and change what you added.");
    await see(() => [off(kim, "add"), off(kim, "win"), off(kim, `e${acme}`)], [false, true, true]);
    expect([can(kim, "add"), can(kim, "edit"), can(kim, "edit", acme), can(kim, "manage"), can(sam, "manage")]).toEqual([true, false, false, false, true]);
    kim.add("Birch"); await see(sam.list, "Acme:New,Birch:New");
    const birch = Object.keys(o.rooms.get([...o.rooms.keys()].find((r) => r.endsWith(".t-deals")) ?? "")?.entries ?? {}).find((id) => id !== acme) ?? "";
    await see(() => off(kim, `e${birch}`), false);
    // Not held back by the screen alone: the change is refused, and the page shows what is really there.
    kim.el("#win").click();
    await see(kim.list, "Acme:New,Birch:New"); expect(sam.list()).toBe("Acme:New,Birch:New");
    // And back again: nobody has to open the app anew.
    o.say("Sam", "edit");
    await see(() => [off(kim, "win"), off(kim, `e${acme}`)], [false, false]);
    o.say("Sam", "none");
    await says(kim, "Sam shares records here with other people in Sales.");
    expect(kim.list()).toBe("");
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

  it("two Agents that change different fields of one record at the same moment both keep theirs", async () => {
    const d = draft(), o = office(d, { merges: true }), sam = o.person("Sam");
    type Said = { output?: { item?: Record<string, unknown> }; error?: { message: string } };
    const ask = async (p: typeof sam, args: object) => {
      const id = `c${Math.random()}`;
      p.send({ type: "command", id, name: `${d.id}.deals.change-shared.v1`, args });
      return vi.waitFor(() => { const m = p.toShell.find((x) => x.re === id) as Said | undefined; if (!m) throw new Error("no answer"); return m; }, { timeout: 3000 });
    };
    await says(sam, "Only you");
    sam.add("Acme"); await see(sam.list, "Acme:New");
    sam.press("Share"); await says(sam, "Share this app"); sam.press("Share with my 1 record"); await says(sam, "Shared with Sales");
    const kim = o.person("Kim");
    await says(kim, "Sam shares"); kim.press("Open the shared records"); await see(kim.list, "Acme:New");
    const both = await Promise.all([ask(sam, { id: "Acme", stage: "Won" }), ask(kim, { id: "Acme", name: "Acme Ltd" })]);
    expect(both.map((x) => x.error?.message)).toEqual([undefined, undefined]);
    for (const p of [sam, kim]) await see(p.list, "Acme Ltd:Won");
    // The same field: whoever comes second is told, and the first one's stays.
    const again = await Promise.all([ask(sam, { id: "Acme Ltd", name: "Acme A" }), ask(kim, { id: "Acme Ltd", name: "Acme B" })]);
    expect(again.map((x) => x.error?.message)).toEqual([undefined, expect.stringContaining("changed this first")]);
  });

  it("many shared records with one yes: each person only as far as they may, what was left out is said, and the old values put it back", async () => {
    const d = draft(), o = office(d, { levels: true }), sam = o.person("Sam");
    type Said = { output?: { changed: number; added: number; leftCount: number; problems: { row: number; message: string }[]; before: Record<string, unknown>[]; addedIds: string[] }; error?: { message: string } };
    const ask = async (p: typeof sam, records: unknown) => {
      const id = `c${Math.random()}`;
      p.send({ type: "command", id, name: `${d.id}.deals.change-many-shared.v1`, args: { records } });
      return vi.waitFor(() => { const m = p.toShell.find((x) => x.re === id) as Said | undefined; if (!m) throw new Error("no answer"); return m; }, { timeout: 3000 });
    };
    await says(sam, "Only you");
    expect((await ask(sam, [{ name: "X" }])).error?.message).toBe("These records are not shared.");
    sam.add("Acme"); await see(sam.list, "Acme:New");
    sam.press("Share"); await says(sam, "Share this app"); sam.press("Share with my 1 record"); await says(sam, "Shared with Sales");
    const kim = o.person("Kim");
    await says(kim, "Sam shares"); kim.press("Open the shared records"); await see(kim.list, "Acme:New");

    const first = await ask(kim, [{ name: "Birch" }, { id: "Acme", stage: "won" }, { id: "Acme", stage: "Lost" }, { id: "nobody", stage: "Won" }, { name: "Cedar", stage: "Won" }]);
    expect(first.output).toMatchObject({ changed: 1, added: 2, leftCount: 2, problems: [{ row: 3, message: expect.stringContaining("New or Won") }, { row: 4 }], before: [{ stage: "New" }] });
    await see(sam.list, "Acme:Won,Birch:New,Cedar:Won");
    // What came back as "before" is what puts it back.
    expect((await ask(kim, first.output?.before)).output).toMatchObject({ changed: 1, added: 0, before: [{ stage: "Won" }] });
    await see(sam.list, "Acme:New,Birch:New,Cedar:Won");
    // The same values again change nothing and send nothing.
    const sent = o.portal.length;
    expect((await ask(kim, [{ id: "Acme", stage: "New" }])).output).toMatchObject({ changed: 0, added: 0, leftCount: 0 });
    expect(o.portal.length).toBe(sent);

    // Kim may now add, and change what Kim added: Sam's record stays, the rest goes through.
    o.say("Sam", "add");
    await says(kim, "You can add, and change what you added.");
    const some = await ask(kim, [{ id: "Acme", stage: "Won" }, { id: "Birch", stage: "Won" }, { name: "Dune" }]);
    expect(some.output).toMatchObject({ changed: 1, added: 1, leftCount: 1, problems: [{ row: 1, message: "Someone else added it, and you may only change the ones you added." }] });
    await see(sam.list, "Acme:New,Birch:Won,Cedar:Won,Dune:New");
    expect((await ask(kim, [{ id: "Acme", stage: "Won" }])).error?.message).toBe("Someone else added it, and you may only change the ones you added.");

    // Only looking: nothing leaves this computer.
    o.say("Sam", "view");
    await says(kim, "You can look but not change them.");
    const before = o.portal.filter((c) => c.startsWith("Kim POST")).length;
    expect((await ask(kim, [{ id: "Birch", stage: "New" }, { name: "Elm" }])).error?.message).toBe("You can look at these records but not change them.");
    expect(o.portal.filter((c) => c.startsWith("Kim POST")).length).toBe(before);
    expect(sam.list()).toBe("Acme:New,Birch:Won,Cedar:Won,Dune:New");
    expect((await ask(sam, Array(51).fill({ name: "x" }))).error?.message).toMatch(/at most 50 shared deals/);
  }, 15_000);

  it("an app that can share declares those changes as ones that reach others, so the Agent is asked in every mode", () => {
    const m = JSON.parse(unzipStored(installPackage(draft()))["manifest.json"] ?? "{}") as { actions: { id: string; sideEffect: string; handler: string }[] };
    expect(m.actions.filter((a) => a.id.endsWith("-shared.v1")).map((a) => [a.id.split(".").at(-2), a.sideEffect, a.handler])).toEqual([["change-shared", "external", "ui"], ["change-many-shared", "external", "ui"], ["remove-shared", "destructive", "ui"]]);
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
