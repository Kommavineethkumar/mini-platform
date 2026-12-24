import type { ComponentChildren } from "preact";
import { useRef } from "preact/hooks";
import { IconButton, Scrim, useFocusScope } from "@mini/kit";
import { useOverlayHold } from "@mini/kit";

/** A roomy dialog for the gallery and the builder: the kit's Dialog is capped at 76 vh, which is too short for a live preview. */
export function Modal({ title, sub, children, footer, width = 920, onClose, onEscape, label }: { title: ComponentChildren; sub?: ComponentChildren; children: ComponentChildren; footer?: ComponentChildren; width?: number; onClose: () => void; /** What Escape does, when it isn't simply to close. */ onEscape?: () => void; label?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusScope(ref, { onEscape: onEscape ?? onClose, trap: true });
  useOverlayHold("dialog");
  return (
    <>
      <Scrim dark onClick={onClose} />
      <div ref={ref} class="modal" tabIndex={-1} role="dialog" aria-modal="true" aria-label={label ?? (typeof title === "string" ? title : "Dialog")} style={{ width }}>
        <div class="m-head">
          <div class="m-ht"><div class="m-title">{title}</div>{sub && <div class="muted m-sub">{sub}</div>}</div>
          <IconButton icon="x" label="Close" onClick={onClose} />
        </div>
        <div class="m-body">{children}</div>
        {footer && <div class="m-foot">{footer}</div>}
      </div>
    </>
  );
}
