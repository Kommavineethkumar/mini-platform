// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { api, HostError } from "../../api/client";
import { apps } from "../../state";
import { LibraryPage } from "../library";
import type { InstalledApp } from "@mini/types";

it("keeps installed inventory visible independently of a failed catalogue read", async () => {
  const app: InstalledApp = { id:"dev.test.calendar", source:"local", enabled:true, scope:{kind:"user"},
    version:"1.0.0", sha256:"a".repeat(64), installedAt:1, dir:"/fixture", required:false,
    manifest:{ schema:"mini.app/v1", id:"dev.test.calendar", version:"1.0.0", entry:{ui:"index.html"},
      name:"Fixture Calendar", publisher:{id:"fixture",name:"Fixture"}, views:[], actions:[], capabilities:[] } };
  const root = document.createElement("div");
  document.body.append(root);
  const previous = apps.peek();
  vi.stubGlobal("fetch", async () => new Response("", { status:404 }));
  const read = vi.spyOn(api, "catalogWithStatus").mockRejectedValue(new HostError(503, { code:"unavailable", message:"The disposable catalogue is offline." }));
  apps.value = [app];
  try {
    await act(async () => render(h(LibraryPage, { params:{tab:"installed"}, navigate:vi.fn(), openApp:vi.fn(), toast:vi.fn() }), root));
    expect(read).toHaveBeenCalled();
    expect(apps.peek()[0]?.manifest.name).toBe("Fixture Calendar");
    await vi.waitFor(() => expect(root.textContent).toMatch(/Fixture Calendar|Mini cannot load the library/));
    expect(root.textContent).toContain("Fixture Calendar");
  } finally {
    await act(async () => render(null, root));
    apps.value = previous;
    root.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
