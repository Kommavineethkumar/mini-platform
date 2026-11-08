// Tell the app when the screen's pixel density changes (the window moved to another display, or the display's scale changed).
// xterm re-rasterises on its own; the app refits afterwards because a cell is a whole number of device pixels, so its CSS size changes a little.

export interface DprWindow {
  devicePixelRatio: number;
  matchMedia(q: string): { addEventListener(type: "change", cb: () => void): void; removeEventListener(type: "change", cb: () => void): void };
}

export function watchDpr(win: DprWindow, cb: (dpr: number) => void): () => void {
  let off: (() => void) | null = null;
  let dead = false;
  const arm = () => {
    if (dead) return;
    const dpr = win.devicePixelRatio;
    const mq = win.matchMedia(`(resolution: ${dpr}dppx)`);
    const on = () => { off?.(); off = null; cb(win.devicePixelRatio); arm(); };
    mq.addEventListener("change", on);
    off = () => mq.removeEventListener("change", on);
  };
  arm();
  return () => { dead = true; off?.(); off = null; };
}
