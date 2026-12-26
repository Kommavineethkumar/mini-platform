// @vitest-environment happy-dom
// What teammates changed on a shared page since this person last looked, as they see it: Sam's screen, and Kim's book beside it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import type { CollabRole } from "@mini/types";
import { newSnippet, type SnippetKind } from "../src/core/notebook";
import { Session } from "../src/core/session";
import { BACK_MS } from "../src/seenPages";
import { openTeamBook, type TeamBook } from "../src/teamBook";
import { openTeamPins } from "../src/teamPins";
import { openTeamValue } from "../src/teamValue";
import { openTeamViews } from "../src/teamViews";
import { Notebook } from "../src/ui/Notebook";
import { makeProps } from "./surface-fixtures";
import { device, memoryKv, miniItems, portal, teamScope } from "./teamNet";
import { click, mount, must, settle } from "./ui-helpers";

let net: ReturnType<typeof portal>, kv: ReturnType<typeof memoryKv>, kim: TeamBook, current: ReturnType<typeof mount> | undefined;
beforeEach(async () => { net = portal(); kv = memoryKv(); kim = await openTeamBook(device(teamScope("member", "Kim"), net)); });
afterEach(async () => { current?.unmount(); current = undefined; await kim.close(); });

const saved = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 480)); }); await settle(); };
const ui = () => must(current, "screen");
const button = (text: string, from: ParentNode = document) => [...from.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === text);
const line = () => ui().q(".sf-news-line p")?.textContent;
const snip = (i: number) => must(ui().qa(".sf-snip")[i], `snippet ${i + 1}`);
const field = (i: number) => must(snip(i).querySelector("textarea"), "field");
const type = (el: HTMLTextAreaElement, value: string) => act(() => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
const notes = () => ui().qa('.sf-note p[role="status"]').map((p) => p.textContent).join("|");
const diff = (from: ParentNode) => [...from.querySelectorAll(".sf-diff p")].map((p) => p.textContent);
const kimSays = () => kim.pages[0].snippets.map((s) => s.source);
const words = "Alpha\nBeta\nGamma", code = "40 + 2\nshow(1)";

/** Sam looked at "Plan" and left; then Kim did `change`, and Sam is on the page again. */
async function back(change: (id: string, parts: string[]) => void, role: CollabRole = "member") {
  const parts: [SnippetKind, string][] = [["text", words], ["script", code], ["text", "Old idea"]];
  const id = await kim.share({ title: "Plan", snippets: parts.map(([kind, source]) => newSnippet(kind, source)) });
  const ran = vi.fn(async () => "file"), items = miniItems(), dev = device(teamScope(role, "Sam"), net);
  const show = async () => {
    const t = makeProps({ team: {
      where: () => ({ key: dev.scope().key, name: dev.scope().label.workspace }), onWhere: (f) => dev.onScope(f), items,
      open: () => openTeamBook(dev, { kv, did: items.did }), openViews: () => openTeamViews(dev), openPins: () => openTeamPins(dev), openValue: (key) => openTeamValue(dev, key), session: () => new Session({ show: ran, readFile: ran }),
    } });
    current = mount(<Notebook {...t.props} />);
    await settle();
    await click(ui().byText('[role="option"]', "Plan"));
    await settle();
  };
  await show();
  // Both are on the page for a moment, so Sam's device knows what Kim is called.
  kim.at(id);
  await saved();
  expect([line(), ui().q(".sf-news")]).toEqual([undefined, null]);
  ui().unmount();
  await settle();
  const ids = must(kim.page(id)).snippets.map((s) => s.id);
  change(id, ids);
  await saved();
  await show();
  return { id, ids, ran, items, show };
}
const all = (id: string, [a, b, c]: string[]) => { kim.write(id, a, "Alpha\nBETA\nGamma"); kim.write(id, b, `${code}\nshow(2)`); kim.removePart(id, c); kim.insert(id, "text", "Fresh", 9); };

describe("a shared page that teammates changed", () => {
  it("says so in one line, and shows each change by line once asked", async () => {
    const t = await back(all);
    expect(line()).toMatch(/^Kim changed 2 snippets and added 1 since .+\. 1 was removed\.$/);
    expect([ui().q(".sf-news-mark"), ui().q(".sf-diff"), ui().q(".sf-news-gone")]).toEqual([null, null, null]);
    await click(button("Show changes"));
    expect(ui().qa(".sf-news-mark").map((m) => m.textContent)).toEqual([expect.stringMatching(/^Changed by Kim/), expect.stringMatching(/^Changed by Kim/), expect.stringMatching(/^Added by Kim, /)]);
    expect(ui().q(".sf-diff")).toBeNull();
    await click(snip(0).querySelector<HTMLElement>(".sf-news-mark button"));
    expect(diff(snip(0))).toEqual(["Alpha", "−Removed: Beta", "+Added: BETA", "Gamma"]);
    await click(snip(1).querySelector<HTMLElement>(".sf-news-mark button"));
    expect(diff(snip(1))).toEqual(["40 + 2", "show(1)", "+Added: show(2)"]);
    expect(ui().q(".sf-news-gone")?.textContent).toBe("Removed textOld ideaPut this back");
    await click(button("Go to snippet 2"));
    expect(document.activeElement).toBe(snip(1));
    expect(t.ran).not.toHaveBeenCalled();
    expect(ui().q(".sf-result")).toBeNull();
    // It is on this device alone.
    expect(JSON.stringify([...net.entries])).not.toMatch(/seen/);
  });

  it("puts earlier words back as this person's edit, runs nothing, and Undo takes it back", async () => {
    const t = await back(all);
    await click(button("Show changes"));
    await click(snip(1).querySelector<HTMLElement>(".sf-news-mark button"));
    await click(button("Put this back", snip(1)));
    await settle();
    expect(kimSays()[1]).toBe(code);
    expect(kim.nameOf(net.entries.get(`s/${t.id}/${t.ids[1]}`)?.by)).toBe("Sam");
    expect(notes()).toContain("Put the earlier words back.");
    expect(line()).toMatch(/^Kim changed 1 snippet and added 1/);
    expect(document.activeElement).toBe(snip(1));
    await click(button("Undo"));
    await settle();
    expect(kimSays()[1]).toBe(`${code}\nshow(2)`);
    expect([notes(), button("Undo")]).toEqual([expect.stringContaining("Undone."), undefined]);
    expect(line()).toMatch(/^Kim changed 2 snippets/);
    expect(t.ran).not.toHaveBeenCalled();
    expect(t.items.did.mock.calls.map(([w]) => w)).toEqual(["put a snippet back"]);
  });

  it("puts a removed snippet back where it was, and Undo takes it away again", async () => {
    await back(all);
    await click(button("Show changes"));
    await click(button("Put this back", must(ui().q(".sf-news-gone"))));
    await saved();
    expect(kimSays()).toEqual(["Alpha\nBETA\nGamma", `${code}\nshow(2)`, "Old idea", "Fresh"]);
    expect([line(), ui().q(".sf-news-gone")]).toEqual([expect.not.stringContaining("removed"), null]);
    expect(document.activeElement).toBe(snip(2));
    await click(button("Undo"));
    await saved();
    expect(kimSays()).toHaveLength(3);
    expect(line()).toContain("1 was removed.");
  });

  it("keeps a snippet that was put back when a teammate has written in it since", async () => {
    const t = await back(all);
    await click(button("Show changes"));
    await click(button("Put this back", must(ui().q(".sf-news-gone"))));
    await saved();
    kim.write(t.id, must(kim.page(t.id)).snippets[2].id, "Old idea, now better");
    await saved();
    await click(button("Undo"));
    await saved();
    expect(kimSays()[2]).toBe("Old idea, now better");
    expect(notes()).toContain("This snippet was changed since, so it is still here.");
  });

  it("says that a teammate changed it again, and overwrites nothing that was not shown", async () => {
    const t = await back((id, [a]) => kim.write(id, a, "Alpha"));
    await click(button("Show changes"));
    await click(snip(0).querySelector<HTMLElement>(".sf-news-mark button"));
    kim.write(t.id, t.ids[0], "Alpha\nDelta");
    await saved();
    expect(diff(snip(0))).toEqual(["Alpha", "−Removed: Beta", "−Removed: Gamma"]);
    expect(button("Put this back", snip(0))).toBeUndefined();
    expect(snip(0).textContent).toContain("Kim changed it again.");
    await click(button("Show the newest"));
    expect(diff(snip(0))).toContain("+Added: Delta");
    // Changed between the last drawing and the press.
    const press = must(button("Put this back", snip(0)));
    kim.write(t.id, t.ids[0], "Alpha\nEpsilon");
    await kim.flush();
    press.click();
    await settle();
    expect(kimSays()[0]).toBe("Alpha\nEpsilon");
    expect(notes()).toContain("Kim changed this snippet again, so nothing was put back.");
    expect(button("Undo")).toBeUndefined();
  });

  it("shows a viewer the changes, and offers nothing that writes", async () => {
    await back(all, "viewer");
    await click(button("Show changes"));
    await click(snip(0).querySelector<HTMLElement>(".sf-news-mark button"));
    expect(diff(snip(0))).toHaveLength(4);
    expect(ui().q(".sf-news-gone")?.textContent).toBe("Removed textOld idea");
    expect(button("Put this back")).toBeUndefined();
    await click(button("Mark as seen"));
    expect(line()).toBeUndefined();
  });

  it("is told once: marked as seen it is gone, for the next time too", async () => {
    const t = await back(all);
    await click(button("Mark as seen"));
    await settle();
    expect(ui().q(".sf-news")).toBeNull();
    expect(document.activeElement).toBe(ui().q(".sf-run-page"));
    ui().unmount(); await settle(); await t.show();
    expect(ui().q(".sf-news")).toBeNull();
  });

  it("does not speak of what changes in front of the person", async () => {
    const t = await back(() => {});
    // What comes right after opening may be older than that.
    await act(async () => { await new Promise((r) => setTimeout(r, BACK_MS)); });
    kim.write(t.id, t.ids[0], "Live");
    type(field(1), "mine");
    await saved();
    expect([snip(0).textContent, line()]).toEqual([expect.stringContaining("Live"), undefined]);
    await act(async () => t.items.look(false));
    kim.write(t.id, t.ids[0], "While Sam was elsewhere");
    await saved();
    await act(async () => t.items.look(true));
    await settle();
    expect(line()).toMatch(/^Kim changed 1 snippet since /);
  }, 15_000);

  it("does not put back what looks like a secret", async () => {
    const id = await kim.share({ title: "Keys", snippets: [newSnippet("text", "Nothing here")] }), part = must(kim.page(id)).snippets[0].id;
    // An older Moldable, or a changed rule, may have let it through: here it is on the device already.
    const t = await back(() => {});
    const key = must([...kv.data.keys()].find((k) => k.endsWith(t.id))).replace(t.id, id);
    ui().unmount(); await settle();
    kv.data.set(key, { v: 1, at: Date.now() - 1000, parts: [{ id: part, kind: "text", seq: 0, source: "password: hunter22" }] });
    await t.show();
    await click(ui().byText('[role="option"]', "Keys"));
    await settle();
    await click(button("Show changes"));
    await click(snip(0).querySelector<HTMLElement>(".sf-news-mark button"));
    await click(button("Put this back", snip(0)));
    await settle();
    expect(notes()).toContain("Line 1 looks like a secret, so it was not put back.");
    expect(kim.page(id)?.snippets[0].source).toBe("Nothing here");
  });
});
