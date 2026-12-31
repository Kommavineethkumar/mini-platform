// @vitest-environment happy-dom
// "Record more" in the library: from a row's menu, from an open recording, and from the line that says Mini closed in the middle of it.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ errors: [] as string[] }));
vi.mock("@mini/sdk", async (load) => ({ ...(await load<object>()), mini: { context: {}, on: () => () => {}, ui: { toast: () => {}, toastError: (s: string) => h.errors.push(s), openView: () => {} },
  collab: { teamScope: () => ({ role: "member", capabilities: { canWrite: true } }) } } }));
import { DEFAULTS } from "../src/core/settings";
import type { Library } from "../src/recordings/library";
import { ADD_MS, MAX_MS, type Recording } from "../src/recordings/model";
import { type Open, RecordingsPage } from "../src/recordings/Recordings";
import { IDLE, type RecState } from "../src/recordings/service";
import type { Recordings } from "../src/recordings/useRecordings";
import type { VoiceView } from "../src/ui/useVoice";

const part = { ms: 20_000, mime: "audio/webm", size: 10, levels: "z", text: "done" as const };
const rec = (o: Partial<Recording> = {}): Recording => ({ id: "standup1", at: Date.now() - 60_000, title: "Standup", parts: [part], marks: [], live: false, cut: false, gone: 0, problem: "", ms: 20_000, size: 10, ...o });
const host = document.createElement("div");
document.body.append(host);
afterEach(async () => { await act(async () => { render(null, host); }); h.errors.length = 0; });

/** The page as Voice draws it, with a session that answers `start` as service.ts does. */
async function page(list: Recording[], o: { open?: Open; now?: Partial<RecState>; answers?: boolean; refuses?: string; /** What the session answers to Finish. */ stops?: Partial<RecState>; speech?: object[] } = {}) {
  const asked: unknown[][] = [];
  const Page = () => {
    const [open, setOpen] = useState<Open | null>(o.open ?? null), [now, setNow] = useState<RecState>({ ...IDLE, ...o.now });
    const r = { list, transcripts: new Map(), library: {} as Library, read: "ready", now, gone: null, ask: async (...a: string[]) => {
      asked.push(a);
      if (o.answers === false) return false;
      if (a[0] === "start") setNow(o.refuses ? { ...IDLE, problem: o.refuses } : { ...IDLE, phase: "recording", id: a[1] ?? "", ms: 20_000, more: !!a[1] });
      if (a[0] === "stop") { const s = { ...IDLE, ...o.stops }; setNow(s); return s; }
      return true;
    } } as unknown as Recordings;
    return <RecordingsPage v={{ status: { state: "up" }, recording: { current: undefined } } as unknown as VoiceView} host={{ speech: async () => ({ listeners: o.speech ?? [], speakers: [] }) } as never} cfg={DEFAULTS} rec={r} open={open} onOpen={setOpen} />;
  };
  await act(async () => { render(<Page />, host); });
  return asked;
}
const click = async (el: Element | null | undefined) => { if (!el) throw new Error("not there"); await act(async () => { (el as HTMLElement).click(); }); await act(async () => { await Promise.resolve(); }); };
const item = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((x) => x.textContent?.startsWith(text));
const row = async () => { await click(host.querySelector('[aria-label="More for “Standup”"]')); return item("Record more"); };

it("goes on with that recording from its menu in the list, with the keyboard on the recorder", async () => {
  const asked = await page([rec()]);
  await click(await row());
  expect(asked).toEqual([["start", "standup1"]]);
  expect(host.querySelector(".rc-on")?.textContent).toContain("Added to “Standup”");
  expect(document.activeElement?.textContent).toContain("Pause");
});

it("goes on from an open recording that Mini closed in the middle of, where the recorder is", async () => {
  const asked = await page([rec({ cut: true })], { open: { id: "standup1" } });
  await click([...host.querySelectorAll(".rc-notes button")].find((b) => b.textContent === "Record more"));
  expect(asked).toEqual([["start", "standup1"]]);
  expect([!!host.querySelector(".rc-one"), !!host.querySelector(".rc-on")]).toEqual([false, true]);
});

it("is offered in the menu of an open recording, and waits while another one is recorded", async () => {
  await page([rec({ cut: true })], { open: { id: "standup1" }, now: { phase: "recording", id: "another1" } });
  await click(host.querySelector('[aria-label="More"]'));
  expect(item("Record more")?.disabled).toBe(true);
  expect(item("Record more")?.textContent).toContain("Finish the recording that is going on first");
  expect([...host.querySelectorAll<HTMLButtonElement>(".rc-notes button")].map((b) => [b.textContent, b.disabled])).toEqual([["Record more", true]]);
});

it("says why at two hours, and is not there once a day has passed, when the beginning would go before the rest", async () => {
  await page([rec({ ms: MAX_MS })]);
  const full = await row();
  expect([full?.disabled, full?.textContent?.includes("two hours")]).toEqual([true, true]);
  await act(async () => { render(null, host); });
  const old = rec({ at: Date.now() - ADD_MS, cut: true });
  await page([old]);
  expect(await row()).toBeUndefined();
  expect(item("Rename…")).toBeDefined();
  await act(async () => { render(null, host); });
  await page([old], { open: { id: "standup1" } });
  expect(host.querySelector(".rc-notes")?.textContent).toContain("Mini closed while this was being recorded");
  expect(host.querySelector(".rc-notes button")).toBeNull();
});

it("shows why it did not begin, and says so when Voice does not answer", async () => {
  await page([rec()], { refuses: "Some of the sound of that recording is deleted already. Start a new one." });
  await click(await row());
  expect(host.querySelector(".rc-record")?.textContent).toContain("deleted already");
  await act(async () => { render(null, host); });
  await page([rec()], { answers: false });
  await click(await row());
  expect(h.errors).toEqual(["Voice did not answer. Try again in a moment."]);
});

it("keeps what is wrong under the button of the first recording, not beside it past the edge of the card", () => {
  const css = readFileSync(resolve(__dirname, "../src/recordings/recordings.css"), "utf8");
  const rule = (of: string) => css.split("\n").find((l) => l.startsWith(`${of} {`)) ?? "";
  expect(rule(".voice .rc-record[data-first-one]")).toContain("flex-flow: column;");
  expect(rule(".voice .rc-record[data-first-one] .rc-wide")).toContain("flex: none;");
});

it("Finish opens the recording, and stays in the list to say so when some of it was lost or nothing was recorded", async () => {
  const press = async () => click([...host.querySelectorAll("button")].find((b) => b.textContent === "Finish"));
  await page([rec()], { now: { phase: "recording", id: "standup1" }, stops: {} });
  await press();
  expect(host.querySelector(".rc-one")).not.toBeNull();
  await act(async () => { render(null, host); });
  await page([rec()], { now: { phase: "recording", id: "standup1" }, stops: { why: "store", problem: "Mini could not keep the end of this recording." } });
  await press();
  expect(host.querySelector(".rc-one")).toBeNull();
  expect(host.textContent).toContain("Mini could not keep the end of this recording.");
  await act(async () => { render(null, host); });
  await page([], { now: { phase: "recording", id: "nothing1" }, stops: { why: "mic", problem: "Nothing was recorded." } });
  await press();
  expect(host.textContent).toContain("Nothing was recorded.");
  expect(host.textContent).not.toContain("no longer kept");
});

it("writes down every recording that waits for it with one press, and says what is missing while nothing can", async () => {
  const todo = { ...part, text: "todo" as const }, list = [rec(), rec({ id: "standup2", title: "Two", parts: [todo] }), rec({ id: "standup3", title: "Three", parts: [{ ...part, text: "failed" }] })];
  const asked = await page(list);
  const line = () => host.querySelector(".un-said");
  expect(line()?.textContent).toContain("2 recordings are not written down yet. That needs a speech model. Open Models");
  await act(async () => { render(null, host); });
  const again = await page(list, { speech: [{ id: "on-device", kind: "local_speech", model: "small", auto: true }] });
  expect(asked).toEqual([]);
  await click(line()?.querySelector("button"));
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  expect(again).toEqual([["write", "standup2"], ["write", "standup3"]]);
  await act(async () => { render(null, host); });
  await page([list[0], list[1]] as Recording[]);
  expect(line()).toBeNull();
});
