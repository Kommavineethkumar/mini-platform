// Asking Mini what the apps are called now: once, again when Mini says an app changed, and quietly when it may not ask.
import { afterEach, expect, test, vi } from "vitest";
import { appNameFromId, noteAppNames } from "@mini/types/appNames";
import { followAppNames } from "../src/appNamesNow";

const id = "me.asha.leads-0a1b2c", settled = () => new Promise((r) => setTimeout(r, 0));
afterEach(() => { noteAppNames([]); });

function host(answer: () => unknown) {
  let tell = () => {};
  const request = vi.fn(async () => answer());
  return { request, on: (_e: "apps.changed", fn: () => void) => { tell = fn; return () => { tell = () => {}; }; }, tell: () => tell() };
}

test("draws again only when a name is another one", async () => {
  let name = "Leads";
  const changed = vi.fn(), h = host(() => [{ id, name }]), stop = followAppNames(h, changed);
  await settled();
  expect(changed).toHaveBeenCalledTimes(1);
  h.tell(); await settled();
  expect(changed).toHaveBeenCalledTimes(1);
  name = "Customers"; h.tell(); h.tell(); await settled();
  expect(changed).toHaveBeenCalledTimes(2);
  expect(appNameFromId(id)).toBe("Customers");
  stop(); h.tell(); await settled();
  expect(h.request).toHaveBeenCalledTimes(4);
});

test("may not ask: the names stay as they are", async () => {
  const changed = vi.fn();
  followAppNames(host(() => { throw new Error("no"); }), changed);
  await settled();
  expect(changed).not.toHaveBeenCalled();
});
