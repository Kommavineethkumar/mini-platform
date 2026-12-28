import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { packageIconSource } from "./PackageIcon";
import { catalogLine, greetName } from "./sections/Home";
import { viaWords } from "@mini/sdk/conversations";
import { projectsLine } from "./sections/Projects";
import { greeting } from "./util";

describe("Home's words", () => {
  it("greets a person by first name, and by the whole name when the first word is the organisation's", () => {
    expect(greetName("Lena Fischer", "lena@acme.test", "Acme")).toBe("Lena");
    expect(greetName("Acme Admin", "admin@acme.test", "Acme")).toBe("Acme Admin");
    expect(greetName(undefined, "lena@acme.test", "Acme")).toBe("lena");
  });
  it("does not call the small hours evening", () => {
    expect(greeting(new Date(2026, 0, 1, 1, 31))).toBe("Hello");
    expect(greeting(new Date(2026, 0, 1, 21, 0))).toBe("Good evening");
  });
  it("says what kind of app was added and when, without the version", () => {
    expect(catalogLine("productivity", "4 min ago")).toBe("Productivity · Added 4 min ago");
    expect(catalogLine("other", "4 min ago")).toBe("Added 4 min ago");
    expect(catalogLine(undefined, "")).toBe("");
  });
});

it("counts the projects in words", () => {
  expect(projectsLine(2)).toMatch(/^2 projects\. Progress/);
  expect(projectsLine(0)).toMatch(/^Progress/);
});

it("names an app that wrote a message by its name, and Portal not at all", () => {
  expect(viaWords("dev.mini.portal")).toBeUndefined();
  expect(viaWords("dev.mini.agent")).toBe("Agent");
  expect(viaWords("dev.mini.checkin")).toBe("Check-ins");
  expect(viaWords("com.acme.notes")).toBe("Notes (not from Mini)");
  expect(viaWords("scout")).toBe("scout");
  expect(viaWords(undefined)).toBeUndefined();
});

describe("where an app's picture comes from", () => {
  it("prefers the catalog's own icon, drawn as an image", () => {
    const from = packageIconSource("com.acme.crm", '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="#fff"/></svg>');
    expect(from.kind).toBe("image");
    expect("src" in from && from.src).toMatch(/^data:image\/svg\+xml/);
  });
  it("draws a one-colour icon in the text colour, so it shows in dark mode", () => {
    expect(packageIconSource("com.acme.crm", '<svg stroke="currentColor"></svg>').kind).toBe("mask");
  });
  it("asks the host for Mini's own apps, and falls back to a letter for the rest", () => {
    expect(packageIconSource("dev.mini.notes", null)).toEqual({ kind: "image", src: "/api/v1/apps/dev.mini.notes/icon" });
    expect(packageIconSource("com.acme.crm", "<script>")).toEqual({ kind: "letter" });
    expect(packageIconSource("dev.mini.../x", undefined)).toEqual({ kind: "letter" });
    expect(packageIconSource("local.desk", null)).toEqual({ kind: "letter" });
  });
  it("asks the host for a made app that is installed here", () => {
    expect(packageIconSource("local.desk", null, true)).toEqual({ kind: "image", src: "/api/v1/apps/local.desk/icon" });
    expect(packageIconSource("../local.desk", null, true)).toEqual({ kind: "letter" });
  });
});

it("says version, never revision, to people", () => {
  const dir = resolve(__dirname, "sections");
  // Document reviews (and the parts of them) say what Reader's own panel says for the same review, so they change together.
  const files = readdirSync(dir).filter((f) => f.endsWith(".tsx") && !["DocumentReviews.tsx", "DocumentRound.tsx", "DocumentFinish.tsx", "NoteTask.tsx"].includes(f));
  const said = files.flatMap((f) => readFileSync(resolve(dir, f), "utf8").split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .flatMap((l) => [...l.matchAll(/"[^"]*"|>[^<>{}=;()&|"`]+(?=[<{])/g)].map((m) => m[0]).filter((x) => /(^"?|[ >])[Rr]evisions? |[A-Za-z] [Rr]evisions?[ ."<]/.test(x)).map((x) => `${f}: ${x}`)));
  expect(said).toEqual([]);
});
