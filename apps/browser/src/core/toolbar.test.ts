// What the Browser hands the shell's top band (core/toolbar.ts) and what Return in the address field does (core/omnibox.ts).
import { altName } from "./keyNames";
import { describe, expect, it } from "vitest";
import { parseToolbarState } from "@mini/types/toolbar";
import { addressSuggestions, enterPick, resolveCommit } from "./omnibox";
import type { Suggestion } from "./suggest";
import { TOOLBAR_LIMITS } from "@mini/types/toolbar";
import { DETAILS_ITEM, KEPT_ABOUT_ITEM, LOGIN_OFFER_ITEM, LOGIN_SAVE_ITEM, LOOK_AGAIN_CHANGES_ITEM, LOOK_AGAIN_ITEM, MENU_GROUPS, PAGE_LINKS_ITEM, popupAt, suggestionRows, toolbarItems, toolbarMenu, toolbarState, TYPED_ITEM, VIDEO_NOTES_ITEM, type ToolbarInput } from "./toolbar";
import { LOOK_AGAIN_LABEL } from "./lookAgain";

// The keys a tooltip names, as this platform calls them.

function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}

const base: ToolbarInput = {
  url: "https://github.com/mini/pull/18", title: "PR 18", isPrivate: false, agentHeld: false, agentDriving: false, web: true, agentStorage: true, loading: false, engineName: "Built-in", tabCount: 4,
  bookmarked: false, reader: "off", zoom: 1, downloadsBusy: 0, downloadsUnseen: 0, closedCount: 2, inspectable: true, standalone: false, canShare: true, walkthroughOn: false, canSnooze: true,
  snoozed: [], hasPrivateTabs: false, hosted: false, hostedTabs: false,
};

describe("toolbarState", () => {
  it("survives the shell's validation unchanged: what we send is what it draws", () => {
    const s = toolbarState(base);
    expect(parseToolbarState(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
  it("shows the domain, not the address, and says how safe it is", () => {
    const s = toolbarState(base);
    expect(s.text).toBe("github.com");
    expect(s.security).toBe("secure");
    expect(s.web).toBe(true);
    expect(toolbarState({ ...base, url: "http://example.com" }).security).toBe("insecure");
    expect(toolbarState({ ...base, url: "http://example.com", noConnection: true }).security).toBe("none");
  });
  it("hands over the page title for the muted part of the field, capped, and never on a blank tab or when it only repeats the field", () => {
    expect(toolbarState(base).title).toBe("PR 18");
    expect(toolbarState({ ...base, title: "x".repeat(500) }).title).toHaveLength(TOOLBAR_LIMITS.text);
    expect(toolbarState({ ...base, title: "  " }).title).toBeUndefined();
    expect(toolbarState({ ...base, title: "github.com" }).title).toBeUndefined();
    expect(toolbarState({ ...base, url: "mini://newtab", web: false }).title).toBeUndefined();
    // The tab still carries the title of the page that was there before.
    expect(toolbarState({ ...base, url: "mini://answers", web: false })).toMatchObject({ text: "Answers" });
    expect(toolbarState({ ...base, url: "mini://answers", web: false }).title).toBeUndefined();
    expect(toolbarState({ ...base, url: "mini://compare/1", web: false, title: "Compare 3 pages" }).title).toBe("Compare 3 pages");
    expect(toolbarState(base).color).toBeUndefined();
  });
  it("hands over a bounded page colour only for a loaded web page", () => {
    const input = { ...base, color: "rgb(1, 2, 3)", loading: false };
    expect(parseToolbarState(toolbarState(input))?.color).toBe(input.color);
    expect(toolbarState({ ...input, url: "mini://newtab", web: false }).color).toBeUndefined();
    expect(toolbarState({ ...input, loading: true }).color).toBeUndefined();
    expect(toolbarState({ ...input, color: "x".repeat(TOOLBAR_LIMITS.color + 1) }).color).toBeUndefined();
  });
  it("a blank tab has no pill text; a built-in page names itself", () => {
    expect(toolbarState({ ...base, url: "mini://newtab", web: false }).text).toBe("");
    expect(toolbarState({ ...base, url: "mini://history", web: false }).security).toBe("internal");
  });
  it.each(["auto", "always", "never"] as const)("shares the %s tab preference with the shell", (tabStrip) => {
    expect(parseToolbarState(toolbarState({ ...base, tabStrip }))?.tabStrip).toBe(tabStrip);
    expect(parseToolbarState({ ...toolbarState(base), tabStrip: "both" })?.tabStrip).toBeUndefined();
  });
  it("reports whether the app is hiding its own bar, so the shell can tell it was heard", () => {
    expect(toolbarState(base).hosted).toBeUndefined();
    expect(toolbarState({ ...base, hosted: true, hostedTabs: true })).toMatchObject({ hosted: true, hostedTabs: true });
    expect(parseToolbarState(JSON.parse(JSON.stringify(toolbarState({ ...base, hosted: true }))))).toMatchObject({ hosted: true });
  });
  it("says Reload is Look again where the bar's own control would, with its label and dot, and the shell keeps it", () => {
    const s = toolbarState({ ...base, lookAgain: true });
    expect(s.reload).toMatchObject({ id: LOOK_AGAIN_ITEM, label: LOOK_AGAIN_LABEL, dot: true });
    expect(s.reload?.title).toContain(`${altName()}-click to only reload`);
    expect(parseToolbarState(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
  it("plain Reload otherwise: nothing kept, the switch off, a built-in page, or while loading", () => {
    expect(toolbarState(base).reload).toBeUndefined();
    expect(toolbarState({ ...base, lookAgain: false }).reload).toBeUndefined();
    expect(toolbarState({ ...base, lookAgain: true, web: false }).reload).toBeUndefined();
    expect(toolbarState({ ...base, lookAgain: true, loading: true }).reload).toBeUndefined();
  });
  it("carries Look again's change chip (sentence, count, open) for the band, and the shell keeps it", () => {
    const changes = { label: "Changed since Tue: 2 paragraphs added, 1 removed", count: 3, open: false };
    const s = toolbarState({ ...base, changes });
    expect(s.changes).toEqual({ id: LOOK_AGAIN_CHANGES_ITEM, label: changes.label, count: 3 });
    expect(parseToolbarState(JSON.parse(JSON.stringify(s)))).toEqual(s);
    expect(toolbarState({ ...base, changes: { ...changes, open: true } }).changes?.open).toBe(true);
    expect(LOOK_AGAIN_CHANGES_ITEM).not.toBe(LOOK_AGAIN_ITEM);
  });
  it("no change chip with nothing to show, on a built-in page, or while loading", () => {
    const changes = { label: "Changed since Tue: 1 paragraph added", count: 1, open: false };
    expect(toolbarState(base).changes).toBeUndefined();
    expect(toolbarState({ ...base, changes: { ...changes, count: 0 } }).changes).toBeUndefined();
    expect(toolbarState({ ...base, changes, web: false }).changes).toBeUndefined();
    expect(toolbarState({ ...base, changes, loading: true }).changes).toBeUndefined();
  });
  it("carries back/forward/loading, the engine badge, the agent and private flags, and the tab count", () => {
    const s = toolbarState({ ...base, canBack: false, loading: true, engineBadge: "Chromium", agentDriving: true, isPrivate: true });
    expect([s.canBack, s.canForward, s.loading, s.engine, s.agent, s.private, s.tabs]).toEqual([false, true, true, "Chromium", true, true, 4]);
  });
});

it("lists Answers under Collections once Mini was given a job from the address field, and not before", () => {
  const ids = toolbarMenu({ ...base, answers: true }).map((m) => m.id);
  expect(ids[ids.indexOf("menu:collections") + 1]).toBe("menu:answers");
  expect(toolbarMenu(base).some((m) => m.id === "menu:answers")).toBe(false);
});

it("offers a page's tables only where the page can be read", () => {
  expect(toolbarMenu({ ...base, tables: true }).find((m) => m.id === "menu:tables")).toEqual({ id: "menu:tables", label: "Get a table from this page…", icon: "grid" });
  expect(toolbarMenu(base).some((m) => m.id === "menu:tables")).toBe(false);
  expect(toolbarMenu({ ...base, tables: true, web: false }).some((m) => m.id === "menu:tables")).toBe(false);
});

it("offers what a page holds in one row, only where something here can take it", () => {
  expect(toolbarMenu({ ...base, offers: true }).filter((m) => /^menu:(?:offers|dates|booking)$/.test(m.id))).toEqual([{ id: "menu:offers", label: "Add from this page…", icon: "box" }]);
  expect(toolbarMenu(base).some((m) => m.id === "menu:offers")).toBe(false);
  expect(toolbarMenu({ ...base, offers: true, web: false }).some((m) => m.id === "menu:offers")).toBe(false);
});

describe("toolbarMenu, Lasso a region (BRW-22)", () => {
  it("offers Lasso a region only for a page the person may picture", () => {
    expect(toolbarMenu({ ...base, lassoRegion: true }).some((m) => m.id === "menu:lassoRegion")).toBe(true);
    expect(toolbarMenu(base).some((m) => m.id === "menu:lassoRegion")).toBe(false);
    expect(toolbarMenu({ ...base, markPage: true }).find((m) => m.id === "menu:markPage")).toMatchObject({ label: "Take a picture of this page…" });
    expect(toolbarMenu(base).some((m) => m.id === "menu:markPage")).toBe(false);
    expect(toolbarMenu({ ...base, makeGuide: true }).find((m) => m.id === "menu:makeGuide")).toMatchObject({ label: "Make a how-to guide…" });
    expect(toolbarMenu(base).some((m) => m.id === "menu:makeGuide")).toBe(false);
    expect(toolbarMenu({ ...base, collect: true }).find((m) => m.id === "menu:collect")).toMatchObject({ label: "Save what’s on this page…" });
    expect(toolbarMenu(base).some((m) => m.id === "menu:collect")).toBe(false);
    expect(toolbarMenu({ ...base, lassoRegion: true, web: false }).some((m) => m.id === "menu:lassoRegion")).toBe(false);
  });
});

describe("toolbarItems", () => {
  const byId = (i: ToolbarInput) => Object.fromEntries(toolbarItems(i).map((x) => [x.id, x]));
  it("marks what waits for the person now, so the bar's one place at rest goes to it and not to a tool that is always there", () => {
    const live = (o: object) => toolbarItems({ ...base, partCode: true, ...o }).filter((x) => x.live === true).map((x) => x.id);
    expect(live({})).toEqual([]);
    expect(live({ loginOffer: { host: "a.example" } })).toEqual([LOGIN_OFFER_ITEM]);
    expect(live({ detailsOffer: { host: "a.example" } })).toEqual([DETAILS_ITEM]);
    expect(live({ typedOffer: { host: "a.example" } })).toEqual([TYPED_ITEM]);
    expect(live({ loginSave: { host: "a.example", update: false } })).toEqual([LOGIN_SAVE_ITEM]);
    expect(live({ videoNotes: { chip: "Video notes" } })).toEqual([VIDEO_NOTES_ITEM]);
  });
  it("BRW-31: offers a saved login in the band only while a sign-in field has focus, and survives the shell's check", () => {
    expect(byId(base)[LOGIN_OFFER_ITEM]).toBeUndefined();
    const withOffer = { ...base, loginOffer: { host: "northwind.example" } };
    expect(byId(withOffer)[LOGIN_OFFER_ITEM]).toMatchObject({ icon: "key", default: "band", text: "Use saved login" });
    expect(byId(withOffer)[LOGIN_OFFER_ITEM]?.title).toContain("northwind.example");
    const s = toolbarState(withOffer);
    expect(parseToolbarState(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
  it("counts what links to this page in the band only when something does, with the whole sentence as its name", () => {
    expect(byId(base)[PAGE_LINKS_ITEM]).toBeUndefined();
    const linked = { ...base, pageLinks: { label: "2 in Notes", sentence: "2 things in Notes link to this page" } };
    expect(byId(linked)[PAGE_LINKS_ITEM]).toEqual({ id: "pageLinks", name: "Links to this page", title: "2 things in Notes link to this page", icon: "link", default: "band", text: "2 in Notes" });
    const s = toolbarState(linked);
    expect(parseToolbarState(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
  it("offers to save a login in the band only after a sign-in form was sent, in words the band can hold", () => {
    expect(byId(base)[LOGIN_SAVE_ITEM]).toBeUndefined();
    const save = { ...base, loginSave: { host: "northwind.example", update: false } };
    expect(byId(save)[LOGIN_SAVE_ITEM]).toMatchObject({ icon: "key", default: "band", text: "Save login", title: "Save this login for northwind.example" });
    const update = { ...base, loginSave: { host: "northwind.example", update: true } };
    expect(byId(update)[LOGIN_SAVE_ITEM]).toMatchObject({ text: "Update login", name: "Update saved login", title: "Update the saved login for northwind.example" });
    for (const input of [save, update]) {
      const s = toolbarState(input);
      expect(parseToolbarState(JSON.parse(JSON.stringify(s)))).toEqual(s);
    }
  });
  it("keeps only the bookmark in the band at rest (downloads wait in More until one runs) with tab commands in More", () => {
    const it = byId(base);
    expect(toolbarItems(base).filter(x => x.default === "band" && x.live !== false).map(x => x.id))
      .toEqual(["bookmark"]);
    expect(toolbarItems({ ...base, downloadsBusy: 1 }).filter(x => x.default === "band" && x.live !== false).map(x => x.id)).toEqual(["bookmark", "downloads"]);
    expect(it.downloads?.default).toBe("menu");
    expect([it["menu:newTab"]?.default, it.closeTab?.default, it.reader?.default]).toEqual(["menu", "menu", "menu"]);
    expect(byId({ ...base, reader: "ready" }).reader?.default).toBe("band");
    for (const kind of ["personal", "project", "private", "agent"]) {
      expect(byId({ ...base, identity: { kind, label: kind, detail: kind } }).identity?.default).toBe(kind === "personal" || kind === "private" ? "menu" : "band"); // private is already named in the address field
    }
    expect(it["menu:newTab"]?.shortcut).toBe("Mod+T");
    expect(it.closeTab?.shortcut).toBe("Mod+W");
    expect(byId({ ...base, tabId: null }).closeTab?.disabled).toBe(true);
    expect(it.engine?.default).toBe("menu");
    expect(it.reader?.shortcut).toBe("Mod+Shift+R");
  });
  it("chips only have something to say when they do: zoom off 100 %, reader once it is ready", () => {
    expect(byId(base).zoom?.live).toBe(false);
    expect(byId({ ...base, zoom: 1.25 }).zoom).toMatchObject({ live: true, text: "Zoom 125%" });
    expect(byId(base).readerSettings?.live).toBe(false);
    expect(byId({ ...base, reader: "ready" }).readerSettings?.live).toBe(true);
    expect(byId({ ...base, reader: "loading" }).reader?.active).toBe(true);
  });
  it("a bookmark toggles its words and state; page-less tabs disable page items", () => {
    expect(byId({ ...base, bookmarked: true }).bookmark).toMatchObject({ title: "Edit bookmark", active: true });
    expect(byId({ ...base, web: false }).bookmark?.disabled).toBe(true);
  });
  it("downloads: a dot while one runs, a different dot for unseen ones, none otherwise", () => {
    expect(byId({ ...base, downloadsBusy: 3 }).downloads?.title).toBe("Downloads, 3 in progress");
    expect(byId({ ...base, downloadsBusy: 1 }).downloads?.dot).toBe("busy");
    expect(byId({ ...base, downloadsUnseen: 2 }).downloads).toMatchObject({ dot: "new", title: "Downloads, something new" }); // the dot, in words
    expect(byId(base).downloads?.title).toBe("Downloads");
    expect("dot" in must(byId(base).downloads)).toBe(false);
  });
});

/** The words of the group a row waits in, or undefined for a row that stands by itself. */
function groupOf(i: ToolbarInput, id: string): string | undefined {
  let group: string | undefined;
  for (const m of toolbarMenu(i)) {
    if (m.kind) group = m.fold ? m.label : undefined;
    if (m.id === id) return group;
  }
  throw new Error(`${id} is not in the menu`);
}

describe("toolbarMenu", () => {
  const ids = (i: ToolbarInput) => toolbarMenu(i).map((m) => m.id);
  it("starts with the everyday rows, then a few single ones, then groups a person can choose between", () => {
    const m = toolbarMenu(base);
    expect(m.slice(0, 6).map((x) => x.id)).toEqual(["menu:newPrivate", "menu:history", "menu:bookmarks", "s2", "zoom", "menu:find"]);
    const groups = m.filter((x) => x.fold);
    expect(groups.length).toBeLessThanOrEqual(10);
    expect(groups.every((g) => g.kind === "title" && !!g.label && !!g.icon)).toBe(true);
    // With the page items at rest (New tab, Read page later, Send to…, Downloads) this is the budget; the rest are called rare.
    expect(toolbarItems(base).filter((x) => x.default === "menu" && !x.rare).map((x) => x.id)).toEqual(["menu:newTab", "readLater", "menu:share", "downloads"]);
    // Rows that stand by themselves behind More…: few enough to take in before the groups.
    const single = m.slice(6).filter((x) => !x.kind && !groupOf(base, x.id));
    expect(single.length).toBeLessThanOrEqual(8);
  });
  it("never makes a group of one row: it stands by itself, and gets its group once there is a second", () => {
    expect(groupOf(base, "page:notePage")).toBeUndefined();
    expect(groupOf({ ...base, tables: true }, "page:notePage")).toBe(MENU_GROUPS.save.label);
    expect(groupOf(base, "menu:findInTabs")).toBeUndefined();
    expect(groupOf({ ...base, canCloseUnpinned: true }, "menu:findInTabs")).toBe(MENU_GROUPS.tabs.label);
    const all = toolbarMenu({ ...base, web: false, canShare: false, agentStorage: false, inspectable: false });
    all.forEach((x, k) => { if (x.fold) expect([all[k + 1]?.kind, all[k + 2]?.kind]).toEqual([undefined, undefined]); });
  });
  it("has the rows only the Browser's own menu had: packs of pages, and this site's layout", () => {
    expect(groupOf(base, "menu:pack")).toBe(MENU_GROUPS.share.label);
    expect(groupOf(base, "menu:packChecks")).toBe(MENU_GROUPS.share.label);
    expect(ids({ ...base, standalone: true })).not.toContain("menu:pack");
    expect(ids(base)).not.toContain("menu:layout");
    expect(toolbarMenu({ ...base, layout: "Change this site's layout… (2 edits)" }).find((x) => x.id === "menu:layout")?.label).toBe("Change this site's layout… (2 edits)");
  });
  it("carries what the in-pane More menu had", () => {
    const m = ids(base);
    expect(m).not.toContain("menu:newTab");
    for (const id of ["menu:newPrivate", "menu:reopen", "menu:history", "menu:bookmarks", "zoom", "menu:copyLink", "menu:walkthrough", "menu:openSystem", "menu:find", "page:askPage", "menu:inspect", "menu:inspectPick", "snooze:tonight"]) expect(m).toContain(id);
  });
  it("leaves out what does not apply", () => {
    // Send to… is a page item, so it is at rest in More and can stand in the bar: only for a page that may be sent.
    const send = (i: ToolbarInput) => toolbarItems(i).find((x) => x.id === "menu:share");
    expect(send({ ...base, canShare: true })).toMatchObject({ title: "Send to…", default: "menu", shortcut: "Mod+Alt+Shift+S" });
    expect(send({ ...base, canShare: false })).toBeUndefined();
    expect(send({ ...base, canShare: true, standalone: true })).toBeUndefined();
    expect(ids({ ...base, standalone: true })).not.toContain("menu:walkthrough");
    expect(ids({ ...base, inspectable: false })).not.toContain("menu:inspect");
    // Print: in the words its engine calls for, and only where the engine can print the page.
    expect(ids(base)).not.toContain("menu:print");
    expect(toolbarMenu({ ...base, print: "Print…" }).find((e) => e.id === "menu:print")).toMatchObject({ label: "Print…", shortcut: "Mod+P" });
    expect(ids({ ...base, print: "Print…", web: false })).not.toContain("menu:print");
    expect(ids({ ...base, canSnooze: false })).not.toContain("snooze:tonight");
    expect(ids(base)).toContain("snooze:pick");
    expect(ids(base)).not.toContain("snooze:stop");
    expect(toolbarMenu({ ...base, repeats: "every weekday at 9:00 AM" }).find((e) => e.id === "snooze:stop")).toMatchObject({ label: "Stop repeating", sub: "every weekday at 9:00 AM" });
    expect(ids({ ...base, web: false })).not.toContain("zoom");
    for (const id of ["menu:copyLink", "menu:openSystem"]) expect(ids({ ...base, web: false })).not.toContain(id);
    expect(ids({ ...base, web: false }).some((x) => x.startsWith("page:"))).toBe(false);
  });
  it("carries Kept About This Page beside the page's actions, as the Browser's own menu does, on a web page only", () => {
    const m = toolbarMenu(base);
    const at = m.findIndex((x) => x.id === KEPT_ABOUT_ITEM);
    expect(m[at]?.label).toBe("Where you used this page");
    expect(groupOf(base, KEPT_ABOUT_ITEM)).toBe(MENU_GROUPS.page.label);
    expect(ids({ ...base, web: false })).not.toContain(KEPT_ABOUT_ITEM);
  });
  it("offers Make an app from this right after the recipe row, only while Mini offers it", () => {
    expect(ids(base)).not.toContain("page:makeApp");
    const m = toolbarMenu({ ...base, makeApp: true });
    expect(m[m.findIndex((x) => x.id === "page:recipe") + 1]).toEqual({ id: "page:makeApp", label: "Make an app from this…", icon: "puzzle" });
    expect(ids({ ...base, makeApp: true, web: false })).not.toContain("page:makeApp");
  });
  it("offers pointing a part out to the Agent only with the Labs switch on, on a web page, in the main window", () => {
    expect(ids(base)).not.toContain("menu:designPick");
    expect(ids({ ...base, designPick: false })).not.toContain("menu:designPick");
    const on = toolbarMenu({ ...base, designPick: true });
    expect(on.find((m) => m.id === "menu:designPick")).toEqual({ id: "menu:designPick", label: "Point out part of the page to the agent…", icon: "hand" });
    expect(on.findIndex((m) => m.id === "menu:designPick")).toBe(on.findIndex((m) => m.id === "page:askPage") + 1);
    expect(ids({ ...base, designPick: true, web: false })).not.toContain("menu:designPick");
    expect(ids({ ...base, designPick: true, standalone: true })).not.toContain("menu:designPick");
  });
  it("offers the code of a part only on a page of the person's own computer, in the main window", () => {
    expect(ids(base)).not.toContain("menu:partCode");
    expect(ids({ ...base, partCode: true })).toContain("menu:partCode");
    expect(toolbarItems({ ...base, partCode: true }).find((x) => x.id === "partCode")).toMatchObject({ icon: "code", default: "band", title: "Open the code for a part of this page" });
    expect(toolbarItems(base).some((x) => x.id === "partCode")).toBe(false);
    for (const off of [{ web: false }, { standalone: true }]) { expect(ids({ ...base, partCode: true, ...off })).not.toContain("menu:partCode"); expect(toolbarItems({ ...base, partCode: true, ...off }).some((x) => x.id === "partCode")).toBe(false); }
  });
  it("offers page checks only with their Labs switch on, and recording only on a page of the person's own", () => {
    expect(ids(base).filter((id) => /pageCheck|recordCheck/.test(id))).toEqual([]);
    expect(ids({ ...base, pageChecks: "record" })).toEqual(expect.arrayContaining(["menu:pageChecks", "menu:recordCheck"]));
    expect(ids({ ...base, web: false, pageChecks: "list" }).filter((id) => /pageCheck|recordCheck/.test(id))).toEqual(["menu:pageChecks"]);
    expect(ids({ ...base, standalone: true, pageChecks: "record" }).filter((id) => /pageCheck|recordCheck/.test(id))).toEqual([]);
  });

  it("offers the page's calls only with their Labs switch on, on a web page, in the main window", () => {
    expect(ids(base)).not.toContain("menu:pageCalls");
    expect(ids({ ...base, pageCalls: true })).toContain("menu:pageCalls");
    expect(ids({ ...base, pageCalls: true, web: false })).not.toContain("menu:pageCalls");
    expect(ids({ ...base, pageCalls: true, standalone: true })).not.toContain("menu:pageCalls");
  });

  it("offers a practice copy only with its Labs switch on, on a web page, in the main window", () => {
    expect(ids(base)).not.toContain("menu:practice");
    expect(toolbarMenu({ ...base, practice: true }).find((m) => m.id === "menu:practice")).toEqual({ id: "menu:practice", label: "Practice copy of this page…", icon: "copy" });
    expect(ids({ ...base, practice: true, web: false })).not.toContain("menu:practice");
    expect(ids({ ...base, practice: true, standalone: true })).not.toContain("menu:practice");
  });
  it("offers Page updates in the menu only while a page is watched", () => {
    const has = (i: Partial<ToolbarInput>) => JSON.stringify(toolbarState({ ...base, ...i })).includes('"menu:updates"');
    expect([has({}), has({ watchesPages: true })]).toEqual([false, true]);
  });
  it("offers Refresh when files are saved only on a page this computer serves, first, with a check while it is on", () => {
    expect(ids(base)).not.toContain("menu:refreshOnSave");
    expect(ids({ ...base, refreshOnSave: false, web: false })).not.toContain("menu:refreshOnSave");
    expect(toolbarMenu({ ...base, refreshOnSave: false })[0]).toEqual({ id: "menu:refreshOnSave", label: "Refresh when files are saved", icon: "refresh", sub: "Files you save in the Editor" });
    expect(toolbarMenu({ ...base, refreshOnSave: true })[0]?.check).toBe(true);
    expect(parseToolbarState(toolbarState({ ...base, refreshOnSave: true }))?.menu[0]).toMatchObject({ id: "menu:refreshOnSave", check: true });
    const later = (i: Partial<ToolbarInput>) => toolbarState({ ...base, ...i }).items.some((x) => x.id === "readLater");
    expect([later({}), later({ refreshOnSave: false }), later({ refreshOnSave: false, waitsToBeRead: true })]).toEqual([true, false, true]);
  });
  it("offers Dark page only where it changes something, with a tick while the page is shown dark", () => {
    const row = (i: Partial<ToolbarInput>) => toolbarMenu({ ...base, ...i }).find((e) => e.id === "menu:darkPage");
    expect(row({})).toBeUndefined();
    expect(row({ darkPage: true, web: false })).toBeUndefined();
    expect(row({ darkPage: true })).toEqual({ id: "menu:darkPage", label: "Dark page", icon: "moon", check: true });
    expect(row({ darkPage: false })).not.toHaveProperty("check");
  });

  it("offers Translate page only with its Labs switch on, on a web page, with the other ways to read a page", () => {
    expect(ids(base)).not.toContain("menu:translate");
    expect(ids({ ...base, translate: true, web: false })).not.toContain("menu:translate");
    expect(groupOf({ ...base, translate: true }, "menu:translate")).toBe(MENU_GROUPS.read.label);
  });
  it("lists the sets of pages that open by themselves with their next time, and the way to add one", () => {
    const m = toolbarMenu({ ...base, sets: [{ id: "g1", name: "Morning", next: "Tomorrow 9:00 AM" }] });
    const at = m.findIndex((e) => e.id === "pageSet:g1");
    expect(m.slice(at - 1, at + 2)).toMatchObject([{ kind: "title", label: "Comes back by itself (1)" }, { label: "Morning", sub: "Tomorrow 9:00 AM" }, { id: "pageSet:new", label: "Open pages at a set time…" }]);
    expect(toolbarMenu({ ...base, canSnooze: false }).some((e) => e.id === "pageSet:new")).toBe(false);
  });
  it("puts what comes back by itself under one name that counts it, so a waiting page's title never stands among the commands", () => {
    const m = toolbarMenu({ ...base, snoozed: [{ id: "t9", title: "Three quiet walks", until: "Today 11:05 AM" }] });
    const at = m.findIndex((e) => e.id === "unsnooze:t9");
    expect(m.slice(at - 1, at + 2).map((e) => e.label)).toEqual(["Comes back by itself (1)", "Three quiet walks", "Open pages at a set time…"]);
    expect(m.filter((e) => e.id === "pageSet:new")).toHaveLength(1);
    expect(groupOf(base, "pageSet:new")).toBe(MENU_GROUPS.snooze.label);
  });
  it("keeps the lists of what was saved and watched together, on every page", () => {
    const lists = (i: ToolbarInput) => { const m = toolbarMenu(i), at = m.findIndex((e) => e.id === "g:kept"); return m.slice(at + 1, m.findIndex((e, k) => k > at && e.kind)).map((e) => e.label); };
    expect(lists(base)).toEqual(["Read later", "Collections"]);
    expect(lists({ ...base, web: false, answers: true, watchesPages: true, watchedPages: true })).toEqual(["Read later", "Collections", "Answers", "Page updates", "Watched pages"]);
  });
  it("Reopen is disabled with nothing closed; snoozed tabs list with their wake time; private tabs offer a close-all", () => {
    expect(toolbarMenu({ ...base, closedCount: 0 }).find((m) => m.id === "menu:reopen")?.disabled).toBe(true);
    const m = toolbarMenu({ ...base, snoozed: [{ id: "t9", title: "Later page", until: "tomorrow 9:00" }], hasPrivateTabs: true });
    expect(m.find((x) => x.id === "unsnooze:t9")).toMatchObject({ label: "Later page", sub: "tomorrow 9:00" });
    expect(m.find((x) => x.id === "menu:closePrivate")?.danger).toBe(true);
  });
  it("offers Agent storage with what the agent does, in plain words, on a web page that is not a private tab", () => {
    const m = toolbarMenu(base);
    const at = m.findIndex((x) => x.id === "menu:agentStorage");
    expect(m[at]).toEqual({ id: "menu:agentStorage", label: "Agent storage", icon: "db" });
    expect(groupOf(base, "menu:agentStorage")).toBe(MENU_GROUPS.agent.label);
    // Without Inspect (an engine that has no inspector) it is still there.
    const noInspect = toolbarMenu({ ...base, inspectable: false });
    expect(noInspect.some((x) => x.id === "menu:agentStorage")).toBe(true);
    expect(noInspect.some((x) => x.id === "menu:inspect")).toBe(false);
    // Whether there is a site to show is decided once, by the Browser (agentSiteOf), and passed in as agentStorage.
    expect(ids({ ...base, agentStorage: false })).not.toContain("menu:agentStorage");
    expect(ids({ ...base, agentStorage: undefined })).not.toContain("menu:agentStorage");
  });
  it("stays inside what the shell accepts, with every optional entry on", () => {
    const full = toolbarMenu({ ...base, designPick: true, practice: true, pageChecks: "record", pageCalls: true, lassoRegion: true, markPage: true, makeGuide: true, collect: true, liveCard: true, watchPart: true, tables: true, offers: true, teamPage: true, pick: "Pick this page", comparePages: true, detailsRow: "Fill in your details…", print: "Print…", translate: true, darkPage: true, followSite: true, siteSearch: "Add this site’s search…", canCloseDuplicates: true, canCloseUnpinned: true, hasPrivateTabs: true, snoozed: Array.from({ length: 8 }, (_, n) => ({ id: `t${n}`, title: "x", until: "y" })) });
    expect(full.length).toBeLessThanOrEqual(TOOLBAR_LIMITS.menu);
    // The shell cuts from the end: the row that closes the private tabs is still there, and in no group.
    expect(full.slice(-2).map((x) => x.id)).toEqual(["s6", "menu:closePrivate"]);
    for (const id of ["menu:closeUnpinned", "menu:closeDuplicates"]) expect(full.some((x) => x.id === id)).toBe(true);
    expect(full.some((x) => x.id === "menu:agentStorage")).toBe(true);
  });
  it("entries have unique ids", () => {
    const m = ids({ ...base, snoozed: [{ id: "t9", title: "x", until: "y" }], hasPrivateTabs: true });
    expect(new Set(m).size).toBe(m.length);
  });
});

it("offers a page's files only where the page can be saved from", () => {
  expect(toolbarMenu({ ...base, files: true }).find((m) => m.id === "menu:files")).toEqual({ id: "menu:files", label: "Save files from this page…", icon: "download" });
  expect(toolbarMenu(base).some((m) => m.id === "menu:files")).toBe(false);
  expect(toolbarMenu({ ...base, files: true, web: false }).some((m) => m.id === "menu:files")).toBe(false);
});

describe("suggestionRows", () => {
  it("keeps what the field shows and adds what Tab completes to", () => {
    const rows: Suggestion[] = [{ kind: "history", title: "GitHub", url: "https://github.com/", label: "History", sub: "github.com", score: 50, top: true }];
    const out = suggestionRows("git", rows);
    expect(out[0]).toMatchObject({ kind: "history", title: "GitHub", url: "https://github.com/", label: "History", top: true });
    const first = must(out[0]);
    expect(typeof first.complete === "string" || first.complete === undefined).toBe(true);
    expect("score" in first).toBe(false);
    expect("note" in first).toBe(false);
  });

  it("gives a row the note it wears, and only that row", () => {
    const rows: Suggestion[] = [
      { kind: "history", title: "Ledger", url: "https://tide.example/ledger", label: "History", score: 50 },
      { kind: "search", title: "ledger", url: "https://search.example/?q=ledger", label: "Search the web", score: 1 },
    ];
    const out = suggestionRows("led", rows, new Map([[0, { text: "2 changes since Tue", title: "Changed since Tue: 2 paragraphs added. Enter opens the page at the change." }]]));
    expect(must(out[0]).note).toEqual({ text: "2 changes since Tue", title: "Changed since Tue: 2 paragraphs added. Enter opens the page at the change." });
    expect("note" in must(out[1])).toBe(false);
    expect(out.some((r) => "enter" in r)).toBe(false);
  });

  it("marks the one row a plain Enter opens", () => {
    const rows: Suggestion[] = [
      { kind: "history", title: "Tide ledger", url: "https://tide.example/ledger", label: "History", score: 50, top: true },
      { kind: "search", title: "ledger", url: "https://search.example/?q=ledger", label: "Search the web", score: 1 },
    ];
    expect(suggestionRows("ledger", rows, undefined, rows[1]).map((r) => r.enter)).toEqual([undefined, true]);
    expect(suggestionRows("tide", rows, undefined, rows[0]).map((r) => r.enter)).toEqual([true, undefined]);
  });

  it("the band's search row carries the saved engine's name", () => {
    const text = "zzz unlikely words";
    const rows = addressSuggestions(text, null, { tabs: [], history: [], bookmarks: [], engine: "google" });
    const out = suggestionRows(text, rows);
    expect(out[out.length - 1]).toMatchObject({ kind: "search", label: "Search Google" });
    expect(must(out[out.length - 1]).url.startsWith("https://www.google.com/search?q=")).toBe(true);
  });
});

describe("popupAt", () => {
  it("hangs a popup from the anchor's bottom-right, kept inside the view", () => {
    expect(popupAt({ left: 700, top: 0, right: 760, bottom: 0 }, 300, 800)).toEqual({ x: 460, y: 6 });
    expect(popupAt({ right: 100, bottom: 10 }, 300, 800)).toEqual({ x: 8, y: 16 });
  });
  it("without an anchor, the view's top-right corner", () => {
    expect(popupAt(undefined, 300, 800)).toEqual({ x: 492, y: 6 });
    expect(popupAt({ right: "x" }, 300, 800).x).toBe(492);
  });
});

describe("Return in the address field", () => {
  const rows: Suggestion[] = [
    { kind: "history", title: "GitHub", url: "https://github.com/", label: "History", score: 60, top: true },
    { kind: "search", title: "Search for github", url: "https://duckduckgo.com/?q=github", label: "Search the web", score: 10 },
    { kind: "tab", title: "Open tab", url: "https://mail.test/", label: "Open tab", score: 70, tabId: "t2" },
  ];
  it("typed words search unless the top hit starts with them", () => {
    expect(enterPick("git", rows, 0, false, "duckduckgo")?.kind).toBe("history");
    expect(enterPick("how to git", rows, 0, false, "duckduckgo")?.kind).toBe("search");
  });
  it("moving the highlight picks that row", () => {
    expect(enterPick("git", rows, 2, true, "duckduckgo")?.kind).toBe("tab");
  });
  it("⌘↵ asks the agent, a tab row switches, a row or typed address opens, ⌥↵ opens beside, nothing does nothing", () => {
    expect(resolveCommit("what is rust", undefined, { meta: true }, "duckduckgo", "t1")).toEqual({ kind: "ask", query: "what is rust" });
    expect(resolveCommit("mail", rows[2], {}, "duckduckgo", "t1")).toEqual({ kind: "switch", tabId: "t2" });
    expect(resolveCommit("mail", rows[2], {}, "duckduckgo", "t2")).toEqual({ kind: "open", url: "https://mail.test/", beside: false });
    expect(resolveCommit("a.test", undefined, { alt: true }, "duckduckgo", "t1")).toMatchObject({ kind: "open", beside: true });
    expect(resolveCommit("   ", undefined, {}, "duckduckgo", "t1")).toBeNull();
  });
});

it.each(["tab-one", null] as const)("preserves the optional address scope %s through the toolbar wire format", (tabId) => {
  expect(parseToolbarState(JSON.parse(JSON.stringify(toolbarState({ ...base, tabId }))))?.tabId).toBe(tabId);
  expect(parseToolbarState(toolbarState(base))?.tabId).toBeUndefined();
});

describe("toolbarMenu, its groups", () => {
  it("says which rows are about the page and which need words selected on it", () => {
    for (const id of ["menu:openSystem", "page:askPage"]) expect(groupOf(base, id)).toBeDefined();
    expect(toolbarMenu(base).filter((e) => groupOf(base, e.id) === MENU_GROUPS.selected.label && !e.kind).map((e) => e.id)).toEqual(["page:askSelection", "page:noteSelection", "page:sendSelection", "menu:copySource", "menu:copyPassage", "page:editor", "page:speak"]);
  });
  it("points selected words out to the team only where there is a team", () => {
    expect(groupOf({ ...base, teamPage: true }, "menu:teamPassage")).toBe(MENU_GROUPS.selected.label);
    for (const none of [base, { ...base, teamPage: true, standalone: true }]) expect(toolbarMenu(none).some((e) => e.id === "menu:teamPassage")).toBe(false);
  });
  it("has no group about a page where there is no web page", () => {
    const labels = toolbarMenu({ ...base, web: false, agentStorage: false }).filter((e) => e.fold).map((e) => e.label);
    for (const key of ["agent", "save", "read", "page", "selected"] as const) expect(labels).not.toContain(MENU_GROUPS[key].label);
  });
});

it("the reader's two buttons do not look alike: one leaves it, one changes how it looks", () => {
  const items = toolbarItems({ ...base, reader: "ready" });
  expect(items.find((x) => x.id === "reader")).toMatchObject({ title: "Leave reader mode", icon: "reader" });
  expect(items.find((x) => x.id === "readerSettings")).toMatchObject({ title: "Reader appearance", icon: "sliders", text: "Appearance", live: true });
});
