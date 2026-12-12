// @vitest-environment happy-dom
// Labs: Stain, the memory sheet's "Addresses you allowed a send to" (ui/StainSent.tsx) says only what is true and keeps the
// keyboard's place. Keeping an address never skips a question Mini would ask (a washed send still goes to the host, which
// still asks), so the panel no longer says "Mini still asks before every send", which a Trust yes of several days makes
// untrue. Forget also takes back the washes pressed because of that address (controller `forgetStainSent`), so its name and
// the status line say so. After a Forget the focus goes to the next row's Forget, or the one before it after the last row,
// or the sheet's Close (else the heading) once nothing is left, never to <body>.
import { render } from "preact";
import { act } from "preact/test-utils";
import { Sheet } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Controller } from "../src/ui/controller";
import { StainSent, forgotSaid } from "../src/ui/StainSent";
import type { StainSentEntry } from "../src/ui/stainKnown";

const sent = (address: string, at: number, workspace = "ws"): StainSentEntry => ({ address, workspace, at: Date.now() - at });

/** A stand-in for the controller: only what the panel reads and calls. `forgot` records each Forget's argument. */
function fake(entries: StainSentEntry[]) {
  let list = [...entries];
  const forgot: (string | undefined)[] = [];
  const c = {
    mini: { settings: { labsStain: true }, context: { workspace: "ws" } },
    stainSentList: () => list,
    forgetStainSent: (address?: string) => {
      forgot.push(address);
      list = list.filter((e) => e.workspace !== "ws" || (address !== undefined && e.address !== address));
    },
  };
  return { c: c as unknown as Controller, forgot };
}

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
});

const A = sent("refunds@ferries.example", 1_000);
const B = sent("ops@ferries.example", 2_000);
const C = sent("desk@ferries.example", 3_000);

const rows = () => [...root.querySelectorAll<HTMLButtonElement>("ul.mem-list > li button")];
const forgetAll = () => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Forget all");
const forget = (i: number) => {
  const b = rows()[i];
  if (!b) throw new Error(`no row ${i}`);
  b.focus();
  return act(() => b.click());
};
const status = () => root.querySelector("[role='status']")?.textContent?.trim() ?? "";
const focused = () => document.activeElement;

describe("Addresses you allowed a send to (Labs: Stain)", () => {
  it("says keeping an address never skips a question, and that Forget takes back its washes", async () => {
    await act(() => render(<StainSent c={fake([A, B]).c} />, root));
    const text = root.textContent ?? "";
    expect(text).not.toContain("Mini still asks before every send");
    expect(text).toContain("Keeping an address here never skips a question Mini would ask.");
    expect(text).toContain("Forget one and the washes you pressed because of it are taken back too.");
    expect(rows().map((b) => b.getAttribute("aria-label"))).toEqual([
      "Forget refunds@ferries.example, and take back its washes",
      "Forget ops@ferries.example, and take back its washes",
    ]);
    expect(rows().every((b) => b.type === "button")).toBe(true);
    const all = forgetAll();
    expect(all?.getAttribute("aria-label")).toBe("Forget all, and take back their washes");
    expect(all?.getAttribute("aria-label")).toContain(all?.textContent?.trim() ?? "?");
    expect(status()).toBe("");
  });

  it("a middle row: the next row's Forget takes the focus, and the status line says what went and how many are left", async () => {
    const f = fake([A, B, C]);
    await act(() => render(<StainSent c={f.c} />, root));
    await forget(1);
    expect(f.forgot).toEqual(["ops@ferries.example"]);
    expect(rows()).toHaveLength(2);
    expect(focused()).toBe(rows()[1]);
    expect(focused()?.getAttribute("aria-label")).toContain("desk@ferries.example");
    expect(status()).toBe("Forgot ops@ferries.example. Any wash you pressed because of it is taken back too. 2 are still kept.");
  });

  it("the last row: the row before it takes the focus", async () => {
    await act(() => render(<StainSent c={fake([A, B, C]).c} />, root));
    await forget(2);
    expect(rows()).toHaveLength(2);
    expect(focused()).toBe(rows()[1]);
    expect(focused()?.getAttribute("aria-label")).toContain("ops@ferries.example");
    expect(status()).toContain("2 are still kept.");
  });

  it("one row left: after it goes, the heading and the status line stay, and the heading takes the focus", async () => {
    await act(() => render(<StainSent c={fake([A]).c} />, root));
    await forget(0);
    expect(rows()).toHaveLength(0);
    expect(forgetAll()).toBeUndefined();
    const head = root.querySelector<HTMLElement>(".menu-head");
    expect(head?.textContent).toBe("Addresses you allowed a send to");
    expect(focused()).toBe(head);
    expect(focused()).not.toBe(document.body);
    expect(status()).toBe("Forgot refunds@ferries.example. Any wash you pressed because of it is taken back too. None is kept now.");
  });

  it("Forget all: every address goes, the status line says their washes went too, and the sheet's Close takes the focus", async () => {
    const f = fake([A, B, C]);
    await act(() =>
      render(
        <Sheet title="Memory" onClose={() => {}}>
          <StainSent c={f.c} />
        </Sheet>,
        root,
      ),
    );
    const all = forgetAll();
    if (!all) throw new Error("no Forget all");
    all.focus();
    await act(() => all.click());
    expect(f.forgot).toEqual([undefined]);
    expect(rows()).toHaveLength(0);
    expect(status()).toBe("Forgot every address here. Any wash you pressed because of them is taken back too.");
    const close = document.querySelector<HTMLButtonElement>(".mini-sheet .dh button[aria-label='Close']");
    expect(focused()).toBe(close ?? root.querySelector(".menu-head"));
    expect(focused()).not.toBe(document.body);
  });

  it("an address in another workspace is not listed, and the count after a Forget counts only this one", async () => {
    await act(() => render(<StainSent c={fake([A, B, sent("x@elsewhere.example", 1, "other")]).c} />, root));
    expect(rows()).toHaveLength(2);
    await forget(0);
    expect(status()).toContain("1 is still kept.");
  });

  it("the status words", () => {
    expect(forgotSaid("a@b.example", 0)).toBe("Forgot a@b.example. Any wash you pressed because of it is taken back too. None is kept now.");
    expect(forgotSaid("a@b.example", 1)).toBe("Forgot a@b.example. Any wash you pressed because of it is taken back too. 1 is still kept.");
    expect(forgotSaid(undefined, 0)).toBe("Forgot every address here. Any wash you pressed because of them is taken back too.");
  });
});
