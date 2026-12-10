// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { useSaveCopy, type ReadAll } from "../src/view/useSaveCopy";

it.each(["read succeeds", "read fails"] as const)("leaves the old copy silent when a replaced Reader document finishes: %s", async action => {
  let resolve!: (bytes: Uint8Array) => void;
  let reject!: (error: Error) => void;
  const pending = new Promise<Uint8Array>((ok, no) => { resolve = ok; reject = no; });
  const original = vi.fn<ReadAll>().mockReturnValue(pending);
  const bytes = new Uint8Array([37, 80, 68, 70]);
  const replacement = vi.fn<ReadAll>().mockResolvedValue(bytes);
  const save = vi.fn(() => true), onStarted = vi.fn(), onFailed = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  function Fixture({ generation, name, read }: { generation: number; name: string; read: ReadAll }) {
    const copy = useSaveCopy({ generation, name, ranged: true, read, save, onStarted, onFailed });
    return <button type="button" onClick={copy.start}>Save a copy</button>;
  }
  const click = () => {
    const button = root.querySelector("button");
    if (!button) throw new Error("Missing save control");
    button.click();
  };
  try {
    await act(() => render(<Fixture generation={1} name="old.pdf" read={original} />, root));
    await act(click);
    expect(original).toHaveBeenCalledTimes(1);
    render(<Fixture generation={2} name="current.pdf" read={replacement} />, root);
    expect(original.mock.calls[0]?.[0].signal?.aborted).toBe(true);
    if (action === "read succeeds") resolve(new Uint8Array([1, 2, 3]));
    else reject(new Error("Old file read failed"));
    await pending.catch(() => {});
    expect(save).not.toHaveBeenCalled();
    expect(onStarted).not.toHaveBeenCalled();
    expect(onFailed).not.toHaveBeenCalled();
    await act(async () => { click(); });
    expect(save).toHaveBeenCalledExactlyOnceWith(bytes, "current.pdf");
    expect(onStarted).toHaveBeenCalledExactlyOnceWith("current.pdf");
    expect(onFailed).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
