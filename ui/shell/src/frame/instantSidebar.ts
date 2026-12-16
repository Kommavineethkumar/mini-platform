// An Instant toggle has two independent producers (WebKit and CEF). Leave
// the current layout intact until CEF has a complete image for the new one.
type Prepare = (ticket: number, target: "hidden" | "rail" | "full") => (() => void) | undefined;
const pages = new Set<Prepare>();
let sequence = 0;
let pending: { owner: Prepare; cancel: () => void } | undefined;

export function registerInstantPage(owner: Prepare) {
  pages.add(owner);
  return () => {
    pages.delete(owner);
    if (pending?.owner === owner) pending.cancel();
  };
}

export function stageInstant(target: "hidden" | "rail" | "full" | null, commit: () => void): boolean {
  if (pending) {
    // Two toggles before the first image arrives restore the original size.
    pending.cancel();
    return target !== null;
  }
  if (!target) return false;
  sequence = (sequence + 1) >>> 0;
  const ticket = sequence;
  for (const owner of pages) {
    const restore = owner(ticket, target);
    if (!restore) continue;
    const finish = () => {
      window.clearTimeout(timer);
      window.removeEventListener("mini:cef-prepared", ready);
      pending = undefined;
    };
    const apply = () => {
      finish();
      commit();
      // If a mode change or a sheet prevented placement, undo the speculative
      // renderer resize. The measured placement consumes its ticket first.
      requestAnimationFrame(restore);
    };
    const ready = (e: Event) => { if ((e as CustomEvent).detail === ticket) apply(); };
    window.addEventListener("mini:cef-prepared", ready);
    // A stalled renderer must never prevent the user from toggling.
    const timer = window.setTimeout(apply, 120);
    pending = { owner, cancel: () => { finish(); restore(); } };
    return true;
  }
  return false;
}
