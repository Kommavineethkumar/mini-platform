// @vitest-environment happy-dom
// Coming back to Articles: what was brought, saved or read elsewhere meanwhile is there, and nothing moves under the person.
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => (await import("./ui.setup")).sdk);
import type { Post } from "../src/core/types";
import { calls, host, must, press, row, settle, start, stop } from "./ui.setup";
afterEach(stop);

const LIMPET = "post:tidepoolnotes:limpet";
const shows = (what: string) => (document.querySelector(".side")?.textContent ?? "").includes(what);
/** The view goes away, `meanwhile` happens, and it comes back a moment later: well before it would ask the sites again. */
const away = async (meanwhile: () => void) => {
  await act(async () => { host.now.emit("visibility", false); });
  meanwhile();
  await act(async () => { host.now.emit("visibility", true); });
  await settle();
};
const brought = (id: string): Post => ({ ...must(host.now.data.posts.find((p) => p.id === "limpet")), readAt: undefined, id, title: `Brought ${id}`, seenAt: Date.now(), at: Date.now() });

it("shows a post that came and a page that was saved while it was away, without asking the sites", async () => {
  await start();
  const looked = calls("articles.refresh.v1").length;
  await away(() => {
    host.now.data.posts = [...host.now.data.posts, brought("while-away")];
    host.now.data.saved = [{ id: "fromBrowser", url: "https://a.example/x", title: "Saved in the Browser", site: "a.example", excerpt: "", savedAt: Date.now(), words: 300, bytes: 10, pictures: 0, picturesFound: 0 }, ...host.now.data.saved];
  });
  expect(shows("Brought while-away")).toBe(true);
  expect(calls("articles.refresh.v1")).toHaveLength(looked);
  await press("Saved");
  expect(shows("Saved in the Browser")).toBe(true);
});

it("while the person reads, keeps the rows where they are and offers what came", async () => {
  await start({ width: 1400 });
  await press(row(LIMPET));
  const rows = () => [...document.querySelectorAll<HTMLElement>("[data-row]")].map((r) => r.dataset.row), before = rows();
  await away(() => {
    const other = host.now.data.posts.find((p) => p.id === "kudai");
    host.now.data.posts = [...host.now.data.posts.map((p) => (p === other ? { ...p, readAt: Date.now() } : p)), brought("one"), brought("two")];
  });
  expect(rows()).toEqual(before);
  expect(row(LIMPET).getAttribute("aria-current")).toBe("true");
  expect(row("post:mazhai:kudai").closest(".row")?.hasAttribute("data-dim")).toBe(true); // read in another window
  await press("Show 2 more new posts");
  expect(shows("Brought one")).toBe(true);
});

it("does not take back what was pressed while it was reading", async () => {
  await start();
  await act(async () => { host.now.emit("visibility", false); host.now.emit("visibility", true); });
  await press(row(LIMPET));
  await press("Back");
  expect(row(LIMPET).closest(".row")?.hasAttribute("data-dim")).toBe(true);
});
