// @vitest-environment happy-dom
// Topics as a person meets them (src/ui/topics/): nothing until there is one, then one topic at a time in New, Saved, Sites and Search.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => (await import("./ui.setup")).sdk);
import { all, button, host, must, press, row, settle, start, stop, type } from "./ui.setup";

type Kv = { get: (k: string) => Promise<unknown>; set: (k: string, v: unknown) => Promise<void> };
const kv = () => host.now.mini.kv as Kv, kept = async () => (await kv().get("view:topics")) as { topics: { id: string; name: string }[]; sites: Record<string, string[]>; pages: Record<string, string[]> };
beforeEach(() => { vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList); });
afterEach(() => { stop(); vi.restoreAllMocks(); });
const CARE = { v: 1, topics: [{ id: "a", name: "Seaside", hue: "blue" }, { id: "b", name: "Making", hue: "amber" }], sites: { tidepoolnotes: ["a"], smallrepairs: ["b"] }, pages: {} };
const open = async (o: Parameters<typeof start>[0] = {}) => { await start({ ...o, host: (f) => { void (f.mini.kv as Kv).set("view:topics", structuredClone(CARE)); o.host?.(f); } }); };
const chips = () => all(".topic-chip").map((c) => c.getAttribute("aria-label") ?? c.textContent);
const chip = (name: string) => must(all(".topic-chip").find((c) => c.querySelector(".ell")?.textContent === name), name);
const item = (name: string) => must(all('[role="menuitem"]').find((m) => (m.querySelector(".t")?.textContent ?? m.textContent) === name), name);
const tick = async (name: string) => { const box = must(all("[role=dialog] label").find((l) => l.textContent?.startsWith(name))?.querySelector("input"), name); await act(async () => { box.click(); }); await settle(); };
const posts = () => all('[data-row^="post:"]').map((r) => must(r.dataset.row).split(":")[1]);

describe("before there is a topic", () => {
  it("shows nothing over the lists, and one row in More", async () => {
    await start();
    expect(document.querySelector(".topic-bar")).toBeNull();
    await press("More"); await press(item("Topics"));
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("No topics yet.");
  });
  it("makes one, asks what is in it, and reads it", async () => {
    await start();
    await press("More"); await press(item("Topics")); await press("New topic");
    await type("Name", "Seaside"); await press("Make topic");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("What is in Seaside");
    await tick("Tide Pool Notes"); await press("Save"); await press("Done");
    const t = await kept();
    expect(t.sites).toEqual({ tidepoolnotes: [t.topics[0]?.id] });
    expect(new Set(posts()).size).toBeGreaterThan(1);
    await press(chip("Seaside"));
    expect(new Set(posts())).toEqual(new Set(["tidepoolnotes"]));
    expect(chip("Seaside").getAttribute("aria-checked")).toBe("true");
    await press(chip("All"));
    expect(new Set(posts()).size).toBeGreaterThan(1);
  });
});

describe("one topic at a time", () => {
  it("counts what is in each list, and keeps the topic from one to the next", async () => {
    await open();
    expect(chips()[0]).toMatch(/^All, \d+ unread$/);
    await press(chip("Making"));
    expect(new Set(posts())).toEqual(new Set(["smallrepairs"]));
    await press("Sites");
    expect(all('[data-row^="site:"]').map((r) => r.dataset.row)).toEqual(["site:smallrepairs"]);
    expect(row("site:smallrepairs").closest(".row")?.textContent).toContain("Making");
    await press("Saved");
    expect(chip("Making").getAttribute("aria-label")).toMatch(/^Making, \d+ saved$/);
  });
  it("marks only its own posts as read", async () => {
    await open();
    await press(chip("Seaside")); await press("More"); await press(item("Mark all in Seaside as read"));
    const marked = host.now.calls.filter(([a]) => a === "articles.posts.mark.v1").flatMap(([, i]) => (i as { items: { siteId: string }[] }).items.map((x) => x.siteId));
    expect(new Set(marked)).toEqual(new Set(["tidepoolnotes"]));
  });
  it("works on the front page too", async () => {
    await open({ width: 1200, host: (f) => { void (f.mini.kv as Kv).set("view:look", "front"); } });
    await press(chip("Seaside"));
    expect(document.querySelector('.paper[data-look="front"]')).not.toBeNull();
    expect(new Set(posts())).toEqual(new Set(["tidepoolnotes"]));
  });
  it("says so when a topic is empty, and offers to fill it", async () => {
    await open({ host: (f) => { void (f.mini.kv as Kv).set("view:topics", { ...CARE, sites: {} }); } });
    await press(chip("Making"));
    expect(document.querySelector(".end-title")?.textContent).toBe("No sites in Making yet");
    await press("Choose what is in it"); await tick("Small Repairs"); await press("Save");
    expect(new Set(posts())).toEqual(new Set(["smallrepairs"]));
  });
  it("goes back to everything when its topic is removed, and Undo brings it back whole", async () => {
    await open();
    await press(chip("Making")); await press("Edit topics"); await press("More for Making"); await press(item("Remove topic"));
    expect((await kept()).sites).toEqual({ tidepoolnotes: ["a"] });
    await press("Done");
    expect(new Set(posts()).size).toBeGreaterThan(1);
    await press("Undo");
    expect(await kept()).toEqual(CARE);
  });
});

describe("putting things into topics", () => {
  it("files a site from its own menu, also under a name written there", async () => {
    await open();
    await press("Sites"); await press(row("site:smallrepairs")); await press("Site options"); await press(item("Put in a topic"));
    await tick("Seaside"); await type("New topic", "House"); await press("Save");
    const t = await kept(), house = must(t.topics.find((x) => x.name === "House"));
    expect(t.sites.smallrepairs).toEqual(["a", "b", house.id]);
    expect(document.querySelector("[role=dialog]")).toBeNull();
    await press("Undo");
    expect(await kept()).toEqual(CARE);
  });
  it("files a saved page, for itself alone", async () => {
    await open();
    await press("Saved");
    const more = must(all("button").find((b) => b.getAttribute("aria-label")?.startsWith("More for ")));
    const id = must(more.closest(".row")?.querySelector<HTMLElement>("[data-row]")?.dataset.row).slice("page:".length);
    await press(more); await press(item("Put in a topic")); await tick("Making"); await press("Save");
    expect((await kept()).pages[id]).toBeDefined();
    expect((await kept()).sites).toEqual(CARE.sites);
  });
  it("joins two, and changes a name", async () => {
    await open();
    await press("Edit topics"); await press("More for Seaside"); await press(item("Join with another topic")); await press("Join topics");
    expect(await kept()).toMatchObject({ topics: [{ id: "b" }], sites: { tidepoolnotes: ["b"], smallrepairs: ["b"] } });
    await press("More for Making"); await press(item("Change name and colour")); await type("Name", "Hands"); await press("Red"); await press("Save");
    expect((await kept()).topics).toEqual([{ id: "b", name: "Hands", hue: "rose" }]);
  });
  it("comes back in the list to the topic the keyboard left, or to New topic", async () => {
    await open();
    await press("Edit topics");
    const at = () => (document.activeElement?.closest("li")?.querySelector("b") ?? document.activeElement)?.textContent;
    await press("More for Making"); await press(item("Change name and colour")); await press("Cancel"); await settle(40);
    expect(at()).toBe("Making");
    await press(must(all(".topic-open")[1])); await press("Cancel"); await settle(40);
    expect(at()).toBe("Making");
    await press("New topic"); await press("Cancel"); await settle(40);
    expect(at()).toBe("New topic");
  });
  it("says that a topic was made there, and has the field ready for the next one", async () => {
    await open();
    await press("Sites"); await press(row("site:smallrepairs")); await press("Site options"); await press(item("Put in a topic"));
    const told = must(document.querySelector('[role=dialog] [role="status"]'));
    expect(told.textContent).toBe("");
    await type("New topic", "House"); await press("Make");
    expect([told.isConnected, told.textContent, (document.activeElement as HTMLInputElement).labels?.[0]?.textContent]).toEqual([true, "House is made and ticked.", "New topic"]);
  });
  it("changes nothing it cannot read, and says why", async () => {
    await start({ host: (f) => { void (f.mini.kv as Kv).set("view:topics", { v: 9, all: "new" }); } });
    await press("More"); await press(item("Topics")); await press("New topic"); await type("Name", "Seaside"); await press("Make topic");
    expect(document.body.textContent).toContain("could not be read, so nothing was changed");
    expect(await kv().get("view:topics")).toEqual({ v: 9, all: "new" });
    expect(button("Make topic")).toBeTruthy();
  });
});

describe("words in titles, and other readers", () => {
  it("brings posts of any site under a topic by the words in their titles", async () => {
    await open();
    await press("Edit topics"); await press("More for Making"); await press(item("Choose what is in it"));
    await type("Words in titles", "x");
    expect(button("Save").hasAttribute("disabled")).toBe(true);
    await type("Words in titles", "limpet"); await press("Save"); await press("Done");
    await press(chip("Making"));
    expect(row("post:tidepoolnotes:limpet")).toBeTruthy();
    expect(new Set(posts())).toEqual(new Set(["smallrepairs", "tidepoolnotes"]));
    await press("Sites");
    expect(all('[data-row^="site:"]').map((r) => r.dataset.row)).toEqual(["site:smallrepairs"]);
  });
  it("takes topics along in the file, and makes them of folders that are brought in", async () => {
    await open();
    let saved: Blob | undefined;
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { saved = b as Blob; return "blob:x"; });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await press("More"); await press("Take your sites with you");
    const file = await must(saved).text();
    stop();
    await start({ change: (s) => { s.sites = []; } });
    await press("More"); await press("Bring sites from another reader");
    const box = must(document.querySelector("textarea"));
    await act(async () => { box.value = file; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await press("Show the sites"); await press(must(all("[role=dialog] button").find((b) => /^Follow \d+ sites$/.test(b.textContent ?? "")))); await settle(60);
    const t = await kept(), sea = must(t?.topics.find((x) => x.name === "Seaside"));
    expect(t.topics.map((x) => x.name).sort()).toEqual(["Making", "Seaside"]);
    expect(Object.values(t.sites).filter((ids) => ids.includes(sea.id))).toHaveLength(1);
    await press("Undo"); await settle(20);
    expect((await kept()).topics).toEqual([]);
  });
});
