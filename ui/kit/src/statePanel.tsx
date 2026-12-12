// StatePanel: one block for the four states a region can be in besides its content: loading, empty, error, offline.
// A title, one line of explanation and at most one primary action (Retry, Add, Reconnect). It wraps the kit's Empty for
// the three still states, so they look like every existing empty state, and adds a skeleton body for loading.
// Roles: error is an alert, loading and offline are polite status, empty is static. CSS in flow.css (.flow-state*).
import { useEffect, useRef } from "preact/hooks";
import { Button, Empty, Skeleton } from "./components";
import type { IconName } from "./icons";
import "./flow.css";

export type StateKind = "loading" | "empty" | "error" | "offline";

export interface StateAction {
  label: string;
  onClick: () => void;
  icon?: string;
}

/** The glyph each still state draws. Shared with EmptyState (parts/emptyState.tsx). */
export const STATE_ICON: Record<Exclude<StateKind, "loading">, IconName> = { empty: "box", error: "warn", offline: "cloudoff" };
/** The live-region role each state takes. Shared with EmptyState. */
export const STATE_ROLE: Record<StateKind, "status" | "alert" | undefined> = { loading: "status", empty: undefined, error: "alert", offline: "status" };

export interface StatePanelProps {
  kind: StateKind;
  title: string;
  /** One line saying what happened or what to do. */
  message?: string;
  /** The primary action. Not shown while loading. */
  action?: StateAction;
  /** Move focus to the action when the panel appears (use after a failure the person triggered). */
  focusAction?: boolean;
  /** Skeleton rows while loading. */
  rows?: number;
}

export function StatePanel({ kind, title, message, action, focusAction, rows = 3 }: StatePanelProps) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusAction && kind !== "loading") box.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [focusAction, kind]);

  const button = action && kind !== "loading" ? (
    <Button kind="primary" icon={action.icon ?? (kind === "empty" ? undefined : "refresh")} onClick={action.onClick}>
      {action.label}
    </Button>
  ) : undefined;

  return (
    <div class="flow-state" data-kind={kind} role={STATE_ROLE[kind]} ref={box} aria-busy={kind === "loading" ? "true" : undefined}>
      {kind === "loading" ? (
        <div class="flow-state-load">
          <div class="et">{title}</div>
          {message && <div class="muted es">{message}</div>}
          {Array.from({ length: rows }, (_, i) => (
            <Skeleton key={i} width={i % 2 ? "82%" : "96%"} height={10} />
          ))}
        </div>
      ) : (
        <Empty icon={STATE_ICON[kind]} title={title} sub={message} action={button} />
      )}
    </div>
  );
}
