// @vitest-environment happy-dom
// AK9 in the Dashboard: a private widget in Presenting mode shows bars, not text, and its buttons are inert.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act as flush } from "preact/test-utils";
import { redactWidgetOutput } from "@mini/types/redaction";
import type { AudienceContext } from "@mini/types";

let aud: AudienceContext = {};
vi.mock("@mini/sdk", () => ({
  mini: {
    get audience() { return aud; },
    redactWidget: (d: unknown, p: string | undefined, surface = "dashboard") => redactWidgetOutput(d, p, { ...aud, surface: surface as never }),
    on: () => () => {},
  },
}));

const { AudienceView, audience } = await import("../src/ui/Redacted");
const { normalizeWidgetData } = await import("../src/core/data");
const { tileView } = await import("../src/ui/Grid");

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

const data = normalizeWidgetData({ kind: "list", items: [{ title: "Dentist 3pm", private: true, action: { id: "x.y", label: "Cancel" } }, { title: "Team standup", private: false }] });
const act = { open: vi.fn(), run: vi.fn(async () => true) };
const draw = (privacy: string | undefined) => { audience.value = aud; render(<AudienceView data={data} privacy={privacy} act={act} />, root); return root.textContent ?? ""; };

describe("dashboard audience view", () => {
  it("shows everything to the person at the unlocked shell", () => {
    aud = {};
    expect(draw("private")).toContain("Dentist 3pm");
  });
  it("presenting: private text is replaced by a bar, unmarked-public items stay, buttons are gone", () => {
    aud = { presenting: true };
    const t = draw("private");
    expect(t).not.toContain("Dentist");
    expect(t).toContain("Team standup");
    expect(root.querySelector("button")).toBeNull();
  });
  it("presenting: a secret widget shows only its glance (nothing if it has none)", () => {
    aud = { presenting: true };
    expect(draw("secret")).not.toContain("Dentist");
  });
  it("a public widget is untouched while presenting", () => {
    aud = { presenting: true };
    expect(draw("public")).toContain("Dentist 3pm");
  });
});

// A tile the audience may see in full is composed by the card itself and never mounts AudienceView, so the card has to follow the
// audience on its own: switching Presenting on must redraw a tile that was showing private text.
describe("dashboard tile", () => {
  const store = { decl: () => ({ privacy: "private" }), refresh: () => {}, takenText: () => undefined } as never;
  const inst = { id: "t1", size: "m", ref: { t: "app", app: "dev.mini.notes", widget: "pinned" } } as never;
  const st = { status: "ok", data } as never;
  function Tile() {
    const v = tileView(store, inst, st, act);
    return <div>{v.data ? (v.data.items ?? []).map((i) => i.title).join(" ") : v.body}</div>;
  }
  it("redraws without its private text when Presenting is switched on", async () => {
    aud = {};
    audience.value = aud;
    await flush(() => render(<Tile />, root));
    expect(root.textContent).toContain("Dentist 3pm");
    await flush(() => { aud = { presenting: true }; audience.value = aud; });
    expect(root.textContent).not.toContain("Dentist");
    expect(root.textContent).toContain("Team standup");
  });
});
