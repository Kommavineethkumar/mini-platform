// @vitest-environment happy-dom
// The Tidy line's "how many tabs first" choice follows Settings made in another window: the host says so with
// settings.changed, and the sidebar reads the stored choice again (and ignores keys that are none of its business).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { wireSidebar } from "./sidebar";
import { eventTaps } from "./store";
import { TIDY_OFFER_MIN, tidyOfferMin } from "./tidyOffer";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const flush = () => new Promise((r) => setTimeout(r, 0));
const changed = (keys: string[]) => { for (const tap of [...eventTaps]) tap({ type: "settings.changed", keys } as never); };

beforeEach(() => { localStorage.clear(); tidyOfferMin.value = TIDY_OFFER_MIN; vi.mocked(api.coreSettings).mockResolvedValue({}); wireSidebar(); });
afterEach(() => { localStorage.clear(); tidyOfferMin.value = TIDY_OFFER_MIN; vi.mocked(api.saveCoreSettings).mockClear(); });

it("takes a new tidy choice made in another window", async () => {
  await flush();
  vi.mocked(api.coreSettings).mockResolvedValue({ "sidebar.tidyOfferMin": 30 });
  changed(["sidebar.tidyOfferMin"]);
  await flush();
  expect(tidyOfferMin.value).toBe(30);
  // Reading is never writing back.
  expect(api.saveCoreSettings).not.toHaveBeenCalled();
});

it("leaves the choice alone when some other setting changed", async () => {
  await flush();
  vi.mocked(api.coreSettings).mockClear();
  vi.mocked(api.coreSettings).mockResolvedValue({ "sidebar.tidyOfferMin": 30 });
  changed(["theme"]);
  await flush();
  expect(api.coreSettings).not.toHaveBeenCalled();
  expect(tidyOfferMin.value).toBe(TIDY_OFFER_MIN);
});
