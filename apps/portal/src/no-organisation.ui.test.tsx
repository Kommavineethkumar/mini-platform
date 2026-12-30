// @vitest-environment happy-dom
// The Portal with no organisation: what one is for, and the two ways on.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";

const openView = vi.hoisted(() => vi.fn());
const handle = vi.hoisted(() => vi.fn((_action: string, _fn: () => unknown) => () => {}));
vi.mock("@mini/sdk", async (actual) => ({ ...(await actual<object>()), mini: { handle, on: () => () => {}, ui: { openView } } }));
const { NoOrganisation } = await import("./app");

const root = document.createElement("div");
afterEach(async () => { await act(() => render(null, root)); root.remove(); openView.mockReset(); });
const press = (name: string) => act(() => { [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name)?.click(); });

it("goes straight to the form for a link, and shows how to make one only when asked", async () => {
  document.body.append(root);
  await act(() => render(<NoOrganisation />, root));
  expect([...root.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(["Join with a link", "Make one for your team"]);
  expect(root.textContent).not.toContain("--listen");
  await press("Join with a link");
  expect(openView).toHaveBeenCalledWith({ app: "core", view: "settings", params: { section: "accounts", join: "invite", n: expect.any(Number) } });
  await press("Make one for your team");
  expect(root.querySelector("code")?.textContent).toContain("mini portal");
  expect(root.textContent).toContain("It prints a link");
});

it("tells an agent that asks for the Portal what is missing, not that the Portal is broken", async () => {
  await act(() => render(<NoOrganisation />, root));
  const open = handle.mock.calls.find(([action]) => action === "portal.open.v1")?.[1];
  let said: unknown;
  try { open?.(); } catch (e) { said = e; }
  expect(said).toMatchObject({ code: "conflict", message: expect.stringContaining("Join an organisation") });
});
