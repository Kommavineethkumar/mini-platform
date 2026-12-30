// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { PromoteDialog } from "../src/PromoteDialog";

it("retires a canceled Capital share and submits the latest fresh draft once", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const share = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const close = vi.fn();
  const draw = (key: string) => render(<PromoteDialog key={key} title="Initial title" onClose={close} onShare={share} />, root);
  const ask = () => {
    const form = root.querySelector("form");
    if (!form) throw new Error("Missing Capital share form");
    return form;
  };
  const type = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const submit = (form: HTMLFormElement) => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  try {
    await act(() => draw("canceled"));
    const old = ask(), cancel = old.querySelector<HTMLButtonElement>('button[type="button"]');
    if (!cancel) throw new Error("Missing cancel button");
    await act(async () => { cancel.click(); submit(old); });
    expect(share).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
    await act(() => draw("fresh"));
    const form = ask(), title = form.querySelector("input"), notes = form.querySelector("textarea");
    if (!title || !notes) throw new Error("Missing share inputs");
    await act(async () => { type(title, "Latest title"); type(notes, "Current notes"); submit(form); submit(form); });
    expect(share).toHaveBeenCalledExactlyOnceWith("Latest title", "Current notes", expect.anything());
    expect(close).toHaveBeenCalledOnce();
    expect(title.value).toBe("Latest title");
    expect(notes.value).toBe("Current notes");
    await act(async () => { submit(form); });
    expect(share).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledTimes(2);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
