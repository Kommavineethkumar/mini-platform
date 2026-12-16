// @vitest-environment happy-dom
// Single sign-on keeps the two endpoints most providers publish for themselves under "More sign-in options": closed
// while they are empty, open by itself when one is set, and the section's save is not a second primary on the page.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { forgetFolds } from "./fold";
import { SsoSection } from "./sections/Governance";
import type { SsoConfig } from "./types";

const fixture = vi.hoisted(() => ({ cfg: null as SsoConfig | null }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: { kv: { get: async () => undefined, set: async () => {} } } }));
vi.mock("./session", () => ({ useSession: () => ({ account: "fixture-account", me: { user: { id: "fixture-user" } }, org: { id: "org:o1", name: "Org" }, role: "owner" }) }));
vi.mock("./portal", () => ({ sso: async () => fixture.cfg, putSso: vi.fn() }));

const base: SsoConfig = { enabled: false, issuer: "https://login.example.com", authorizationEndpoint: "", tokenEndpoint: "", clientId: "mini", clientSecretSet: true, defaultRole: "member", jitProvisioning: false };
const root = document.createElement("div");
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const fold = () => [...root.querySelectorAll<HTMLButtonElement>(".mini-disc-head")].find((b) => b.textContent?.includes("More sign-in options"));
const labels = () => [...root.querySelectorAll("label")].map((l) => l.textContent?.trim() ?? "");

beforeEach(() => { forgetFolds(); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); fixture.cfg = null; });

it("keeps the endpoints in a closed fold while they are empty, with no primary save", async () => {
  fixture.cfg = { ...base };
  await act(() => render(<SsoSection editable />, root));
  await flush();
  expect(fold()?.getAttribute("aria-expanded")).toBe("false");
  // Nothing is removed: the fields stay mounted inside the fold.
  expect(labels().some((l) => l.includes("Authorization endpoint"))).toBe(true);
  expect(labels().some((l) => l.includes("Token endpoint"))).toBe(true);
  expect(root.textContent).toContain("Single sign-on");
  expect(root.textContent).not.toContain("OIDC");
  const save = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Save single sign-on");
  expect(save).toBeTruthy();
  expect(save?.classList.contains("primary")).toBe(false);
  await act(() => { fold()?.click(); });
  expect(fold()?.getAttribute("aria-expanded")).toBe("true");
});

it("opens the fold by itself when an endpoint is set", async () => {
  fixture.cfg = { ...base, tokenEndpoint: "https://login.example.com/token" };
  await act(() => render(<SsoSection editable />, root));
  await flush();
  expect(fold()?.getAttribute("aria-expanded")).toBe("true");
});
