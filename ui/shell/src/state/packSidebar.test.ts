// @vitest-environment happy-dom
// Trying a theme that moves the sidebar and going back: the sidebar stays (packLayout.test.ts) and a notice offers the way back.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { notePackSidebar, PACK_SIDEBAR_LS, type SidebarHooks } from "./packSidebar";
import { packById, type PackSidebar } from "./themePack";

let at: PackSidebar, said: string[], back: (() => void) | undefined;
const h: SidebarHooks = { now: () => at, put: (m) => { at = m; }, tell: (text, putBack) => { said.push(text); back = putBack; } };
/** As choosing does it: noted first, then the pack's layout goes on. */
const choose = (id: string | null) => { notePackSidebar(id, h); at = packById(id)?.layout.sidebar ?? at; };

beforeEach(() => { localStorage.clear(); at = "full"; said = []; back = undefined; });
afterEach(() => { vi.restoreAllMocks(); });

it("offers the sidebar as it was before the first of the themes that were tried", () => {
  choose("night");
  choose("spine");
  expect([at, said]).toEqual(["rail", []]);
  choose(null);
  expect([at, said]).toEqual(["rail", ["The sidebar stays as Spine had it."]]);
  back?.();
  expect(at).toBe("full");
  choose(null);
  expect(said).toHaveLength(1);
});

it("says nothing when the theme left the sidebar as it was, or the person moved it since", () => {
  choose("pencil");
  choose(null);
  choose("night");
  at = "hidden";
  choose(null);
  expect(said).toEqual([]);
  expect(localStorage.getItem(PACK_SIDEBAR_LS)).toBeNull();
});

it("a theme that brings the sidebar back itself leaves nothing to offer", () => {
  choose("night");
  choose("pencil");
  choose(null);
  expect([at, said]).toEqual(["full", []]);
});

it("does nothing to a sidebar that was moved while the notice stood, and survives a record it cannot read", () => {
  choose("night");
  choose(null);
  at = "hidden";
  back?.();
  expect(at).toBe("hidden");
  localStorage.setItem(PACK_SIDEBAR_LS, "{oops");
  choose(null);
  expect(said).toHaveLength(1);
});
