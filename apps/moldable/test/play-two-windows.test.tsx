// @vitest-environment happy-dom
// Play open in two windows over one storage.
import { afterEach, describe, expect, it } from "vitest";
import { act } from "preact/test-utils";
import type { Services } from "../src/services";
import { Playground } from "../src/ui/Playground";
import { click, fakeServices, mount, must, settle } from "./ui-helpers";

const none = () => {};
const drawn: { unmount(): void }[] = [];
afterEach(() => { for (const d of drawn.splice(0)) d.unmount(); });
async function play(services: Services) {
  const ui = mount(<Playground services={services} inspect={none} openInPlay={none} openSpotter={none} incoming={null} announce={none} onOpenSurface={none} />);
  drawn.push(ui);
  await settle();
  const type = (v: string) => act(() => { const el = must(ui.q("textarea")) as HTMLTextAreaElement; el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
  const run = async (v: string) => { await type(v); click(ui.byText("button", "Run")); await settle(); };
  return { ui, type, run };
}

describe("Play in two windows", () => {
  it("the scripts run in each stay in the list of earlier ones", async () => {
    const { services, store } = fakeServices();
    store.data.set("play:history", ["0"]);
    const a = await play(services), b = await play({ ...fakeServices().services, store });
    await a.run("1 + 1");
    await b.run("2 + 2");
    await a.run("3 + 3");
    expect(store.data.get("play:history")).toEqual(["3 + 3", "2 + 2", "1 + 1", "0"]);
  });

  it("a list that cannot be read now is not written over", async () => {
    const { services, store } = fakeServices(), get = store.get;
    store.data.set("play:history", ["kept"]);
    store.get = async (k) => { if (k === "play:history") throw new Error("busy"); return get(k); };
    const a = await play(services);
    await a.run("1 + 1");
    expect(store.data.get("play:history")).toEqual(["kept"]);
  });
});
