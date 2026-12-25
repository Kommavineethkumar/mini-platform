// @vitest-environment happy-dom
// The reading list a workspace shares, over a room in memory: "Ben" is the person here, and what Asha does comes in from outside.
import type { CollabScope, SharedInfo } from "@mini/sdk";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => (await import("./ui.setup")).sdk);
import { articleKey, readKey, type SharedArticle, toShare } from "../src/core/teamReading";
import type { SavedPage } from "../src/core/types";
import { forgetWhole } from "../src/ui/whole";
import { createTeam } from "./teamRoom";
import { all, button, calls, host, key, must, press, root, row, settle, start, stop, type } from "./ui.setup";

const team = createTeam();
let shown: ({ key: string; title: string } | null)[], did: unknown[][], open: ((key: string) => void) | undefined, heard: ((i: SharedInfo) => void) | undefined, talks: number;
beforeEach(() => { shown = []; did = []; open = undefined; heard = undefined; talks = 0; });
afterEach(() => { stop(); team.reset(); forgetWhole(); vi.restoreAllMocks(); });

const by = (url: string, title: string, why = "", who = { id: "asha", name: "Asha" }, at = Date.now() - 3_600_000) => must(toShare({ url, title, site: "River Notes", why }, who, at), url);
const RIVER = by("https://river.example/floods", "How rivers move", "The part on floods is ours");
const SEA = by("https://sea.example/tide", "The tide table", "", { id: "cy", name: "Cy" }, Date.now() - 7_200_000);
const QUIET: SharedInfo = { available: false, comments: 0, unread: 0, resolved: false };
const put = (a: { id: string; value: SharedArticle }) => team.put("reading", a.value.who.id, articleKey(a.id), a.value);
async function begin(o: { scope?: CollabScope | null; width?: number; params?: unknown; change?: Parameters<typeof start>[0] extends infer P ? P extends { change?: infer C } ? C : never : never } = {}) {
  await start({
    width: o.width ?? 500, ...(o.params ? { params: o.params } : {}), ...(o.change ? { change: o.change } : {}),
    host: (f) => {
      const scope = o.scope === undefined ? team.scope() : o.scope ?? undefined;
      team.state.scope = scope;
      const call = f.mini.call;
      Object.assign(f.mini, {
        collab: team.collab, context: { workspace: "acc/ws" },
        shared: { info: () => QUIET, onInfo: (cb: (i: SharedInfo) => void) => { heard = cb; cb(QUIET); return () => { heard = undefined; }; }, discuss: () => { talks += 1; }, show: (i: (typeof shown)[number]) => { shown.push(i); }, did: (...a: unknown[]) => { did.push(a); }, gone: (key: string) => { did.push(["gone", key]); }, onOpen: (cb: (key: string) => void) => { open = cb; return () => { open = undefined; }; } },
        // As the real worker does: a saved copy's id is made from its address.
        call: async (action: string, input: { url?: string }) => {
          const out = await call(action, input) as { page: SavedPage };
          if (action !== "articles.saved.put.v1") return out;
          const id = must(toShare({ url: out.page.url, title: "x", site: "", why: "" }, { id: "", name: "" }, 1)).id;
          f.data.savedBlocks[id] = f.data.savedBlocks[out.page.id] ?? [];
          f.data.saved = f.data.saved.map((p) => (p.id === out.page.id ? { ...p, id } : p));
          return { ...out, page: { ...out.page, id } };
        },
      });
    },
  });
  await settle(5);
}
const item = (name: string) => all('[role^="menuitem"]').find((m) => m.textContent?.startsWith(name));
/** What was asked about one page: Articles also makes its own copies of new posts. */
const about = (action: string, id: string) => calls(action).filter((i) => JSON.stringify(i).includes(id));
const toList = async () => { await press(button("Saved")); await press("Shared with Flat 4"); };
const text = (sel: string) => all(sel).map((e) => e.textContent);
const say = async (words: string) => { const box = must(document.querySelector("textarea")); await act(async () => { box.value = words; box.dispatchEvent(new Event("input", { bubbles: true })); }); };
const inDialog = (name: string) => must([...must(document.querySelector('[role="dialog"]')).querySelectorAll("button")].find((b) => b.textContent === name), name);
const undo = async () => { await press(must(all("button").find((b) => b.textContent === "Undo"), "Undo")); };

it("shares the open article with a line on why, says first what goes along, and takes it back", async () => {
  await begin();
  expect(root.textContent).not.toContain("Shared with Flat 4");
  await press(row("post:tidepoolnotes:limpet"));
  await press("More for this article");
  await press(must(item("Share with Flat 4…")));
  const dialog = must(document.querySelector('[role="dialog"]'));
  expect(dialog.textContent).toContain("https://tidepoolnotes.example/limpet");
  expect(dialog.textContent).toContain("Your highlights, and how far you read, stay with you.");
  expect(team.all("reading")).toEqual([]);
  await say("Short, and good on limpets");
  await press(inDialog("Share"));
  const [entry] = team.all("reading");
  expect(entry).toMatchObject({ by: "me1", value: { url: "https://tidepoolnotes.example/limpet", why: "Short, and good on limpets", who: { id: "me1", name: "Ben" } } });
  expect(Object.keys(entry?.value).sort()).toEqual(["at", "site", "title", "url", "who", "why"]);
  expect(text(".team-line p")).toEqual(["You shared this with Flat 4", "“Short, and good on limpets”"]);
  expect(shown.at(-1)).toEqual({ key: entry?.id, title: entry?.value.title });
  expect(did).toEqual([["shared an article to read", { key: entry?.id, title: entry?.value.title }]]);
  // It is there once: the menu leads to the list now.
  await press("More for this article");
  expect([item("Share with"), !!item("See what Flat 4 shares")]).toEqual([undefined, true]);
  await key("Escape");
  await undo();
  expect(team.all("reading")).toEqual([]);
  expect([document.querySelector(".team-line"), shown.at(-1)]).toEqual([null, null]);
});

it("leaves a teammate's share, and what a teammate changed since, as they are", async () => {
  await begin();
  const share = async () => { await press("More for this article"); await press(must(item("Share with Flat 4…"))); await say("Mine"); await press(inDialog("Share")); };
  await press(row("post:tidepoolnotes:limpet"));
  // Asha shares it in the moment before Ben's gets there.
  const page = by("https://tidepoolnotes.example/limpet", "Limpets", "Hers");
  team.state.first = () => put(page);
  await share();
  expect(team.all("reading").map((e) => e.value.why)).toEqual(["Hers"]);
  await press(inDialog("Cancel"));
  // Taken off and shared by Ben; then Asha shares it anew, and his Undo is of what he wrote.
  await act(async () => { team.drop("reading", articleKey(page.id)); });
  await share();
  expect(team.all("reading").map((e) => e.value.why)).toEqual(["Mine"]);
  await act(async () => { team.drop("reading", articleKey(page.id)); put(page); });
  await undo();
  expect(team.all("reading").map((e) => e.value.why)).toEqual(["Hers"]);
});

it("says without a connection that what the person shares goes out later, not that the team has it", async () => {
  await begin();
  await act(async () => { team.setStatus("offline"); });
  await press(row("post:tidepoolnotes:limpet")); await press("More for this article"); await press(must(item("Share with Flat 4…"))); await press(inDialog("Share"));
  expect(document.body.textContent).toContain("Flat 4 gets it once you are back online.");
  expect(document.body.textContent).not.toContain("Shared with Flat 4.");
});

it("lists what the team shares, not read first, and opens one without keeping it", async () => {
  put(RIVER); put(SEA); team.put("reading", "me1", readKey(SEA.id, "me1"), { name: "Ben" }); team.put("reading", "asha", readKey(SEA.id, "cy"), { name: "Cy" });
  await begin();
  await press(button("Saved"));
  expect(must(document.querySelector('.to-marks[data-to="team"]')).textContent).toBe("Shared with Flat 41 to read");
  await press("Shared with Flat 4");
  expect(document.activeElement?.textContent).toBe("Shared with Flat 4");
  expect(shown.at(-1)).toEqual({ key: "reading", title: "Reading list" });
  expect(text(".marks .head-title")).toEqual(["To read", "Read, or shared by you"]);
  expect(text(".marks .row-title")).toEqual(["How rivers move", "The tide table"]);
  // Asha's word that Cy read it does not count.
  expect(text(".marks .row-where")).toEqual(["Read by you"]);

  await press(row(`shared:${RIVER.id}`));
  await settle(5);
  expect(calls("articles.page.fetch.v1")).toEqual([{ url: "https://river.example/floods" }]);
  expect(document.querySelector("h1")?.textContent).toBe("How rivers move");
  expect(text(".team-line p")).toEqual(["Asha shared this with Flat 4", "“The part on floods is ours”"]);
  expect(shown.at(-1)).toEqual({ key: articleKey(RIVER.id), title: "How rivers move" });
  expect(about("articles.saved.put.v1", "river.example")).toEqual([]);
  // Opening it says nothing to the team. A press does, and a second one takes it back.
  expect(team.all("reading").some((e) => e.id === readKey(RIVER.id, "me1"))).toBe(false);
  await press("I've read this");
  expect(team.all("reading").find((e) => e.id === readKey(RIVER.id, "me1"))).toMatchObject({ by: "me1", value: { name: "Ben" } });
  expect([button("I've read this").getAttribute("aria-pressed"), must(document.querySelector(".team-read p")).textContent]).toEqual(["true", "Read by you"]);
  await act(async () => { team.put("reading", "asha", readKey(RIVER.id, "asha"), { name: "Asha" }); });
  expect(must(document.querySelector(".team-read p")).textContent).toBe("Read by you and Asha");
  await press("I've read this");
  expect(must(document.querySelector(".team-read p")).textContent).toBe("Read by Asha");

  // Back, the keyboard is on its row; Escape leads out to the way in.
  await key("Escape");
  expect((document.activeElement as HTMLElement).dataset.row).toBe(`shared:${RIVER.id}`);
  await key("Escape");
  expect([document.querySelector(".marks"), document.activeElement?.textContent]).toEqual([null, "Shared with Flat 4"]);
});

it("keeps a copy when the person saves it, and opens that from then on", async () => {
  put(RIVER);
  await begin({ width: 1000 });
  await toList();
  await press(row(`shared:${RIVER.id}`)); await settle(5);
  await press("Save"); await settle(5);
  expect(about("articles.saved.put.v1", "river.example")).toMatchObject([{ url: "https://river.example/floods", title: "How rivers move" }]);
  expect(must(document.querySelector(".pane .top button[aria-pressed]")).textContent).toBe("Saved");
  await key("Escape");
  await press(row(`shared:${RIVER.id}`)); await settle(5);
  expect(about("articles.saved.get.v1", RIVER.id)).toEqual([{ id: RIVER.id }]);
  expect(text(".team-line p")[0]).toBe("Asha shared this with Flat 4");
  expect(row(`shared:${RIVER.id}`).getAttribute("aria-current")).toBe("true");
});

it("opens the post itself when the person follows its site, and the arrows go through the list", async () => {
  put(by("https://tidepoolnotes.example/limpet", "Limpets")); put(SEA);
  await begin({ width: 1000 });
  await toList();
  await key("ArrowDown");
  const first = document.activeElement as HTMLElement;
  await key("ArrowDown");
  expect([first.textContent, document.activeElement?.textContent]).toEqual(["Limpets", "The tide table"]);
  await press(first); await settle(5);
  expect(about("articles.post.get.v1", "limpet")).toMatchObject([{ siteId: "tidepoolnotes", id: "limpet" }]);
  expect(calls("articles.page.fetch.v1")).toEqual([]);
  await key("j", must(document.querySelector(".pane h1"))); await settle(5);
  expect(document.querySelector("h1")?.textContent).toBe("The tide table");
});

it("lets the sharer take one off with Undo, and nobody else but who runs the place", async () => {
  const own = by("https://a.example/mine", "Mine", "", { id: "me1", name: "Ben" }); put(RIVER); put(own);
  await begin();
  await toList();
  await press("More for How rivers move");
  expect(item("Take off the list")).toBeUndefined();
  await press(must(item("I've read this")));
  expect(team.all("reading").map((e) => e.id)).toContain(readKey(RIVER.id, "me1"));
  await press("More for Mine");
  await press(must(item("Take off the list")));
  expect(text(".marks .row-title")).toEqual(["How rivers move"]);
  // What the team keeps lets go of its name, and has it again with Undo.
  expect(did.splice(0)).toEqual([["gone", articleKey(own.id)]]);
  await undo();
  expect(did).toEqual([["put an article back", { key: articleKey(own.id), title: "Mine" }]]);
  expect(text(".marks .row-title").sort()).toEqual(["How rivers move", "Mine"]);
});

it("opens what a teammate's link names, with the keyboard in the article, and says when it is gone", async () => {
  put(RIVER);
  await begin({ width: 1000 });
  await act(async () => { open?.(articleKey(RIVER.id)); }); await settle(5);
  expect([document.querySelector(".pane h1")?.textContent, document.activeElement?.tagName]).toEqual(["How rivers move", "H1"]);
  await act(async () => { open?.("a:pgone"); }); await settle(5);
  expect(document.body.textContent).toContain("This article is not on the list any more.");
});

it("a teammate's link takes nothing half written away", async () => {
  put(RIVER);
  await begin({ width: 1000 });
  await press("Add"); await type("Address", "sea.example");
  await act(async () => { open?.(articleKey(RIVER.id)); }); await settle(5);
  expect(document.body.textContent).toContain("Finish or close what is open in Articles first.");
  expect([document.querySelector<HTMLInputElement>('[role="dialog"] input')?.value, document.querySelector(".pane h1")]).toEqual(["sea.example", null]);
});

it("a person who may only look reads and copies, and changes nothing", async () => {
  put(RIVER); team.put("reading", "asha", readKey(RIVER.id, "asha"), { name: "Asha" });
  await begin({ scope: team.scope({ role: "viewer" }) });
  await toList();
  await press("More for How rivers move");
  expect(all('[role^="menuitem"]').map((m) => m.textContent)).toEqual(["Open page", "Copy link"]);
  await key("Escape");
  await press(row(`shared:${RIVER.id}`)); await settle(5);
  expect(must(document.querySelector(".team-read")).textContent).toBe("Read by Asha");
  await key("Escape"); await key("Escape"); await press(button("New"));
  await press(row("post:tidepoolnotes:limpet")); await press("More for this article");
  expect(item("Share with")).toBeUndefined();
});

it("in a personal workspace there is no team, no room and no word of one", async () => {
  await begin({ scope: { ...team.scope(), kind: "personal" } as CollabScope });
  await press(row("post:tidepoolnotes:limpet")); await press("More for this article");
  expect([team.state.opened, item("Share with"), shown.filter(Boolean)]).toEqual([[], undefined, []]);
});

it("a person who follows nothing yet finds what the team shares instead of the welcome", async () => {
  put(RIVER);
  await begin({ change: (s) => { s.sites = []; s.posts = []; s.saved = []; } });
  expect(root.textContent).not.toContain("A quiet place to read");
  await press("Shared with Flat 4");
  expect(text(".marks .row-title")).toEqual(["How rivers move"]);
  // The last one is taken off while they look: the page stays, and says so.
  await act(async () => { team.drop("reading", articleKey(RIVER.id)); });
  expect(must(document.querySelector(".marks .end-title")).textContent).toBe("Nothing to read together yet");
});

it("says what went wrong and keeps the person's line", async () => {
  await begin();
  await press(row("post:tidepoolnotes:limpet")); await press("More for this article"); await press(must(item("Share with Flat 4…")));
  await say("Worth it");
  team.state.refuse = Object.assign(new Error("entry"), { collabCode: "collab_offline" });
  await press(inDialog("Share"));
  expect(must(document.querySelector('[role="dialog"]')).textContent).toContain("Mini cannot reach your team just now.");
  expect(must(document.querySelector("textarea")).value).toBe("Worth it");
  // A teammate was first in the meantime: theirs stays.
  team.state.refuse = undefined;
  await act(async () => { put(by("https://tidepoolnotes.example/limpet", "Limpets", "Mine first")); });
  await press(inDialog("Share"));
  expect(must(document.querySelector('[role="dialog"]')).textContent).toContain("It is on the list already.");
  expect(team.all("reading")).toMatchObject([{ by: "asha", value: { why: "Mine first" } }]);
  expect(host.now.opened).toEqual([]);
});

it("leads from the end of a shared article to its discussion, and only where Mini has one", async () => {
  put(RIVER);
  await begin();
  await toList();
  await press(row(`shared:${RIVER.id}`));
  await settle(5);
  const discuss = () => [...must(document.querySelector(".team-read")).querySelectorAll("button")].find((b) => b.textContent?.startsWith("Discuss"));
  expect(discuss()).toBeUndefined();
  await act(async () => { must(heard)({ ...QUIET, available: true }); });
  expect([must(discuss()).textContent, must(discuss()).getAttribute("aria-label")]).toEqual(["Discuss", null]);
  await act(async () => { must(heard)({ ...QUIET, available: true, comments: 2, unread: 1 }); });
  expect([must(discuss()).textContent, must(discuss()).getAttribute("aria-label")]).toEqual(["Discuss2", "Discuss, 2 messages"]);
  await press(must(discuss()));
  expect(talks).toBe(1);
  await key("Escape");
});
