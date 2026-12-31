// @vitest-environment happy-dom
// The keyboard after a press that takes its own button away: it goes on where the person was, and never leaves another part of Mini.
import { render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WebPdf } from "../src/home/webPdf";

vi.mock("@mini/sdk", async () => ({ ...(await import("../../../sdk/js/src/source")), mini: { theme: "light", settings: {}, context: { workspace: "w1" }, on: () => () => {}, ui: { toast: () => {} } } }));
const { WebPdfCard } = await import("../src/home/WebPdfCard");
const { RefsPanel } = await import("../src/refs/RefsPanel");

const host = document.body.appendChild(document.createElement("div"));
const show = (c: ComponentChildren) => act(async () => { render(c, host); });
afterEach(() => { act(() => render(null, host)); vi.restoreAllMocks(); });

describe("a PDF on its way from the web", () => {
  const none = () => {}, card = (pdf: object) => <WebPdfCard pdf={{ url: "https://site.example/a.pdf", ...pdf } as WebPdf} onGet={none} onStop={none} onBrowser={none} />;
  const failed = { at: "failed", text: "The site did not answer.", next: "again" };
  it("keeps the keyboard on the card when its button goes", async () => {
    await show(card({ at: "getting", received: 0 }));
    host.querySelector("button")?.focus(); (document.activeElement as HTMLElement).blur();
    await show(card(failed));
    expect(document.activeElement).toBe(host.querySelector(".web-pdf"));
  });
  it("leaves it in the sidebar or another app when the person went there meanwhile", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    await show(card({ at: "getting", received: 0 }));
    await show(card(failed));
    expect(document.activeElement).toBe(document.body);
  });
});

describe("a long list of references", () => {
  it("goes on at the first one that Show more brought", async () => {
    const refs = Array.from({ length: 230 }, (_, i) => ({ id: `r${i}`, page: 9, text: `Entry ${i}`, label: String(i + 1), parts: { authors: [], title: `Title ${i}` }, cited: null }));
    const api = { list: { refs, page: 9, lists: 1 }, open: true, query: "", at: null, picked: new Set<string>(), copyOf: () => null, steps: () => [], pick: () => {}, go: () => {}, look: () => {}, close: () => {}, setQuery: () => {}, show: () => {}, save: () => {}, take: () => {}, numbered: () => undefined };
    await show(<RefsPanel api={api as unknown as Parameters<typeof RefsPanel>[0]["api"]} style="apa" onStyle={() => {}} label={String} narrow={false} />);
    const rows = () => [...host.querySelectorAll<HTMLElement>(".labs-list [data-row]")], more = [...host.querySelectorAll("button")].find((b) => b.textContent === "Show 30 more");
    await act(async () => { more?.focus(); more?.click(); });
    expect([rows().length, rows().indexOf(document.activeElement as HTMLElement)]).toEqual([230, 200]);
  });
});
