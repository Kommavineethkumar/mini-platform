// The panel under the page, shared by Page checks and "Calls this page makes" (pagecalls/).
import { useEffect, useRef } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { IconButton } from "@mini/kit";
import "./pagecheck.css";

/** The panel's frame: a title that takes focus when it opens, its actions, and Escape to put it away. */
export function Dock({ title, sub, onBack, onClose, actions, children, foot, label, back = "All page checks", region = "page-checks" }: { title: ComponentChildren; sub?: string; onBack?: () => void; onClose?: () => void; actions?: ComponentChildren; children: ComponentChildren; foot?: ComponentChildren; label: string; /** What the way back leads to. */ back?: string; region?: string }) {
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => { head.current?.focus({ preventScroll: true }); }, []);
  return (
    <section class="pc-dock" aria-label={label} data-mini-region={region} data-mini-region-label={region === "page-checks" ? "Page checks" : label} onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing) (onBack ?? onClose)?.(); }}>
      <header class="pc-head" data-back={onBack ? "" : undefined}>
        {onBack && <IconButton icon="left" label={back} onClick={onBack} />}
        <div class="pc-title"><h2 ref={head} tabIndex={-1}>{title}</h2>{sub && <span>{sub}</span>}</div>
        {actions && <div class="pc-head-acts">{actions}</div>}
        {onClose && <IconButton icon="x" label="Close" onClick={onClose} />}
      </header>
      <div class="pc-body">{children}</div>
      {foot && <footer class="pc-foot">{foot}</footer>}
    </section>
  );
}
