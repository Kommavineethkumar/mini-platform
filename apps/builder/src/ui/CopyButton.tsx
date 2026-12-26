import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { copyText } from "@mini/kit/src/copyText";

/**
 * Copy -> Copied. Both labels sit in the same grid cell, so the button never changes size and nothing around it moves; only
 * opacity swaps (no transform, no bounce). The result is announced once through a polite live region.
 */
export function CopyButton({ text, label, word = "Copy", kind = "", small = true }: { text: () => string; label: string; word?: string; kind?: "" | "primary" | "ghost"; small?: boolean }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const timer = useRef<number>(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const onClick = async () => {
    const ok = await copyText(text());
    setState(ok ? "done" : "failed");
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), 1400);
  };
  return (
    <>
      <button type="button" class={`btn ${kind} ${small ? "sm" : ""} copy`} aria-label={label} onClick={onClick}>
        <span class="swap" data-on={state === "idle"}><Icon name="copy" size={14} />{word}</span>
        <span class="swap" data-on={state === "done"}><Icon name="check" size={14} />Copied</span>
        <span class="swap" data-on={state === "failed"}><Icon name="warn" size={14} />Not copied</span>
      </button>
      <span class="sr" role="status" aria-live="polite">{state === "done" ? "Copied" : state === "failed" ? "Could not copy" : ""}</span>
    </>
  );
}
