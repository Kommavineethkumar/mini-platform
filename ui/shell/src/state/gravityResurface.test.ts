// @vitest-environment happy-dom
// Gravity (lab, design hub sidebar.html#gravity): which sunk tabs are related to the row in front, and why. UI: the offer in
// frame/sidebar/gravity.resurface.ui.test.ts.
import { describe, expect, it } from "vitest";
import { RESURFACE_MAX, pageKey, resurfaceOf, resurfaceSentence } from "./gravityResurface";
import type { SbEntry } from "./sidebarModel";

const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, kind: "tab", title: id, ...extra });

describe("pageKey", () => {
  it("keeps origin and path, as the Agent publishes what a run cited", () => {
    expect(pageKey("https://www.Elastic.co/guide/bulk/?q=1#top")).toBe("https://elastic.co/guide/bulk");
    expect(pageKey("https://elastic.co/")).toBe("https://elastic.co");
    expect(pageKey("file:///tmp/a")).toBeNull();
    expect(pageKey("not a url")).toBeNull();
    expect(pageKey(undefined)).toBeNull();
  });
});

describe("resurfaceOf", () => {
  it("offers nothing without a row in front, a sunk tab, or a relation", () => {
    const old = tab("Old");
    expect(resurfaceOf(undefined, [old], [old])).toBeNull();
    const spec = tab("Spec", { selected: true });
    expect(resurfaceOf(spec, [], [spec])).toBeNull();
    expect(resurfaceOf(spec, [old], [spec, old])).toBeNull();
  });

  it("offers kin of the row in front, saying how each is related", () => {
    const spec = tab("Spec", { selected: true, from: [{ rel: "opened", id: "Old" }] });
    const old = tab("Old");
    const child = tab("Child", { from: [{ rel: "opened", id: "Spec" }] });
    const other = tab("Other");
    const r = resurfaceOf(spec, [old, child, other], [spec, old, child, other]);
    expect(r?.about).toBe("Spec");
    expect(r?.rows.map((x) => [x.entry.id, x.why])).toEqual([["Old", "opened Spec"], ["Child", "opened from Spec"]]);
    expect(r && resurfaceSentence(r)).toBe("2 tabs that moved to Later are related to Spec.");
  });

  it("offers a sunk page an Agent chat in front cited, matched by address", () => {
    const chat: SbEntry = { appId: "agent", id: "c1", kind: "chat", title: "Ring buffers", selected: true };
    const found: SbEntry = { appId: "agent", id: "found:r1:p0", kind: "item", title: "Bulk API", url: "https://elastic.co/guide/bulk", from: [{ rel: "found", id: "c1" }] };
    const elsewhere: SbEntry = { appId: "agent", id: "found:r2:p0", kind: "item", title: "News", url: "https://news.example/a", from: [{ rel: "found", id: "c2" }] };
    const es = tab("ES", { url: "https://www.elastic.co/guide/bulk/?tab=1", title: "Elasticsearch bulk API" });
    const news = tab("News", { url: "https://news.example/a" });
    const r = resurfaceOf(chat, [es, news], [chat, found, elsewhere, es, news]);
    expect(r?.rows.map((x) => [x.entry.id, x.why])).toEqual([["ES", "cited in Ring buffers"]]);
    expect(r && resurfaceSentence(r)).toBe("“Elasticsearch bulk API” moved to Later and is related to Ring buffers.");
  });

  it("never offers a private or redacted tab, nor anything for a private row in front", () => {
    const spec = tab("Spec", { selected: true });
    const priv = tab("Bank", { private: true, from: [{ rel: "opened", id: "Spec" }] });
    const appPriv = tab("Diary", { from: [{ rel: "opened", id: "Spec" }] });
    const red = tab("Hidden", { redacted: true, from: [{ rel: "opened", id: "Spec" }] });
    const all = [spec, priv, appPriv, red];
    expect(resurfaceOf(spec, [priv, appPriv, red], all, (e) => e.id === "Diary")).toBeNull();
    const ok = tab("Ok", { from: [{ rel: "opened", id: "Spec" }] });
    expect(resurfaceOf(tab("Spec", { selected: true, private: true }), [ok], [spec, ok])).toBeNull();
    expect(resurfaceOf(spec, [ok], [spec, ok], (e) => e.id === "Spec")).toBeNull();
  });

  it("offers at most a few, with an id that names the row in front and the tabs offered", () => {
    const spec = tab("Spec", { selected: true });
    const kids = ["A", "B", "C", "D", "E"].map((id, i) => tab(id, { openedAt: i, from: [{ rel: "opened", id: "Spec" }] }));
    const r = resurfaceOf(spec, kids, [spec, ...kids]);
    expect(r?.rows).toHaveLength(RESURFACE_MAX);
    const again = resurfaceOf(spec, [...kids].reverse(), [spec, ...kids]);
    expect(again?.id).toBe(r?.id);
    const fewer = resurfaceOf(spec, kids.slice(0, 1), [spec, ...kids]);
    expect(fewer?.id).not.toBe(r?.id);
  });
});
