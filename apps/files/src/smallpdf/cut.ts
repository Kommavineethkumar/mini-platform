// Make a PDF smaller (Labs): where to cut a PDF, so each part stays under a size. Pure.

/** From and to (not in it) of each part, at most `files` of them, or nothing. `weigh` answers what a run of pages comes to. */
export function cutInto(pages: number, files: number, limit: number, weigh: (from: number, to: number) => number): [number, number][] | undefined {
  // Even parts read better than a full one and a rest, so that is tried first.
  const even = Array.from({ length: files }, (_, i): [number, number] => [Math.round((pages * i) / files), Math.round((pages * (i + 1)) / files)]);
  if (even.every(([a, b]) => b > a && weigh(a, b) <= limit)) return even;
  const out: [number, number][] = [];
  for (let from = 0; from < pages;) {
    if (out.length === files) return undefined;
    let good = from, bad = pages + 1;
    while (bad - good > 1) { const to = good === from && bad > pages ? pages : Math.floor((good + bad) / 2); if (weigh(from, to) <= limit) good = to; else bad = to; }
    if (good === from) return undefined;
    out.push([from, good]);
    from = good;
  }
  return out;
}
