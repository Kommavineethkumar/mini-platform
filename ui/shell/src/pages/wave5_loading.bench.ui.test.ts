// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, activeContext } from "../state/store";
import { LibraryPage } from "./library/index";
import { ActivityPage } from "./activity/index";
import { Licences } from "./settings/About";
import { invalidateLoadCache } from "./common/hooks";
import { contextKey, mergeSave, writeSaved } from "./library/savedCatalog";

type IoCb = (entries: { isIntersecting: boolean; target: Element }[]) => void;

class MockIntersectionObserver {
  static instances: MockIntersectionObserver[] = [];
  cb: IoCb;
  observed = new Set<Element>();
  constructor(cb: IoCb) {
    this.cb = cb;
    MockIntersectionObserver.instances.push(this);
  }
  observe(el: Element) { this.observed.add(el); }
  unobserve(el: Element) { this.observed.delete(el); }
  disconnect() { this.observed.clear(); }
  triggerAll(isIntersecting = true) {
    const entries = [...this.observed].map((target) => ({ isIntersecting, target }));
    if (entries.length) this.cb(entries);
  }
}

let root: HTMLElement;
beforeEach(() => {
  MockIntersectionObserver.instances = [];
  invalidateLoadCache();
  root = document.createElement("div");
  document.body.appendChild(root);
  apps.value = [];
  layout.value = { mode: 1, items: [] };
  localStorage.clear();
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  apps.value = [];
  layout.value = { mode: 1, items: [] };
  localStorage.clear();
  invalidateLoadCache();
  vi.unstubAllGlobals();
});

describe("Wave 5 Shell progressive loading & auto-chunking guards", () => {
  it("LibraryPage paints disk-cached catalog on frame 0 without Offline pills while a slow portal is pending", async () => {
    const key = contextKey(activeContext.value);
    const saved = mergeSave(undefined, [
      {
        packageId: "dev.mini.notes",
        version: "1.0.0",
        name: "Notes",
        publisher: "Mini",
        description: "Fast local notes",
        category: "productivity",
        scopeKind: "public",
        availability: "available",
        source: "local",
      } as never,
      {
        packageId: "com.acme.portal-app",
        version: "2.1.0",
        name: "Acme Tracker",
        publisher: "Acme",
        description: "Portal app cached on disk",
        category: "productivity",
        scopeKind: "org",
        availability: "available",
        source: "portal:acct_1",
      } as never,
    ], Date.now());
    writeSaved(key, saved, Date.now());

    // Simulate a slow portal that never responds during first paint.
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));

    const t0 = performance.now();
    await act(async () => {
      render(h(LibraryPage, { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn(), params: {} } as never), root);
      await new Promise((r) => setTimeout(r, 0));
    });
    const ms = performance.now() - t0;
    const text = root.textContent ?? "";
    const showedCachedOnFirstPaint = text.includes("Notes") && text.includes("Acme Tracker");
    console.log(`[WAVE5 GUARD shell/Library slow-portal] mountMs=${ms.toFixed(2)} showedCachedOnFirstPaint=${showedCachedOnFirstPaint}`);
    expect(showedCachedOnFirstPaint).toBe(true);
    expect(text).not.toContain("Offline");
  });

  it("ActivityPage fetches 60-row cursor chunks and automatically streams page 2 on scroll intersection", async () => {
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
    const urls: string[] = [];
    const now = Date.now();
    const events150 = Array.from({ length: 150 }, (_, i) => ({
      id: `ev_${String(i).padStart(3, "0")}`,
      at: now - i * 1000,
      kind: "action",
      actor: { kind: "user" },
      appId: "dev.mini.notes",
      action: "notes.list.v1",
      summary: `Listed notes ${i}`,
      result: "allowed",
    }));

    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("/api/v1/activity/stats")) {
        return new Response(JSON.stringify({ days: [], totals: { action: 150 } }), { status: 200 });
      }
      if (url.includes("/api/v1/activity")) {
        const u = new URL(url, "http://mini.test");
        const lim = Number(u.searchParams.get("limit") ?? "100");
        const before = u.searchParams.get("before");
        const beforeId = u.searchParams.get("beforeId");
        let pool = events150;
        if (before) {
          const b = Number(before);
          pool = events150.filter((e) => e.at < b || (e.at === b && beforeId && e.id < beforeId));
        }
        return new Response(JSON.stringify(pool.slice(0, lim)), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }));

    const t0 = performance.now();
    await act(async () => {
      render(h(ActivityPage, { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn(), params: {} } as never), root);
    });
    await vi.waitFor(() => {
      expect(root.querySelectorAll("tbody tr").length).toBe(60);
    }, { timeout: 3000 });
    const ms = performance.now() - t0;
    const actUrls = urls.filter((u) => u.includes("/api/v1/activity") && !u.includes("/stats"));
    console.log(`[WAVE5 GUARD shell/Activity cursor] mountMs=${ms.toFixed(2)} firstUrl=${actUrls[0]} trCount=${root.querySelectorAll("tbody tr").length}`);
    expect(actUrls[0]).toContain("limit=60");

    // Trigger automatic scroll-ahead sentinel -> must request page 2 with keyset cursor (before + beforeId).
    await act(async () => {
      for (const io of MockIntersectionObserver.instances) io.triggerAll(true);
    });
    await vi.waitFor(() => {
      const actUrls2 = urls.filter((u) => u.includes("/api/v1/activity") && !u.includes("/stats"));
      expect(actUrls2.length).toBe(2);
      expect(actUrls2[1]).toContain("before=");
      expect(actUrls2[1]).toContain("beforeId=ev_059");
      expect(actUrls2[1]).toContain("limit=60");
    }, { timeout: 3000 });
  });

  it("Settings About Licences auto-chunks via sentinel without requiring manual Show more clicks", () => {
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
    const components = Array.from({ length: 180 }, (_, i) => ({
      kind: "npm",
      name: `pkg-${i}`,
      version: "1.0.0",
      declaredLicense: "MIT",
    }));
    act(() => {
      render(h(Licences, { data: { components, texts: {}, notBundled: [] } }), root);
    });
    expect(root.querySelectorAll("[data-name]").length).toBe(60);
    expect(root.querySelector("[data-auto-chunk-sentinel]")).not.toBeNull();
    // No manual Show more button needed when IntersectionObserver is present.
    expect([...root.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Show more")).toBe(false);

    act(() => {
      for (const io of MockIntersectionObserver.instances) io.triggerAll(true);
    });
    expect(root.querySelectorAll("[data-name]").length).toBe(120);
  });
});
