// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { copyText } from "./kitx";

it.each(["success", "refused", "throws", "new focus"] as const)("cleans up the Portal copy fallback after %s", async outcome => {
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const exec = Object.getOwnPropertyDescriptor(document, "execCommand");
  const exportButton = document.createElement("button");
  const other = document.createElement("input");
  document.body.append(exportButton, other);
  exportButton.focus();
  const writeText = vi.fn(async () => { throw new Error("Sandboxed clipboard"); });
  const copy = vi.fn(() => {
    const field = document.querySelector("textarea");
    expect(field?.value).toBe("action\nfixture.export");
    field?.focus();
    if (outcome === "throws") throw new Error("Copy blocked too");
    if (outcome === "new focus") other.focus();
    return outcome !== "refused";
  });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  Object.defineProperty(document, "execCommand", { configurable: true, value: copy });
  try {
    expect(await copyText("action\nfixture.export")).toBe(outcome === "success" || outcome === "new focus");
    expect(writeText).toHaveBeenCalledExactlyOnceWith("action\nfixture.export");
    expect(copy).toHaveBeenCalledExactlyOnceWith("copy");
    expect(document.querySelector("textarea")).toBeNull();
    expect(document.activeElement).toBe(outcome === "new focus" ? other : exportButton);
  } finally {
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
    if (exec) Object.defineProperty(document, "execCommand", exec);
    else Reflect.deleteProperty(document, "execCommand");
    document.querySelector("textarea")?.remove();
    exportButton.remove();
    other.remove();
  }
});
