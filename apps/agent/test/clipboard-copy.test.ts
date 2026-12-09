// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { copyText } from "../src/ui/copy";

it.each(["success", "refused", "throw", "focus moved"] as const)("cleans up the clipboard fallback after %s", async outcome => {
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const exec = Object.getOwnPropertyDescriptor(document, "execCommand");
  const composer = document.createElement("input");
  const other = document.createElement("button");
  document.body.append(composer, other);
  composer.focus();
  const write = vi.fn(async () => { throw new Error("fixture Clipboard API denied"); });
  const fallback = vi.fn(() => {
    const field = document.querySelector("textarea");
    expect(field?.value).toBe("fixture output");
    field?.focus();
    if (outcome === "throw") throw new Error("fixture copy refused");
    if (outcome === "focus moved") other.focus();
    return outcome !== "refused";
  });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: write } });
  Object.defineProperty(document, "execCommand", { configurable: true, value: fallback });
  try {
    expect(await copyText("fixture output")).toBe(outcome === "success" || outcome === "focus moved");
    expect(write).toHaveBeenCalledExactlyOnceWith("fixture output");
    expect(fallback).toHaveBeenCalledExactlyOnceWith("copy");
    expect(document.querySelector("textarea")).toBeNull();
    expect(document.activeElement).toBe(outcome === "focus moved" ? other : composer);
  } finally {
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
    if (exec) Object.defineProperty(document, "execCommand", exec);
    else Reflect.deleteProperty(document, "execCommand");
    document.querySelector("textarea")?.remove();
    composer.remove();
    other.remove();
  }
});
