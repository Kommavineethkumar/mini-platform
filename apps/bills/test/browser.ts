// The Browser beside this app, as far as Bills asks it: its watches of a page, and the prices it reads there. The answers are those of
// docs/design/page-watch.md; what is on a page is set by the test.
import type { TestActionHandler } from "@mini/sdk/testing";
import type { PlanPrice } from "../src/pricePage";

export function browserBeside() {
  const watches = new Map<string, Record<string, unknown>>(), asked: string[] = [], pages: Record<string, PlanPrice[] | "down" | "busy"> = {}, app: { on: boolean; quietUntil?: number | null } = { on: true, quietUntil: null };
  let n = 0;
  const fail = (code: string, message: string) => Object.assign(new Error(message), { code });
  const action = (id: string, run: (i: Record<string, unknown>) => unknown): [string, TestActionHandler] => [id, async (i) => { if (!app.on) throw fail("not_found", "No installed app provides that here."); asked.push(id); return run((i ?? {}) as Record<string, unknown>); }];
  return {
    app, watches, asked, pages,
    actions: Object.fromEntries([
      action("browser.watch.plan.v1", () => ({ rule: { kind: "change" }, means: "", needsModel: false, modelReady: false, ...(app.quietUntil === undefined ? {} : { quietUntil: app.quietUntil }) })),
      action("browser.watch.create.v1", (i) => { if (String(i.url).includes("never.example")) throw fail("forbidden", "Mini never keeps pages from this site, so it cannot watch them."); const watch = { ...i, id: `w${++n}`, status: "on" }; watches.set(watch.id, watch); return { watch, created: true, alreadyTrue: false }; }),
      action("browser.watch.edit.v1", (i) => { const w = watches.get(String(i.id)); if (!w) throw fail("not_found", "That watch is not there any more."); return { watch: Object.assign(w, i) }; }),
      action("browser.watch.remove.v1", (i) => ({ removed: watches.delete(String(i.id)) })),
      action("browser.prices.read.v1", (i) => { const p = pages[String(i.url)]; if (p === "busy") throw fail("conflict", "Mini is busy with other pages."); if (!p || p === "down") throw fail("unavailable", "The site did not answer."); return { title: "Prices", prices: p }; }),
    ]),
    reads: () => asked.filter((a) => a === "browser.prices.read.v1").length,
  };
}
export const BROWSER = { actor: { kind: "app" as const, appId: "dev.mini.browser" } };
