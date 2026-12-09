// Labs: new ideas from the Mini design hub that are built but off until the person turns them on (Settings › Labs).
// Each lab has one switch. Shell-side labs are core settings (`labs.<id>`); a lab that lives inside an app (the Agent,
// the Browser) is that app's own manifest setting, so the app can read it without asking the shell. Every switch
// defaults to off, and a missing or malformed value reads as off.
import { signal } from "@preact/signals";
import { api } from "../api/client";
import { eventTaps, readSetting } from "./store";

export type LabId = "stain" | "hands" | "kin" | "point" | "paper" | "customs" | "touch" | "bar" | "journal";

export type LabSwitch =
  | { kind: "core"; key: string }
  | { kind: "app"; app: string; key: string };

export interface Lab {
  id: LabId;
  /** The name the design hub uses. */
  name: string;
  /** One sentence: what turning it on does. */
  sentence: string;
  /** Where to look once it is on. */
  where: string;
  switch: LabSwitch;
}

export const AGENT_APP = "dev.mini.agent";
export const BROWSER_APP = "dev.mini.browser";

/** In the order of the hub's final ranking (CRITIQUE.md §8.3). */
export const LABS: readonly Lab[] = [
  {
    id: "stain",
    name: "Stain",
    sentence: "Text the Agent read on a web page keeps a mark, and a request that would send that text somewhere says so before you answer it.",
    where: "Agent requests",
    switch: { kind: "app", app: AGENT_APP, key: "labsStain" },
  },
  {
    id: "hands",
    name: "Visible hands",
    sentence: "Press the Agent's cursor in the Browser to pause it, and see a short trail of where it just pointed.",
    where: "Browser, while the Agent works a page",
    switch: { kind: "app", app: BROWSER_APP, key: "labsHands" },
  },
  {
    id: "kin",
    name: "Kin",
    sentence: "Tabs remember the tab that opened them, so you can pull the thread and see where a page came from.",
    where: "Sidebar, Rooms layout",
    switch: { kind: "core", key: "labs.kin" },
  },
  {
    id: "point",
    name: "Change it by pointing",
    sentence: "Point at a part of Mini to see and change the settings that style it.",
    where: "Palette: \"Change it by pointing\"",
    switch: { kind: "core", key: "labs.point" },
  },
  {
    id: "paper",
    name: "Passing paper",
    sentence: "Lend, give or copy a pane to someone, see what crossed, and end a lend at any time.",
    where: "A pane's menu: \"Pass this pane\"",
    switch: { kind: "core", key: "labs.paper" },
  },
  {
    id: "customs",
    name: "Customs",
    sentence: "What the Agent remembers in one room stays in that room, so a run in another room cannot read it.",
    where: "Agent memory, in Rooms",
    switch: { kind: "core", key: "labs.customs" },
  },
  {
    id: "touch",
    name: "What it can touch",
    sentence: "Before you install an app, see a map of what it can reach, with anything sensitive lit in amber.",
    where: "Installing an app",
    switch: { kind: "core", key: "labs.touch" },
  },
  {
    id: "bar",
    name: "The bar knows the pane",
    sentence: "The command bar opens over the pane you are working in and lists that app's own commands first.",
    where: "Command bar (⌘K)",
    switch: { kind: "core", key: "labs.bar" },
  },
  {
    id: "journal",
    name: "Journal",
    sentence: "Mini drafts a short diary of your day from rooms, titles and times, on this device only. Each line can put that moment back, and drafts dissolve at midnight unless you keep them.",
    where: "Sidebar menu: Journal layout",
    switch: { kind: "core", key: "labs.journal" },
  },
];

export const labById = (id: LabId): Lab | undefined => LABS.find((l) => l.id === id);

/** A switch value as stored: only `true` is on. */
export const labOn = (v: unknown): boolean => v === true;

/** Shell-side lab switches, followed from core settings. */
export const labKin = signal(false);
export const labPoint = signal(false);
export const labPaper = signal(false);
export const labCustoms = signal(false);
export const labTouch = signal(false);
export const labBar = signal(false);
export const labJournal = signal(false);

const CORE_SIGNALS: Partial<Record<LabId, typeof labKin>> = { kin: labKin, point: labPoint, paper: labPaper, customs: labCustoms, touch: labTouch, bar: labBar, journal: labJournal };

/** Read every core lab switch from a core settings object. */
export function coreLabsFrom(settings: Record<string, unknown> | undefined): Partial<Record<LabId, boolean>> {
  const out: Partial<Record<LabId, boolean>> = {};
  for (const l of LABS) if (l.switch.kind === "core") out[l.id] = labOn(readSetting<unknown>(settings ?? {}, l.switch.key, false));
  return out;
}

function applyCore(settings: Record<string, unknown> | undefined): void {
  const vals = coreLabsFrom(settings);
  for (const [id, sig] of Object.entries(CORE_SIGNALS)) if (sig) sig.value = vals[id as LabId] === true;
}

let wired = false;
/** Follow the core lab switches. Idempotent. */
export function wireLabs(): void {
  if (wired) return;
  wired = true;
  const pull = async () => {
    try { applyCore((await api.coreSettings()) as Record<string, unknown>); }
    catch { /* offline or an older host: labs stay as they are (off at start) */ }
  };
  void pull();
  eventTaps.add((ev) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.some((k) => typeof k === "string" && (k === "labs" || k.startsWith("labs.")))) void pull();
  });
}

/** Read a lab's switch from the host. */
export async function readLab(lab: Lab): Promise<boolean> {
  if (lab.switch.kind === "core") return labOn(readSetting<unknown>((await api.coreSettings()) as Record<string, unknown>, lab.switch.key, false));
  return labOn((await api.settings(lab.switch.app))[lab.switch.key]);
}

/** Turn a lab on or off. Core labs also update their signal at once. */
export async function setLab(lab: Lab, on: boolean, saveCore: (key: string, value: unknown) => Promise<void>): Promise<void> {
  if (lab.switch.kind === "core") {
    await saveCore(lab.switch.key, on);
    const sig = CORE_SIGNALS[lab.id];
    if (sig) sig.value = on;
    return;
  }
  await api.saveSettings(lab.switch.app, { [lab.switch.key]: on });
}

/** Test hook: forget wiring and turn every shell lab off. */
export function resetLabsForTest(): void {
  wired = false;
  for (const sig of Object.values(CORE_SIGNALS)) if (sig) sig.value = false;
}
