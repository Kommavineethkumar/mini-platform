// @vitest-environment happy-dom
// One file through all of it, with nothing stood in for: every view, the layout of the grid, the types of columns, the row by itself, a
// change, Undo, Save, and the file opened again. What a view, a colour or a type is kept as must never get into the file.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeHost } from "./host";

const fx = vi.hoisted(() => ({ host: null as unknown as FakeHost }));
vi.mock("@mini/sdk", async (load) => ({ ...(await load<typeof import("@mini/sdk")>()), get mini() { return fx.host.mini; } }));
const { App } = await import("../src/App");
const { everyPlace, forgetPlaces, placeOf } = await import("../src/api");
const { VIEWS } = await import("../src/views/registry");

const host = new FakeHost();
fx.host = host;
const CSV = "\ufeffTask;Status;Due;Cost;Paid;Done;Site\r\nDraft the plan;Open;03/03/2026;\"1.200,50\";Yes;60%;https://example.com\r\nBook the hall;Late;05/03/2026;40,00;No;0%;\r\n\"Pay; then wait\";Open;;300,00;Yes;100%;https://example.org\r\nPrint =menus;Done;24/03/2026;12,00;No;20%;\r\n";
let root: HTMLDivElement;
const wait = (ms = 25) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mount = async () => { root = document.createElement("div"); document.body.append(root); await act(async () => { render(<App />, root); }); await wait(); await act(async () => { await host.hand({ path: "plan.csv" }); }); await wait(); };
const unmount = async () => { act(() => render(null, root)); for (const p of everyPlace()) p.desk.flush(); await wait(); root.remove(); document.getElementById("mini-overlay-root")?.replaceChildren(); };
const desk = () => placeOf("ws-a").desk;
const view = () => { const v = desk().view(); if (!v) throw new Error("no sheet"); return v; };
beforeEach(() => { host.reset(); forgetPlaces(); host.put("plan.csv", CSV); });
afterEach(async () => { await unmount(); });

describe("a file through every view", () => {
  it("is drawn in each, and what was chosen comes back with the file and never gets into it", async () => {
    await mount();
    for (const v of VIEWS) {
      await act(async () => { desk().setLook(v.id); }); await wait(60);
      expect([v.id, root.querySelector(".table-area")?.textContent?.length ?? 0]).toSatisfy(([, n]: [string, number]) => n > 20);
    }
    await act(async () => {
      desk().setLook("table");
      desk().layOut({ shown: [0, 1, 3, 2, 4, 5], groups: [1], freeze: 1, totals: [undefined, undefined, undefined, "sum"], height: "tall" });
      desk().setChoices("cells", { types: [{ col: "Status", as: "choices" }] });
      desk().saved.save("Grouped");
    });
    await wait();
    expect(root.querySelector(".tb-grid")?.textContent).toContain("Late");
    expect(desk().unsaved(view() && (desk().front as NonNullable<ReturnType<typeof desk>["front"]>))).toBe(0);
    // One change on the board, taken back, made again, and saved.
    await act(async () => { desk().setLook("board"); }); await wait();
    await act(async () => { desk().type(0, 1, "Done"); }); await wait();
    await act(async () => { await desk().undo(); }); await wait();
    expect(view().shown.text(0, 1)).toBe("Open");
    await act(async () => { await desk().redo(); await desk().save(); }); await wait(60);
    // Byte for byte, the mark at its start among them.
    expect(new TextDecoder("utf-8", { ignoreBOM: true }).decode(host.files.get("plan.csv")?.bytes)).toBe(CSV.replace("Draft the plan;Open;", "Draft the plan;Done;"));
    expect(host.names()).toEqual(["plan.csv"]);
    await unmount(); forgetPlaces(); await mount();
    expect([view().look.kind, view().look.sets.table?.freeze, view().look.sets.table?.hide, desk().saved.of(desk().front as NonNullable<ReturnType<typeof desk>["front"]>).views.map((v) => v.name)]).toEqual(["board", 1, [{ col: "Site" }], ["Grouped"]]);
  });
});
