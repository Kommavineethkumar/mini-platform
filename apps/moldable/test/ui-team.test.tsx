// @vitest-environment happy-dom
// The notebook with pages a team shares: Sam's screen here, and Kim's book beside it over the same portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import type { CollabRole } from "@mini/types";
import { newPage, newSnippet, type Page } from "../src/core/notebook";
import { Session } from "../src/core/session";
import { listPages, savePage } from "../src/pages";
import type { TeamAccess } from "../src/services";
import { openTeamBook, type TeamBook } from "../src/teamBook";
import { Notebook } from "../src/ui/Notebook";
import { makeProps } from "./surface-fixtures";
import { device, portal, teamScope } from "./teamNet";
import { click, menuItem, mount, must, settle } from "./ui-helpers";

let net: ReturnType<typeof portal>, kim: TeamBook, current: ReturnType<typeof mount> | undefined;
beforeEach(async () => { net = portal(); kim = await openTeamBook(device(teamScope("member", "Kim"), net)); });
afterEach(async () => { current?.unmount(); current = undefined; await kim.close(); });

/** What is typed has been sent and drawn on both sides. */
const saved = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 480)); }); await settle(); };
const own = (title: string, ...sources: string[]): Page => ({ ...newPage(title), snippets: sources.map((s) => newSnippet("text", s)) });

async function open({ role = "member" as CollabRole, workspace = "Design", mine = [own("Diary", "Dear diary")], last = undefined as string | undefined, over = {} as Partial<TeamAccess> } = {}) {
  const dev = device(teamScope(role, "Sam", workspace), net), ran = vi.fn(async () => "file");
  const team: TeamAccess = {
    where: () => ({ key: dev.scope().key, name: dev.scope().label.workspace }), onWhere: (f) => dev.onScope(f),
    open: () => openTeamBook(dev), session: () => new Session({ readFile: ran }), ...over,
  };
  const t = makeProps({ team });
  for (const p of mine) await savePage(t.store, p);
  if (last) await t.store.set("nb:page", last);
  current = mount(<Notebook {...t.props} />);
  await settle();
  return { ...t, dev, ran, ui: current };
}
const type = (el: HTMLElement | null | undefined, value: string) => act(() => { const f = must(el, "field") as HTMLInputElement; f.value = value; f.dispatchEvent(new Event("input", { bubbles: true })); });
const button = (text: string) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === text);
const group = (name: string) => must(current).q(`[role="listbox"][aria-label="${name}"]`);
const rows = (name: string) => [...(group(name)?.querySelectorAll<HTMLElement>(".sf-opt-title") ?? [])].map((x) => x.textContent);
const more = async () => { await click(must(current).q('.sf-toolbar [aria-label="More"]')); };
const said = (sel: string) => must(must(current).q(sel), sel).textContent ?? "";
const dialog = () => must(document.querySelector('[role="dialog"]'), "dialog").textContent ?? "";
const heading = () => must(current).q("article")?.getAttribute("aria-label");

/** Kim shares "Plan", and Sam opens it. */
async function plan(snippets = [newSnippet("text", "Hello [[Notes]]"), newSnippet("script", 'readFile("x"); 40 + 2')], o: Parameters<typeof open>[0] = {}) {
  const id = await kim.share({ title: "Plan", snippets });
  const t = await open(o);
  await click(t.ui.byText('[role="option"]', "Plan"));
  await settle();
  return { ...t, id, parts: must(kim.page(id)).snippets.map((s) => s.id) };
}

describe("a notebook in a personal workspace", () => {
  it("shows nothing of any of this", async () => {
    await kim.share({ title: "Plan", snippets: [] });
    const opened = vi.fn();
    await open({ over: { where: () => null, open: opened } });
    expect(opened).not.toHaveBeenCalled();
    expect(said("nav")).toBe("New pageDiary");
    await more();
    expect(menuItem("Share a copy")).toBeUndefined();
    expect(document.body.textContent).not.toMatch(/shared|only you/i);
  });
  it("goes on with the person's own pages when the last page was a team's", async () => {
    await open({ last: "w_abc", over: { where: () => null } });
    expect(heading()).toBe("Diary");
  });
});

describe("a notebook in a team", () => {
  it("lists the person's own pages and the shared ones apart", async () => {
    await kim.share({ title: "Plan", snippets: [] });
    const t = await open();
    expect(rows("Page list")).toEqual(["Diary"]);
    expect(rows("Shared with Design")).toEqual(["Plan"]);
    type(t.ui.q('input[placeholder="Search pages"]'), "pla");
    await act(async () => { await new Promise((r) => setTimeout(r, 250)); });
    expect(rows("Page list")).toEqual([]);
    expect(rows("Shared with Design")).toEqual(["Plan"]);
    expect(said("nav")).toContain("1 match");
  });

  it("shares a copy only after saying what goes, and leaves the page itself alone", async () => {
    const t = await open({ mine: [own("Diary", "Dear diary", "See [[Secrets]]")] });
    expect(net.entries.size).toBe(0);
    await more();
    await click(menuItem("Share a copy"));
    const words = dialog();
    expect(words).toContain("Everyone in Design can read and change the copy. Your own page stays private");
    expect(words).toContain("The title “Diary” and 2 texts");
    expect(words).toContain("Results, and the files your scripts read");
    expect(words).toContain("The link to “Secrets” leads nowhere there");
    expect(net.entries.size).toBe(0);
    await click(button("Share the copy"));
    await settle();
    expect(kim.pages[0].snippets.map((s) => s.source)).toEqual(["Dear diary", "See [[Secrets]]"]);
    expect(heading()).toBe("Diary");
    expect(said(".sf-page-about")).toContain("Everyone in Design sees what you change here.");
    expect(document.activeElement).toBe(t.ui.q(".sf-toolbar input"));
    type(t.ui.q(".sf-toolbar input"), "Plan");
    await saved();
    expect(kim.pages[0].title).toBe("Plan");
    expect((await listPages(t.store)).map((p) => p.title)).toEqual(["Diary"]);
  });

  it("gives a second copy a name of its own, and says when a copy could not go", async () => {
    await kim.share({ title: "Diary", snippets: [] });
    await open();
    await more();
    await click(menuItem("Share a copy"));
    expect(dialog()).toContain("Design already has a page called “Diary”, so the copy gets a number.");
    net.refuse(true);
    await click(button("Share the copy"));
    await settle();
    expect(dialog()).toContain("Not saved. Check your connection");
    net.refuse(false);
    await click(button("Share the copy"));
    await settle();
    expect(rows("Shared with Design")).toEqual(["Diary", "Diary 2"]);
  });

  it("starts a shared page", async () => {
    const t = await open();
    await click(t.ui.q('[aria-label="New shared page"]'));
    await settle();
    expect(kim.pages.map((p) => p.title)).toEqual(["Untitled"]);
    expect(heading()).toBe("Untitled");
    expect(said('[role="option"][aria-selected="true"]')).toBe("Untitled");
  });

  it("runs nothing by itself, and a run stays here", async () => {
    const { ui, ran, services, id, parts } = await plan([newSnippet("script", 'defineView({ title: "Mine", build: (v) => text("x") }); readFile("x")'), newSnippet("example", 'example("kim", () => 1)')]);
    kim.write(id, parts[0], 'defineView({ title: "Mine", build: (v) => text("y") }); readFile("y")');
    await saved();
    expect(ran).not.toHaveBeenCalled();
    expect(ui.q(".sf-result")).toBeNull();
    const before = JSON.stringify(net.live());
    await click(ui.byText("button", "Run page"));
    await settle();
    expect(ran).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(net.live())).toBe(before);
    // The person's own workbench took nothing from it until they say so.
    expect(services.session.examples.list()).toEqual([]);
    expect(services.session.listTools()).toEqual([]);
    await click(button("Add to my Tools"));
    await settle();
    expect(services.session.listTools().map((x) => x.title)).toEqual(["Mine"]);
    expect(said(".sf-made")).toContain("In your Tools");
  });

  it("says when a script changed since it ran, and does not run it again", async () => {
    const { ui, ran, id, parts } = await plan();
    await click(ui.byText(".sf-snip button", "Run"));
    await settle();
    expect(said(".sf-value")).toContain("42");
    expect(said(".sf-result")).not.toContain("Changed since");
    kim.write(id, parts[1], 'readFile("y"); 1');
    await saved();
    expect(said(".sf-result")).toContain("Changed since you ran it.");
    expect(ran).toHaveBeenCalledTimes(1);
  });

  it("shows who is here and where they write", async () => {
    const { ui, id, parts } = await plan();
    await act(async () => { kim.at(id, parts[1]); await new Promise((r) => setTimeout(r, 100)); });
    expect(said(".presence-stack")).toContain("K");
    expect(said(`[data-part="${parts[1]}"]`)).toContain("Kim is writing here");
    expect(said(`[data-part="${parts[0]}"]`)).not.toContain("writing here");
    expect(said('[role="option"][aria-selected="true"] .sf-opt-sub')).toBe("Kim is here");
    await act(() => must(ui.q(`[data-part="${parts[1]}"] textarea`)).focus());
    await saved();
    expect(kim.writer(id, parts[1])?.name).toBe("Sam");
  });

  it("never takes the keyboard for a snippet someone else adds", async () => {
    const { ui, id, parts } = await plan();
    const field = must(ui.q(`[data-part="${parts[1]}"] textarea`));
    await act(() => field.focus());
    await act(async () => { kim.add(id, "text"); kim.add(id, "script"); });
    await settle();
    expect(ui.qa(".sf-snip")).toHaveLength(4);
    expect(document.activeElement).toBe(field);
    await click(ui.byText(".sf-toolbar button", "Add snippet"));
    await click(menuItem("Script"));
    await settle();
    expect(document.activeElement).toBe(ui.qa(".sf-snip")[4].querySelector("textarea"));
  });

  it("follows the person's own words when a teammate changed the same ones", async () => {
    const { ui, id, parts } = await plan();
    const field = ui.q(`[data-part="${parts[1]}"] textarea`) as HTMLTextAreaElement;
    await act(() => field.focus());
    kim.write(id, parts[1], "kim()");
    type(field, "sam()");
    field.setSelectionRange(2, 2);
    await act(async () => { await kim.flush(); });
    await saved();
    expect(must(kim.page(id)).snippets.map((s) => s.source)).toEqual(["Hello [[Notes]]", "kim()", "sam()"]);
    const mine = ui.qa(".sf-snip")[2];
    expect(mine.textContent).toContain("Kim changed the same words while you wrote, so both are kept. This is yours.");
    const at = document.activeElement as HTMLTextAreaElement;
    expect(mine.contains(at)).toBe(true);
    expect([at.value, at.selectionStart]).toEqual(["sam()", 2]);
  });

  it("removes a page for everyone only after saying so", async () => {
    const { ui } = await plan();
    await more();
    expect(menuItem("Import markdown")).toBeUndefined();
    await click(menuItem("Remove for everyone"));
    expect(dialog()).toContain("“Plan” will be gone for everyone in Design. Anyone who has it open can keep a copy.");
    expect(kim.pages).toHaveLength(1);
    await click(button("Remove for everyone"));
    await settle();
    expect(kim.pages).toEqual([]);
    expect(heading()).toBe("Diary");
    expect(document.activeElement).toBe(ui.q('[role="option"][aria-selected="true"]'));
    expect(ui.host.textContent).not.toContain("removed “Plan”");
  });

  it("brings a page back that could not be removed, and says so", async () => {
    const { ui } = await plan();
    await more();
    await click(menuItem("Remove for everyone"));
    net.refuse(true);
    await click(button("Remove for everyone"));
    await settle();
    net.refuse(false);
    expect(heading()).toBe("Plan");
    expect(ui.q("main .mini-banner")?.textContent).toContain("Not saved. Check your connection, then try again.");
    expect(kim.pages).toHaveLength(1);
  });

  it("tells a person whose page is removed, and offers a copy", async () => {
    const { id, store } = await plan();
    await act(async () => { kim.at(id); await new Promise((r) => setTimeout(r, 100)); await kim.removePage(id); });
    await settle();
    expect(said("main")).toContain("Kim removed “Plan”");
    await click(button("Keep a copy"));
    await saved();
    expect(heading()).toBe("Plan");
    expect((await listPages(store)).find((p) => p.title === "Plan")?.snippets.map((s) => s.source)).toEqual(["Hello [[Notes]]", 'readFile("x"); 40 + 2']);
    expect(kim.pages).toEqual([]);
  });

  it("opens links among the shared pages", async () => {
    const { ui } = await plan(undefined, { mine: [own("Notes", "Private")] });
    await click(ui.byText(".sf-prose button", "Notes"));
    expect(said("main")).toContain("Page 'Notes' does not exist. Create it?");
    await click(button("Create shared page"));
    await settle();
    expect(kim.pages.map((p) => p.title)).toEqual(["Notes", "Plan"]);
    expect(heading()).toBe("Notes");
    expect(said(".sf-back")).toContain("Plan");
  });

  it("lets a viewer read, run and keep a copy, and nothing else", async () => {
    const { ui, store } = await plan(undefined, { role: "viewer" });
    expect(said("nav")).toContain("You can read these pages, not change them.");
    expect(ui.q('[aria-label="New shared page"]')).toBeNull();
    expect(ui.q(".sf-toolbar input")).toBeNull();
    expect(ui.byText("button", "Add snippet")).toBeUndefined();
    expect(ui.q(".sf-snip-more")).toBeNull();
    expect((ui.q(".sf-snip textarea") as HTMLTextAreaElement).readOnly).toBe(true);
    await click(ui.byText(".sf-snip button", "Run"));
    await settle();
    expect(said(".sf-value")).toContain("42");
    await click(ui.byText(".sf-prose button", "Notes"));
    expect(said("main")).toContain("There is no shared page called 'Notes'.");
    await more();
    expect(menuItem("Remove for everyone")).toBeUndefined();
    await click(menuItem("Keep my own copy"));
    await saved();
    expect((await listPages(store)).map((p) => p.title).sort()).toEqual(["Diary", "Plan"]);
    await more();
    expect(menuItem("Share a copy")).toBeUndefined();
  });

  it("says what waits without a connection", async () => {
    const { ui, id, parts } = await plan();
    await act(async () => net.offline("sam"));
    expect(said("nav")).toContain("No connection. What you change waits on this device.");
    type(ui.q(`[data-part="${parts[1]}"] textarea`), "offline()");
    await saved();
    expect(said("article")).toContain("Your changes wait on this device");
    expect(said('[aria-selected="true"] .sf-opt-sub')).toBe("Waiting for a connection");
    await act(async () => net.online("sam"));
    await settle();
    expect(said("nav")).not.toContain("No connection");
    expect(must(kim.page(id)).snippets[1].source).toBe("offline()");
  });

  it("keeps working when the shared pages cannot be opened, and tries again", async () => {
    let fail = true;
    const dev = device(teamScope("member", "Sam"), net);
    const t = await open({ last: "w_gone", over: { open: async () => { if (fail) throw new Error("no"); return openTeamBook(dev); } } });
    expect(said("nav")).toContain("The shared pages could not be opened.");
    expect(said("main")).toContain("This shared page cannot be opened now.");
    await click(t.ui.byText('[role="option"]', "Diary"));
    expect(heading()).toBe("Diary");
    fail = false;
    await click(button("Try again"));
    await settle();
    expect(said("nav")).toContain("Nothing shared yet.");
  });

  it("puts the pages away when access is taken, and offers no copy of them", async () => {
    const { ui } = await plan();
    await act(async () => net.status("access-removed"));
    await settle();
    expect(said("nav")).toContain("You no longer have access to these pages.");
    expect(ui.host.textContent).not.toContain("Hello");
    expect(button("Keep a copy")).toBeUndefined();
  });

  it("keeps words that no longer fit anywhere as a page of the person's own", async () => {
    const { ui, id, parts, store } = await plan();
    await act(async () => net.offline("sam"));
    type(ui.q(`[data-part="${parts[1]}"] textarea`), "typed on a train");
    await saved();
    await click(ui.byText('[role="option"]', "Diary"));
    await act(async () => { await kim.removePage(id); net.online("sam"); });
    await saved();
    expect(said("main")).toContain("They are in a page of your own, “My words from Plan”.");
    expect((await listPages(store)).find((p) => p.title === "My words from Plan")?.snippets.map((s) => s.source)).toEqual(["typed on a train"]);
  });

  it("saves what was typed and leaves the room when the notebook goes", async () => {
    const { ui, id, parts } = await plan();
    type(ui.q(`[data-part="${parts[1]}"] textarea`), "last()");
    ui.unmount();
    current = undefined;
    await saved();
    expect(must(kim.page(id)).snippets[1].source).toBe("last()");
    expect(kim.others).toEqual([]);
  });

  it("puts a page away in another team, and opens that team's pages", async () => {
    const { dev } = await plan();
    const other = { ...teamScope("member", "Sam", "Research"), key: "w:acc_1/org_1/ws_2", workspaceId: "ws_2" };
    await act(async () => dev.setScope(other));
    await settle();
    expect(said("nav")).toContain("Shared with Research");
  });
});
