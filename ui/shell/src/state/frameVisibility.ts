/** Parked frames retain their last bounds. Older webviews lack checkVisibility. */
export function isFrameVisible(frame: Element): boolean {
  if (typeof frame.checkVisibility === "function") return frame.checkVisibility({ visibilityProperty: true });
  if (!frame.isConnected || frame.closest(".fl-host[data-hidden], .fl-covered, [hidden]")) return false;
  const visibility = getComputedStyle(frame).visibility;
  if (visibility === "hidden" || visibility === "collapse") return false;
  const box = frame.getBoundingClientRect();
  return box.width > 0 && box.height > 0;
}
