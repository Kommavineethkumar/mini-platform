// @vitest-environment happy-dom
// The picture beside setup (pages/onboarding/Preview.tsx): it shows the name being typed and the apps that are picked, each
// step shows the part of Mini it is about, and it stays a picture: hidden from screen readers, with nothing to press.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { h, render } from "preact";
import { Icon, IconStack } from "@mini/kit";
import { afterEach, describe, expect, it } from "vitest";
import { greeting, Preview, type PreviewApp, previewView } from "../onboarding/Preview";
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

  it("is a picture: hidden from screen readers, with no control and nothing to focus", () => {
    for (const v of ["home", "team", "page", "apps", "agent"] as const) {
      const el = show(v);
      expect(el.querySelector(".onb-scene")?.getAttribute("aria-hidden")).toBe("true");
      expect(el.querySelectorAll("button, a, input, select, textarea, [tabindex], [role]")).toHaveLength(0);
      cleanup();
    }
  });

  it("shows the app pictures the kit draws, and only leaves a stand-in blank", () => {
    const css = readFileSync(join(process.cwd(), "src/pages/onboarding/stage.css"), "utf8");
    const blank = /\.onb-win-art > (:not\([^{]*\)) \{ visibility: hidden; \}/.exec(css)?.[1] ?? "none";
    const drawn = (art: PreviewApp["art"]) => show("apps", [{ ...app("notes"), art }]).querySelector(".onb-win-apps .onb-win-art > *");
    const src = "data:image/svg+xml;utf8,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%2F%3E";
    const picture = drawn(h(IconStack, { flat: src, size: 64 }));
    expect(picture?.querySelector("img.mini-app-icon")).not.toBeNull();
    expect(picture?.matches(blank)).toBe(false);
    // The picture inside is drawn at the drawing's size too, not at the size it was asked for.
    expect(css).toMatch(/\.onb-win-art > \*, \.onb-win-art \.mini-app-icon \{ width: 100% !important; height: 100% !important; \}/);
    cleanup();
    expect(drawn(h("img", { class: "mini-app-icon", src }))?.matches(blank)).toBe(false);
    cleanup();
    expect(drawn(h(Icon, { name: "box" }))?.matches(blank)).toBe(true);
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
