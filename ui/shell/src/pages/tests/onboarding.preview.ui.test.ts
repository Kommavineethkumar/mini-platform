// @vitest-environment happy-dom
// The picture beside setup (pages/onboarding/Preview.tsx): it shows the name being typed and the apps that are picked, each
// step shows the part of Mini it is about, and it stays a picture: hidden from screen readers, with nothing to press.
import { readFileSync } from "node:fs";
import { h, render } from "preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setIconProbeForTests } from "../../../../kit/src/iconLoad";
import { greeting, Preview, type PreviewApp, previewView } from "../onboarding/Preview";
import { Sidebar } from "../../frame/Sidebar";
import { packIcon } from "../../state/iconPacks";
import { setupDraft } from "../../state/setupDraft";
import { AppIcon } from "../common/ui";
import { appLine, DEFAULT_APPS } from "../onboarding/logic";

let host: HTMLElement | undefined;
const cleanup = () => { if (host) { render(null, host); host.remove(); host = undefined; } };
afterEach(cleanup);
const app = (id: string, state: PreviewApp["state"] = "on"): PreviewApp => ({ id: `dev.mini.${id}`, name: id, state, art: h("img", { alt: "", "data-art": id }) });
const show = (view: Parameters<typeof Preview>[0]["view"], apps = [app("agent"), app("notes")], name = "Studio") => {
  host = document.body.appendChild(document.createElement("div"));
  render(h(Preview, { view, apps, name, now: new Date(2026, 11, 24, 9) }), host);
  return host;
};

describe("setup's picture", () => {
  it("shows the part of Mini each step is about", () => {
    expect(previewView("welcome", "me", false)).toBe("home");
    expect(previewView("welcome", "org", false)).toBe("team");
    expect(previewView("workspace", "org", false)).toBe("home");
    expect(previewView("team", "portal", false)).toBe("team");
    for (const s of ["account", "managed", "portal"] as const) expect(previewView(s, "org", false)).toBe("team");
    expect(previewView("engine", "me", false)).toBe("page");
    expect(previewView("apps", "me", false)).toBe("apps");
    expect(previewView("model", "me", false)).toBe("agent");
    expect(previewView("done", "me", true)).toBe("apps");
    expect(previewView("done", "me", false)).toBe("home");
  });

  it("carries the typed name, and says Personal while the field is empty", () => {
    expect(show("home").querySelector(".onb-win-name")?.textContent).toBe("Studio");
    cleanup();
    expect(show("home", [], "  ").querySelector(".onb-win-name")?.textContent).toBe("Personal");
  });

  it("holds the picked apps and leaves the others out", () => {
    const el = show("apps", [app("agent"), app("notes", "off"), app("files", "busy")]);
    expect([...el.querySelectorAll(".onb-win-apps em")].map((e) => e.textContent)).toEqual(["agent", "files"]);
    expect(el.querySelector('.onb-win-apps [data-state="busy"] [data-art="files"]')).not.toBeNull();
    cleanup();
    expect(show("apps", []).textContent).toContain("None picked yet");
  });

  it("draws an app's icon at the drawing's size, and leaves out only a stand-in tile", () => {
    const css = document.head.appendChild(document.createElement("style"));
    css.textContent = readFileSync("src/pages/onboarding/stage.css", "utf8");
    try {
      const art = (packId: string) => h(AppIcon, { packId, name: "App", size: 64 });
      const el = show("apps", [{ ...app("files"), art: art("dev.mini.files") }, { ...app("later"), art: art("com.example.later") }]);
      const [files, later] = [...el.querySelectorAll(".onb-win-apps .onb-win-art > *")].map((e) => getComputedStyle(e).visibility);
      expect([files === "hidden", later]).toEqual([false, "hidden"]);
      expect(getComputedStyle(el.querySelector(".onb-win-apps img") as Element).width).toBe("100%");
    } finally { css.remove(); }
  });

  it("is a picture: hidden from screen readers, with no control and nothing to focus", () => {
    for (const v of ["home", "team", "page", "apps", "agent"] as const) {
      const el = show(v);
      expect(el.querySelector(".onb-scene")?.getAttribute("aria-hidden")).toBe("true");
      expect(el.querySelectorAll("button, a, input, select, textarea, [tabindex], [role]")).toHaveLength(0);
      cleanup();
    }
  });

  it("greets by the hour", () => {
    expect([4, 5, 11, 12, 17, 18].map(greeting)).toEqual(["Good evening", "Good morning", "Good morning", "Good afternoon", "Good afternoon", "Good evening"]);
  });
});

describe("the starter apps' one line", () => {
  it("is short for every app in the starter pack", () => {
    for (const id of DEFAULT_APPS) {
      const line = appLine({ packageId: `dev.mini.${id}`, name: id, description: "A long paragraph. And more." });
      expect(line, id).not.toContain("paragraph");
      expect(line.length, id).toBeLessThanOrEqual(28);
    }
  });
  it("is the first sentence of the description for an app Mini has no words for", () => {
    expect(appLine({ packageId: "com.acme.desk", name: "Desk", description: "Book a desk. Works in every office." })).toBe("Book a desk");
  });
});

it("the sidebar beside setup draws a picked app with the icon it will have there", async () => {
  setIconProbeForTests(async () => true);
  host = document.body.appendChild(document.createElement("div"));
  setupDraft.value = { apps: [{ id: "dev.mini.files", name: "Files", icon: "data:image/svg+xml;utf8,own", state: "queued" }] };
  try {
    render(h(Sidebar, { locked: true }), host);
    await vi.waitFor(() => expect(host?.querySelector(".sb-pending img")?.getAttribute("src")).toBe(packIcon("dev.mini.files")));
  } finally { setupDraft.value = null; setIconProbeForTests(); }
});
