// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { FieldControl } from "../src/fields";

it.each(["candidate Enter", "candidate comma"])("keeps custom tag %s unsaved during composition", async (inputKind) => {
  const root = document.body.appendChild(document.createElement("div"));
  const changed = vi.fn();
  try {
    await act(() => render(<FieldControl id="tags-fixture" def={{ id: "tags", name: "Tags", type: "tags" }}
      value={["Existing"]} onChange={changed} people={[]} agents={[]} />, root));
    const input = root.querySelector<HTMLInputElement>("#tags-fixture");
    if (!input) throw new Error("Expected the custom tag input");
    const type = (value: string) => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); };
    const enter = () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await act(() => {
      input.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      type(inputKind === "candidate comma" ? "候補," : "候補");
    });
    if (inputKind === "candidate Enter") await act(() => { enter(); });
    expect(changed).not.toHaveBeenCalled();
    await act(() => {
      input.value = "確定";
      input.dispatchEvent(new Event("compositionend", { bubbles: true }));
    });
    expect(changed).not.toHaveBeenCalled();
    await act(() => { enter(); });
    expect(changed).toHaveBeenCalledExactlyOnceWith(["Existing", "確定"]);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
