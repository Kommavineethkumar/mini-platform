// @vitest-environment happy-dom
// Bot Studio with the keyboard alone: a trigger that is deleted hands the keyboard to the next one, the last to the button
// that adds one.
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { studioHarness } from "./studioHarness";

const h = studioHarness();
const trigger = (id: string, label: string) => ({ id, kind: "event" as const, label, enabled: true, eventTopic: `${id}.done` });

it("deleting triggers one after another keeps the keyboard on the list, then on Add trigger", async () => {
  const { c, scout } = await h.setup();
  await c.saveBotTriggers(scout, [trigger("a", "Deploys"), trigger("b", "Alerts")]);
  await h.open(c, scout, "triggers");
  const panel = () => h.panel("triggers");
  const remove = async (label: string) => {
    const b = h.field<HTMLElement>(`Delete trigger: ${label}`, panel());
    await act(async () => { b.focus(); });
    await h.click(b);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  };
  await remove("Deploys");
  expect(document.activeElement?.closest(".bs-trigger-card")?.textContent).toContain("Alerts");
  await remove("Alerts");
  expect(document.activeElement?.textContent).toContain("Add trigger");
});
