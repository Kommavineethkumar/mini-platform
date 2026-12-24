// The fixture pages of Compare pages (test-support/compare/*.html), each opened in a page of its own, so the scripts run where they
// run in Mini: not in the Browser's own document. Tests only. The files can be served and opened in Mini as they are.
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";

export interface FixturePage { doc: Document; run(script: string): unknown; html(): string }
export type FixtureName = "shop-aero" | "shop-nimbus" | "shop-kestrel" | "hotel-harbour" | "hotel-mill" | "nothing" | "broken-data" | "spec-rowspans";

export function pageFrom(html: string, url = "https://page.example/"): FixturePage {
  const w = new Window({ url, settings: { disableJavaScriptEvaluation: true, disableCSSFileLoading: true } as never });
  w.document.write(html);
  const doc = w.document as unknown as Document, css = { escape: (v: string) => v.replace(/[^\w-]/g, (c) => `\\${c}`) };
  return {
    doc, html: () => doc.documentElement.outerHTML,
    run: (script) => new Function("window", "document", "location", "getComputedStyle", "CSS", `return (${script})`)(w, doc, w.location, w.getComputedStyle.bind(w), css) as unknown,
  };
}
export const fixture = (name: FixtureName, url?: string): FixturePage => pageFrom(readFileSync(`${import.meta.dirname}/compare/${name}.html`, "utf8"), url);
