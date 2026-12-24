// Shared state, focus-management, and layout primitives for the Replay world-view action panels
// (`ReplayTakeBack`, `ReplayToStep`, `ReplayInverse`).
import { Button } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { shownMasked } from "./numbersShown";

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const focusIn = (box: HTMLElement | null, text: string) => {
  const b = [...(box?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find(
    (x) => x.textContent?.trim().startsWith(text) && !x.disabled,
  );
  b?.focus();
};

export const rafFocus = (box: { current: HTMLElement | null }, text: string) => {
  const raf =
    typeof requestAnimationFrame === "function"
      ? requestAnimationFrame
      : (f: () => void) => setTimeout(f, 0) as unknown as number;
  raf(() => focusIn(box.current, text));
};

export const REPLAY_STYLES = {
  box: {
    display: "flex",
    flexDirection: "column",
    gap: "var(--sp-1)",
    padding: "var(--sp-15) var(--sp-2)",
    borderRadius: "var(--r-md)",
    background: "var(--wash)",
    minWidth: 0,
    margin: 0,
    border: 0,
  },
  row: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-15)" },
  list: { margin: 0, paddingLeft: "var(--sp-4)", display: "flex", flexDirection: "column", gap: "var(--sp-05)" },
  opener: { display: "flex", flexDirection: "column", gap: "var(--sp-1)" },
} as const;

/** Mounted-guarded phase state + panel/opener refs shared by the three replay panels. */
export function useReplayPanel<P extends { at: string }>(initial: P, openerButtonText: string, onCloseExtra?: () => void) {
  const [phase, showPhase] = useState<P>(initial);
  const current = useRef<P>();
  useLayoutEffect(() => {
    current.current = phase;
    return () => {
      current.current = undefined;
    };
  }, []);
  const setPhase = (next: P) => {
    current.current = next;
    showPhase(next);
  };
  const [error, setError] = useState("");
  const opener = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLFieldSetElement>(null);
  const close = () => {
    if (current.current !== phase || phase.at === "doing" || phase.at === "undoing") return;
    setPhase(initial);
    setError("");
    onCloseExtra?.();
    rafFocus(opener, openerButtonText);
  };
  return { phase, current, setPhase, error, setError, opener, panel, close };
}

export function ReplayAlert({ text }: { text: string }) {
  return text ? (
    <div role="alert" style={{ color: "var(--danger-ink)" }}>
      {shownMasked(text)}
    </div>
  ) : null;
}

export function ReplayRefused({ reason, onClose }: { reason: string; onClose: () => void }) {
  return (
    <>
      <span>{shownMasked(reason)}</span>
      <div style={REPLAY_STYLES.row}>
        <Button size="sm" kind="ghost" onClick={onClose}>
          Done
        </Button>
      </div>
    </>
  );
}
