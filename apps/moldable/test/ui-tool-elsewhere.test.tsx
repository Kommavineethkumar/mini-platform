// @vitest-environment happy-dom
// The script of a view that is open here while another window, or an agent, changes that view.
import { expect, it } from "vitest";
import { act } from "preact/test-utils";
import { Tools } from "../src/ui/Tools";
import { click, fakeServices, mount, must, settle } from "./ui-helpers";

const src = (says: string) => `defineView({ title: "Count", when: () => true, build: () => text("${says}") })`;
async function open() {
  const { services } = fakeServices(), none = () => {};
  await services.session.saveTool({ id: "count", title: "Count", source: src("old"), enabled: true });
  const ui = mount(<Tools services={services} inspect={none} openInPlay={none} openSpotter={none} />);
  await settle();
  const code = () => must(ui.q(".sf-tool-edit textarea")) as HTMLTextAreaElement, name = () => must(ui.q(".sf-tool-edit .sf-toolbar input")) as HTMLInputElement;
  const type = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
  const elsewhere = async (title: string, says: string) => { await act(() => services.session.adoptTool("count", { id: "count", title, source: src(says), enabled: true })); await settle(); };
  const save = () => must(ui.byText("button", "Save")) as HTMLButtonElement;
  return { ui, services, code, name, type, elsewhere, save };
}

it("shows the newer script, with nothing to save", async () => {
  const t = await open();
  await t.elsewhere("Count all", "new");
  expect(t.code().value).toBe(src("new"));
  expect(t.name().value).toBe("Count all");
  expect(t.save().disabled).toBe(true);
  t.ui.unmount();
});

it("keeps what is being typed here, and saves only that over the newer view", async () => {
  const t = await open();
  await t.type(t.name(), "My count");
  await t.elsewhere("Count", "new");
  expect(t.name().value).toBe("My count");
  expect(t.code().value).toBe(src("new"));
  click(t.save());
  await settle();
  expect(t.services.session.listTools()[0]).toMatchObject({ title: "My count", source: src("new") });
  t.ui.unmount();
});
