// @vitest-environment happy-dom
// AK9 in the Dashboard: a private widget in Presenting mode shows bars, not text, and its buttons are inert.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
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
