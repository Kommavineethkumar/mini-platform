/// <reference types="vite/client" />
// The ready-made apps that are a tool or a game (src/core/ready/pages): each is held to what a composed one is, and run as the smoke
// run runs it, with nothing kept and with what it keeps itself. Each run presses everything in the page, which takes some seconds,
// so the pages are shared out over four files (ready-pages-1 to -4) that run side by side.
import { describe, expect, it } from "vitest";
import { isGlyph } from "../src/core/appIcon";
import { checkApp } from "../src/core/app/check";
import { parseReply } from "../src/core/app/format";
import { isHex, readStyle } from "../src/core/app/look";
import { deriveCaps } from "../src/core/app/permissions";
import { doneWhen, planForPeople } from "../src/core/app/plan";
import { sanitize } from "../src/core/app/sanitize";
import { FRESH_SEED } from "../src/core/app/smoke";
import { surfacesOf } from "../src/core/app/surfaces";
import { composePage, type ReadyPage } from "../src/core/ready/made";
import { runApp } from "./smokeRun";

const PAGES = Object.values(import.meta.glob<{ default: ReadyPage }>("../src/core/ready/pages/*.ts", { eager: true })).map((m) => m.default);

export const PARTS = 4;

/** The tests of every fourth page, from `part` (0 to 3) on. */
export function readyPages(part: number) {
  it("has pages to look at", () => expect(PAGES.length).toBeGreaterThan(PARTS));
  describe.each(PAGES.filter((_, i) => i % PARTS === part).map((p) => [p.id, p] as const))("%s", (_id, page) => {
    const { html, header } = composePage(page);
    it("passes every check with nothing to say, and is already clean", () => {
      expect(checkApp(html, header)).toEqual([]);
      expect(sanitize(html)).toEqual({ html, notes: [] });
    });
    it("has a header, a style and a symbol of its own, and asks for nothing a person is asked for", () => {
      expect(isGlyph(header.icon)).toBe(true);
      expect(header.description.length).toBeLessThanOrEqual(120);
      expect(isHex(readStyle(html)?.accent)).toBe(true);
      expect(html).toContain(`<h1>${page.name}</h1>`);
      expect(html).toContain(`<title>${page.name}</title>`);
      expect(deriveCaps(html, [], []).caps.filter((c) => c !== "storage.kv" && c !== "notify")).toEqual([]);
      expect(surfacesOf(html).widget).toBe(true);
    });
    it("reads back as a reply of the model would, with a plan a person can read", () => {
      expect(parseReply(`@@APP\n${JSON.stringify(header)}\n@@END\n${html}`)).toMatchObject({ kind: "full", header, fixes: [] });
      expect(planForPeople(page.plan).map((p) => p.label)).toEqual(["The app", "Who it is for", "What you can do", "How to tell it works"]);
      expect(doneWhen(page.plan).length).toBeGreaterThan(0);
    });
    it("runs with nothing kept, and nothing breaks when everything is pressed", { timeout: 120_000 }, async () => {
      const first = await runApp(html, {});
      expect(first.syntax).toBeUndefined();
      expect(first.errors).toEqual([]);
      expect(first.pressed.length).toBeGreaterThan(3);
      const again = await runApp(html, first.saved);
      expect(again.errors).toEqual([]);
      expect((await runApp(html, { ...FRESH_SEED })).errors).toEqual([]);
    });
  });
}
