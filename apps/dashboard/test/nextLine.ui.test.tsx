// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WidgetData } from "../src/core/types";
import { audience } from "../src/ui/Redacted";
import { button, decl, labHost, mountLab, press, settle } from "./labKit";

const root = document.createElement("div");
const T0 = new Date(2026, 0, 5, 9, 0).getTime();
const SCHEDULE = decl("dev.mini.schedule", "next");
const greeting = { id: "g", ref: { t: "builtin" as const, id: "greeting" }, size: "xl" as const };
const day = (o: Partial<WidgetData> = {}): WidgetData => ({ kind: "timeline", updatedAt: T0, items: [{ id: "e1", title: "Design review", time: T0 + 35 * 60_000, open: { app: "dev.mini.schedule", view: "main", params: { eventId: "e1" } } }], ...o });
const line = () => root.querySelector(".g-next");

beforeEach(() => { document.body.append(root); vi.spyOn(Date, "now").mockReturnValue(T0); });
afterEach(() => { render(null, root); root.remove(); audience.value = {}; vi.restoreAllMocks(); });

describe("the greeting says what is next", () => {
  it("one line with the event, its time and how long until then; a press opens that event", async () => {
    const host = labHost([SCHEDULE]);
    host.data["dev.mini.schedule/next"] = day();
    await mountLab(root, { host, items: [greeting] });
    expect(line()?.textContent).toMatch(/^Next: Design review, 9:35\sAM, in 35 min$/);
    await press(/^Next: Design review/);
    expect(host.opened).toEqual([{ app: "dev.mini.schedule", view: "main", params: { eventId: "e1" } }]);
  });

  it("reads again when the Dashboard is looked at after a while", async () => {
    const host = labHost([SCHEDULE]);
    host.data["dev.mini.schedule/next"] = day();
    const { store } = await mountLab(root, { host, items: [greeting] });
    host.data["dev.mini.schedule/next"] = day({ updatedAt: T0 + 3_600_000, items: [{ id: "e2", title: "Call with Priya", time: T0 + 7_200_000 }] });
    vi.mocked(Date.now).mockReturnValue(T0 + 3_600_000);
    await act(async () => { store.minute.value = T0 + 3_600_000; });
    await settle();
    expect(line()?.textContent).toMatch(/^Next: Call with Priya, 11:00\sAM, in 1 h$/);
  });

  it("joins a call from here once Schedule offers it", async () => {
    const ran: unknown[] = [], host = labHost([SCHEDULE], { async invokePerson(id, input) { ran.push([id, input]); return {}; } });
    host.data["dev.mini.schedule/next"] = day({ actions: [{ id: "schedule.event.join.v1", label: "Join", input: { id: "e1" } }] });
    await mountLab(root, { host, items: [greeting] });
    await press("Join: Design review");
    expect(ran).toEqual([["schedule.event.join.v1", { id: "e1" }]]);
  });

  it("no line without Schedule, when it fails, with nothing more today, or beside the tile that says it", async () => {
    await mountLab(root, { host: labHost([]), items: [greeting] });
    expect(line()).toBeNull();
    render(null, root);
    await mountLab(root, { host: labHost([SCHEDULE], { async widgetRead() { throw new Error("off"); } }), items: [greeting] });
    expect(line()).toBeNull();
    expect(button("Send to the Agent")).toBeTruthy();
    render(null, root);
    const host = labHost([SCHEDULE]);
    host.data["dev.mini.schedule/next"] = { kind: "empty", empty: { text: "Nothing coming up." } };
    await mountLab(root, { host, items: [greeting] });
    expect(line()).toBeNull();
    render(null, root);
    host.data["dev.mini.schedule/next"] = day();
    await mountLab(root, { host, items: [greeting, { id: "s", ref: { t: "app", app: "dev.mini.schedule", widget: "next" }, size: "m" }] });
    expect(line()).toBeNull();
  });

  it("goes while someone else may be looking", async () => {
    const host = labHost([SCHEDULE]);
    host.data["dev.mini.schedule/next"] = day();
    await mountLab(root, { host, items: [greeting] });
    const { mini } = await import("@mini/sdk");
    vi.spyOn(mini, "redactWidget").mockReturnValue({ level: "glance", interactive: false } as never);
    await act(async () => { audience.value = { presenting: true } as never; });
    expect(line()).toBeNull();
  });
});
