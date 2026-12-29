import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { lazyModule } from "./lazy";

let host: HTMLElement;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); });
afterEach(() => { render(null, host); host.remove(); });

const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

/** A dialog-like component: it counts its mounts and holds what the person typed. */
function fixture() {
  const seen = { mounts: 0 };
  function Field({ label }: { label: string }) {
    const [text, setText] = useState(() => { seen.mounts += 1; return ""; });
    return <input aria-label={label} value={text} onInput={(e) => setText((e.target as HTMLInputElement).value)} />;
  }
  return { seen, Field };
}

/** The field under test; fails the test when it is not on the page. */
const field = (): HTMLInputElement => {
  const input = host.querySelector("input");
  if (!input) throw new Error("the field is not on the page");
  return input;
};

const type = async (text: string) => {
  const input = field();
  await act(async () => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
};

describe("lazyModule", () => {
  it("keeps the component and its state when the parent renders again after the chunk loaded", async () => {
    const { seen, Field } = fixture();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const Lazy = lazyModule(() => gate.then(() => Field));
    let rerender!: () => void;
    function Parent() {
      const [n, setN] = useState(0);
      rerender = () => setN(n + 1);
      return <div data-n={n}><Lazy label="Invite code" /></div>;
    }

    // first open: the chunk is still loading, so nothing is shown yet
    await act(async () => { render(<Parent />, host); });
    expect(host.querySelector("input")).toBeNull();
    release();
    await settle();
    expect(seen.mounts).toBe(1);

    await type("walkthrough:abc/u-asha");
    const before = host.querySelector("input");

    // anything that re-renders the parent (a page event, a progress tick) must leave the open dialog alone
    await act(async () => { rerender(); });
    await settle();
    expect(seen.mounts).toBe(1);
    expect(host.querySelector("input")).toBe(before);
    expect(field().value).toBe("walkthrough:abc/u-asha");
    expect(host.querySelectorAll("input")).toHaveLength(1);
  });

  it("renders at once on a later open, and keeps that one through re-renders too", async () => {
    const { seen, Field } = fixture();
    const Lazy = lazyModule(async () => Field);
    let setOpen!: (open: boolean) => void;
    let rerender!: () => void;
    function Parent() {
      const [open, set] = useState(true);
      const [n, setN] = useState(0);
      setOpen = set;
      rerender = () => setN(n + 1);
      return <div data-n={n}>{open && <Lazy label="Invite code" />}</div>;
    }

    await act(async () => { render(<Parent />, host); });
    await settle();
    expect(seen.mounts).toBe(1);
    await act(async () => { setOpen(false); });
    expect(host.querySelector("input")).toBeNull();

    // second open: the chunk is already here, so the component is there in the same render
    await act(async () => { setOpen(true); });
    expect(host.querySelector("input")).not.toBeNull();
    expect(seen.mounts).toBe(2);
    await type("second");
    await act(async () => { rerender(); });
    await settle();
    expect(seen.mounts).toBe(2);
    expect(field().value).toBe("second");
  });
});

it("says so when its code cannot be read, and tries again", async () => {
  let broken = true;
  const Late = lazyModule<object>(async () => { if (broken) throw new Error("gone"); return () => <p>Here now</p>; });
  const root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(<><b>The rest</b><Late /></>, root); await new Promise((r) => setTimeout(r, 5)); });
  expect(root.textContent).toContain("The rest");
  expect(root.querySelector('[role="alert"]')?.textContent).toContain("could not be opened");
  broken = false;
  await act(async () => { root.querySelector("button")?.click(); });
  await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
  expect(root.textContent).toBe("The restHere now");
  await act(() => render(null, root));
  root.remove();
});
