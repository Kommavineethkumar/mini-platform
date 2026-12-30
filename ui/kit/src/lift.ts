// What passes over others on its way (a row that overtakes, a heading that makes room for what opens above it) covers their words.
/** The colour behind `el`: the nearest solid fill. Null where that is not a plain colour (glass, a picture). */
function ground(el: HTMLElement): string | null {
  for (let n: HTMLElement | null = el.parentElement; n; n = n.parentElement) {
    const cs = getComputedStyle(n);
    if (cs.backgroundImage !== "none") return null;
    const c = cs.backgroundColor;
    if (!c || c === "transparent" || /[,/]\s*0\)$/.test(c)) continue;
    return /^rgba\(|\/\s*[\d.]+%?\)$/.test(c) ? null : c;
  }
  return null;
}

/** For the length of a flight, a row that passes over others is above them and covers their words. Returns the undo. */
export function lift(el: HTMLElement): () => void {
  const was = { position: el.style.position, zIndex: el.style.zIndex, background: el.style.background, transition: el.style.transition };
  const cs = getComputedStyle(el);
  if (cs.position === "static") el.style.position = "relative";
  el.style.zIndex = "1";
  // On a plane that is not drawn as a plain fill (a tinted sidebar) the list says what stands for it. On one that is seen through
  // nothing can stand for it: any colour would be a patch on the glass.
  const named = cs.getPropertyValue("--list-ground").trim();
  const under = named === CLEAR ? null : named || ground(el);
  if (under && cs.backgroundImage === "none") {
    const own = cs.backgroundColor;
    // Rows ease their hover colour; the cover must be there, and gone, in one frame or words show through and the row blinks.
    el.style.transition = "none";
    el.style.background = `linear-gradient(${own}, ${own}), ${under}`;
  }
  return () => {
    el.style.position = was.position; el.style.zIndex = was.zIndex; el.style.background = was.background;
    if (el.isConnected) void getComputedStyle(el).backgroundColor;
    el.style.transition = was.transition;
  };
}

/** What a list says of a ground that is seen through (the wallpaper behind a glass window): no colour covers words there. */
const CLEAR = "none";
/** The ground a list names for its rows, "" where it names none (`--list-ground`). */
export const namedGround = (el: Element): string => getComputedStyle(el).getPropertyValue("--list-ground").trim();
/** Whether the list says that its ground is seen through, so a row cannot cover the words it passes. */
export const clearGround = (el: Element): boolean => namedGround(el) === CLEAR;
