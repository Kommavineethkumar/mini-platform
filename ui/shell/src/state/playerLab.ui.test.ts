// @vitest-environment happy-dom
// The switch of Controls for what's playing lives in the Browser. The shell asks for it only once a tab makes a sound, follows it from
// then on, and loads the player with the first "on".
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { labRowId } from "../pages/settings/labsGroups";
import { BROWSER_APP, LABS, labNeeds } from "./labs";
import { ROW_IDS, SECTION_KEYWORDS } from "../pages/settings/search";
import { playerOn, resetPlayerLabForTest, wirePlayerLab } from "./playerLab";
import { sidebarEntries } from "./sidebar";
import { eventTaps } from "./store";

const startPlayer = vi.fn();
vi.mock("../frame/player/store", () => ({ startPlayer: () => startPlayer() }));
const settings = vi.spyOn(api, "settings");
const sound = (audible: boolean) => { sidebarEntries.value = [{ appId: BROWSER_APP, id: "t1", kind: "tab", title: "A", state: { audible } }] as never; };
const tell = (labsPlayer: boolean, appId: string = BROWSER_APP) => { for (const tap of eventTaps) tap({ type: "app.settings", at: 1, appId, settings: { labsPlayer } } as never); };
const settle = () => new Promise((r) => setTimeout(r, 20));

beforeEach(() => { settings.mockReset().mockResolvedValue({ labsPlayer: true }); startPlayer.mockReset(); sidebarEntries.value = []; });
afterEach(() => { resetPlayerLabForTest(); sidebarEntries.value = []; });

it("asks nothing until a tab sounds, then once", async () => {
  wirePlayerLab();
  sound(false);
  await settle();
  expect(settings).not.toHaveBeenCalled();
  sound(true); sound(false); sound(true);
  await settle();
  expect(settings).toHaveBeenCalledTimes(1);
  expect(playerOn.value).toBe(true);
  expect(startPlayer).toHaveBeenCalled();
});
it("off, nothing of the player loads; the switch is followed", async () => {
  settings.mockResolvedValue({});
  wirePlayerLab();
  sound(true);
  await settle();
  expect(playerOn.value).toBe(false);
  expect(startPlayer).not.toHaveBeenCalled();
  tell(true, "dev.acme.other");
  expect(playerOn.value).toBe(false);
  tell(true);
  expect(playerOn.value).toBe(true);
  tell(false);
  expect(playerOn.value).toBe(false);
});
it("is a Browser switch, off by default, and found in Settings", () => {
  const lab = LABS.find((l) => l.id === "player");
  if (!lab) throw new Error("no player lab");
  expect(lab).toMatchObject({ name: "Controls for what's playing", switch: { kind: "app", app: BROWSER_APP, key: "labsPlayer" } });
  expect(lab.defaultOn).toBeUndefined();
  expect(labNeeds(lab, new Set())).toBe("Browser");
  expect(SECTION_KEYWORDS.labs).toContain("Controls for what's playing");
  expect(ROW_IDS.labs?.["picture in picture"]).toBe(labRowId("player"));
});
