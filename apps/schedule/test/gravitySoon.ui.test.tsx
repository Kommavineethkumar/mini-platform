// @vitest-environment happy-dom
// Gravity (labs): Schedule keeps the shell told about the events on now or soon while the lab is on, says nothing with it
// off, and takes it back when the lab goes off or the view goes away.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GRAVITY_SOON, gravityLab, useGravitySoon } from "../src/gravitySoon";
import type { Stored } from "../src/model";

const at = (hour: number, minute = 0) => new Date(2026, 11, 9, hour, minute).getTime();
const me = { id: "u1", name: "Vin" };
const review: Stored = { id: "b", private: false, readOnly: false, value: { title: "Review", kind: "review", start: at(15), end: at(15, 30), host: me, attendees: [], notes: "https://elastic.co/guide/bulk" } };

let root: HTMLElement;
let got: { type: string; events: { id: string }[] }[];
const post = (m: { type: string; events: { id: string }[] }) => { got.push(m); };
function View({ stored, now }: { stored: Stored[]; now: number }) { useGravitySoon(stored, now, post); return null; }

beforeEach(() => { got = []; gravityLab.set(false); root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); gravityLab.set(false); });

describe("useGravitySoon", () => {
  it("says nothing while the lab is off", () => {
    act(() => render(<View stored={[review]} now={at(14, 55)} />, root));
    expect(got).toEqual([]);
  });

  it("tells the event once the lab is on and as time passes, and nothing once it is over", () => {
    act(() => render(<View stored={[review]} now={at(14, 30)} />, root));
    act(() => gravityLab.set(true));
    expect(got).toEqual([]);
    act(() => render(<View stored={[review]} now={at(14, 50)} />, root));
    expect(got.map((m) => [m.type, m.events.map((e) => e.id)])).toEqual([[GRAVITY_SOON, ["b"]]]);
    act(() => render(<View stored={[review]} now={at(15, 30)} />, root));
    expect(got.at(-1)?.events).toEqual([]);
  });

  it("takes it back when the lab goes off or the view goes away", () => {
    gravityLab.set(true);
    act(() => render(<View stored={[review]} now={at(14, 55)} />, root));
    expect(got.at(-1)?.events.length).toBe(1);
    act(() => gravityLab.set(false));
    expect(got.at(-1)?.events).toEqual([]);
    act(() => gravityLab.set(true));
    expect(got.at(-1)?.events.length).toBe(1);
    act(() => render(null, root));
    expect(got.at(-1)?.events).toEqual([]);
  });
});
