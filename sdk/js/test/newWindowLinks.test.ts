// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { installNewWindowLinks } from "@mini/types/newWindowLinks";

const stops: (() => void)[] = [];
afterEach(() => { for (const s of stops.splice(0)) s(); document.body.innerHTML = ""; vi.restoreAllMocks(); });

function setup(html: string) {
  document.body.innerHTML = html;
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  stops.push(installNewWindowLinks(document));
  /** Whether the browser is still left to follow the link itself. */
  const press = (sel: string, o: { trusted?: boolean; button?: number; type?: string } = {}) => {
    const e = new MouseEvent(o.type ?? "click", { bubbles: true, cancelable: true, composed: true, button: o.button ?? 0 });
    Object.defineProperty(e, "isTrusted", { value: o.trusted ?? true });
    // Seen last, and stopped there, so that the test's own browser never goes to an address.
    let left = true;
    window.addEventListener(e.type, () => { left = !e.defaultPrevented; e.preventDefault(); }, { once: true });
    document.querySelector(sel)?.dispatchEvent(e);
    return left;
  };
  return { open, press };
}

describe("links that open outside Mini", () => {
  it.each(["https://example.com/a", "mailto:asha@example.com", "tel:+919876555501", "sms:+919876555501"])("opens %s with window.open, once", (url) => {
    const { open, press } = setup(`<a href="${url}" target="_blank"><b>x</b></a>`);
    expect(press("b")).toBe(false);
    expect(open.mock.calls).toEqual([[url, "_blank", "noopener,noreferrer"]]);
  });
  it("opens a middle press the same way, and leaves the right button alone", () => {
    const { open, press } = setup(`<a href="https://example.com/" target="_blank">x</a>`);
    press("a", { type: "auxclick", button: 1 });
    expect(open).toHaveBeenCalledTimes(1);
    expect(press("a", { type: "auxclick", button: 2 })).toBe(true);
    expect(open).toHaveBeenCalledTimes(1);
  });
  it("leaves every other link to the page", () => {
    const { open, press } = setup(`<a id="same" href="#x">x</a><a id="own" href="https://example.com/">x</a><a id="js" href="javascript:1" target="_blank">x</a><a id="file" href="file:///etc/x" target="_blank">x</a><a id="save" href="https://example.com/f" target="_blank" download>x</a><a id="none" target="_blank">x</a>`);
    for (const id of ["same", "own", "js", "file", "save", "none"]) expect(press(`#${id}`), id).toBe(true);
    expect(open).not.toHaveBeenCalled();
  });
  it("leaves a press the page took, and one a script made", () => {
    const { open, press } = setup(`<a href="https://example.com/" target="_blank">x</a>`);
    expect(press("a", { trusted: false })).toBe(true);
    document.querySelector("a")?.addEventListener("click", (e) => e.preventDefault());
    press("a");
    expect(open).not.toHaveBeenCalled();
  });
  it("stops", () => {
    const { open, press } = setup(`<a href="https://example.com/" target="_blank">x</a>`);
    stops.splice(0).forEach((s) => { s(); });
    press("a");
    expect(open).not.toHaveBeenCalled();
  });
});
