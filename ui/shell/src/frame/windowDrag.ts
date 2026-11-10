// WKWebView does not implement -webkit-app-region; ask the desktop on mouse-down.
export function windowDrag(event: MouseEvent) {
  const w = window as Window & { __MINI__?: { desktop?: boolean; platform?: string }; ipc?: { postMessage(message: string): void } };
  if (!w.__MINI__?.desktop || w.__MINI__.platform !== "macos" || !w.ipc || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.defaultPrevented) return;
  const target = event.target;
  if (!(target instanceof Element)) return;
  const title = target.closest(".tb-title");
  const titleDrag = title?.parentElement === event.currentTarget && !target.closest('button, input, select, textarea, a, [role], [tabindex], [contenteditable], [draggable="true"], .nodrag, .selectable, .mono, .mono-box, pre, code') && getComputedStyle(target).userSelect !== "text";
  if (title?.parentElement === event.currentTarget ? !titleDrag : target !== event.currentTarget && !target.matches(".window-drag-space")) return;
  w.ipc.postMessage(JSON.stringify({ type: "window", op: "startDrag" }));
}
