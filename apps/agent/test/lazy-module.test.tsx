// @vitest-environment happy-dom
// A view whose code comes later keeps what the person did in it when the page around it draws again.
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { lazyModule } from "../src/ui/lazy";

it("stays the same view once its code has come", async () => {
  let come: () => void = () => {};
  const Pick = ({ name }: { name: string }) => { const [n, setN] = useState(0); return <button type="button" onClick={() => setN(n + 1)}>{name} {n}</button>; };
  const Late = lazyModule<{ name: string }>(() => new Promise((done) => { come = () => done(Pick); }));
  const root = document.body.appendChild(document.createElement("div"));
  await act(() => render(<Late name="a" />, root));
  expect(root.textContent).toBe("");
  await act(async () => { come(); await new Promise((r) => setTimeout(r, 5)); });
  await act(() => root.querySelector("button")?.click());
  expect(root.textContent).toBe("a 1");
  await act(() => render(<Late name="b" />, root));
  expect(root.textContent).toBe("b 1");
  // Shown again later, it is there at once.
  await act(() => render(null, root));
  await act(() => render(<Late name="c" />, root));
  expect(root.textContent).toBe("c 0");
  root.remove();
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
