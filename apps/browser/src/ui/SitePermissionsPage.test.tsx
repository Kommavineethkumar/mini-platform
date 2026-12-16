// mini://permissions (everyday basics, round two): "lists every site with a remembered answer, and lets the person change or
// forget each". The answers are the ones site information shows per site; this page is the one place that lists them all.
import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SitePerms } from "../core/prompts";

const sitePerms = signal<SitePerms>({});
const neverSites = signal<string[]>([]);
const profiles = signal<{ key: string; name: string }[]>([]);
const rememberAnswer = vi.fn(), forgetAnswer = vi.fn(), forgetSiteAnswers = vi.fn(), offerSaveAgain = vi.fn(async () => {});
vi.mock("../live", () => ({ sitePerms, rememberAnswer, forgetAnswer, forgetSiteAnswers }));
vi.mock("../loginSave", () => ({ neverSites, offerSaveAgain }));
vi.mock("../profileState", () => ({ profiles }));

const { SitePermissionsPage } = await import("./SitePermissionsPage");
const { internalPage, pageTitle, parseInput } = await import("../core/url");

// A missing element should fail the test with a clear message.
function must<T>(value: T | null | undefined, what = "value"): T {
  if (value == null) throw new Error(`expected ${what} to be present`);
  return value;
}
let root: HTMLDivElement;
const show = () => act(() => { render(h(SitePermissionsPage, {}), root); });
const sites = () => [...root.querySelectorAll<HTMLElement>('[data-testid="site-row"]')];
const button = (within: ParentNode, label: string) => {
  const b = [...within.querySelectorAll("button")].find((x) => x.getAttribute("aria-label") === label || x.textContent === label);
  if (!b) throw new Error(`no button "${label}"`);
  return b;
};

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  sitePerms.value = { "https://meet.example": { camera: "allow", geolocation: "deny" }, [JSON.stringify(["project-acme", "https://docs.example"])]: { notifications: "allow" } };
  neverSites.value = ["bank.example"];
  profiles.value = [{ key: "acme", name: "Acme launch" }];
  for (const f of [rememberAnswer, forgetAnswer, forgetSiteAnswers, offerSaveAgain]) f.mockClear();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

describe("the address", () => {
  it("mini://permissions is one of the Browser's own pages, called Site permissions", () => {
    expect(parseInput("mini://permissions")).toEqual({ kind: "internal", url: "mini://permissions", page: "permissions" });
    expect(internalPage("mini://permissions")).toBe("permissions");
    expect(pageTitle({ title: "", url: "mini://permissions" })).toBe("Site permissions");
  });
});

describe("SitePermissionsPage", () => {
  it("lists every site with a remembered answer: permission answers, the profile they belong to, and sites never offered a saved login", () => {
    show();
    expect(sites().map((s) => s.querySelector(".sp-host")?.textContent)).toEqual(["bank.example", "docs.example", "meet.example"]);
    expect(sites()[0]?.textContent).toContain("Mini does not offer to save logins for this site.");
    expect(sites()[1]?.textContent).toContain("Acme launch");
    const selects = [...(sites()[2]?.querySelectorAll("select") ?? [])];
    expect(selects.map((s) => [s.getAttribute("aria-label"), s.value])).toEqual([["Camera for meet.example", "allow"], ["Location for meet.example", "deny"]]);
    expect([...must(selects[0], "select").options].map((o) => o.textContent)).toEqual(["Allowed", "Blocked"]);
  });

  it("changes one answer, in the profile it was given in", () => {
    show();
    const camera = must(sites()[2], "site row").querySelector<HTMLSelectElement>('select[aria-label="Camera for meet.example"]') as HTMLSelectElement;
    act(() => { camera.value = "deny"; camera.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(rememberAnswer).toHaveBeenCalledWith("https://meet.example", "camera", "deny", undefined);
    const notes = must(sites()[1], "site row").querySelector<HTMLSelectElement>("select") as HTMLSelectElement;
    act(() => { notes.value = "deny"; notes.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(rememberAnswer).toHaveBeenLastCalledWith("https://docs.example", "notifications", "deny", "project-acme");
  });

  it("forgets one answer (Ask again), a whole site, and a never-save answer", () => {
    show();
    act(() => button(must(sites()[2], "site row"), "Ask again for Camera on meet.example").click());
    expect(forgetAnswer).toHaveBeenCalledWith("https://meet.example", "camera", undefined);
    act(() => button(must(sites()[2], "site row"), "Forget every answer for meet.example").click());
    expect(forgetSiteAnswers).toHaveBeenCalledWith("https://meet.example", undefined);
    expect(offerSaveAgain).not.toHaveBeenCalled();
    act(() => button(must(sites()[0], "site row"), "Offer to save logins for bank.example again").click());
    expect(offerSaveAgain).toHaveBeenCalledWith("bank.example");
  });

  it("Forget this site also takes a site that has both off the never-save list", () => {
    neverSites.value = ["meet.example"];
    show();
    act(() => button(must(sites().at(-1), "site row"), "Forget every answer for meet.example").click());
    expect(forgetSiteAnswers).toHaveBeenCalledWith("https://meet.example", undefined);
    expect(offerSaveAgain).toHaveBeenCalledWith("meet.example");
  });

  it("follows the answers as they change, narrows by search, and says so plainly when there are none", () => {
    show();
    const search = root.querySelector<HTMLInputElement>('input[placeholder="Search sites"]') as HTMLInputElement;
    act(() => { search.value = "meet"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(sites().map((s) => s.querySelector(".sp-host")?.textContent)).toEqual(["meet.example"]);
    act(() => { search.value = "zzz"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.textContent).toContain("No matching sites");
    act(() => { search.value = ""; search.dispatchEvent(new Event("input", { bubbles: true })); sitePerms.value = {}; neverSites.value = []; });
    expect(sites()).toHaveLength(0);
    expect(root.textContent).toContain("No remembered answers");
    expect(root.textContent).toContain("Private tabs never keep one.");
  });

  it("a very long list draws a bounded number of rows and counts the rest", () => {
    neverSites.value = Array.from({ length: 3000 }, (_, i) => `s${i}.example`);
    sitePerms.value = {};
    show();
    expect(sites()).toHaveLength(100);
    expect(root.textContent).toContain("Showing 100 of 3,000 sites. Search to find the rest.");
  });
});
