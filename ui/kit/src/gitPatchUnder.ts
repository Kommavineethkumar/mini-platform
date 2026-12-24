// A patch of a repository that sits further down in the workspace folder, with every file named from the workspace folder. Only the
// lines that name files are touched: what is inside a change is counted off by its own head, so a line there that reads like a
// file's name stays as it is.

const HUNK = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/;
const quoted = (dir: string): string => dir.replace(/["\\]/g, "\\$&");

/** `a/src/x.ts` as `a/shop/src/x.ts`; a quoted name keeps its quotes, and `/dev/null` is no file. */
const under = (name: string, dir: string): string => {
  if (name === "/dev/null") return name;
  const q = name.startsWith('"'), bare = q ? name.slice(1) : name, letter = /^[a-z]\//.exec(bare)?.[0] ?? "";
  return `${q ? '"' : ""}${letter}${q ? quoted(dir) : dir}/${bare.slice(letter.length)}`;
};
/** The names of `rename from x` have no letter in front. */
const plainUnder = (name: string, dir: string): string => (name.startsWith('"') ? `"${quoted(dir)}/${name.slice(1)}` : `${dir}/${name}`);

/** `a/x b/x`, the two names of a head: quoted ones end at their quote, others are the same but for the letter. */
function bothUnder(rest: string, dir: string): string {
  const first = /^"(?:[^"\\]|\\.)*"/.exec(rest)?.[0], half = (rest.length - 1) / 2;
  if (first) return `${under(first, dir)} ${under(rest.slice(first.length + 1), dir)}`;
  const at = Number.isInteger(half) && rest[half] === " " && rest.slice(2, half) === rest.slice(half + 3) ? half : rest.indexOf(" b/");
  return at < 0 ? rest : `${under(rest.slice(0, at), dir)} ${under(rest.slice(at + 1), dir)}`;
}

export function patchUnder(patch: string, dir: string): string {
  if (!dir || !patch) return patch;
  let a = 0, b = 0;
  return patch.split("\n").map((l) => {
    if (a > 0 || b > 0) {
      const c = l[0];
      if (c === "-") { a--; return l; }
      if (c === "+") { b--; return l; }
      if (c === " " || l === "") { a--; b--; return l; }
      if (c === "\\") return l;
      a = 0; b = 0; // the patch was cut inside a change
    }
    const hunk = HUNK.exec(l);
    if (hunk) { a = Number(hunk[1] ?? 1); b = Number(hunk[2] ?? 1); return l; }
    if (l.startsWith("diff --git ")) return `diff --git ${bothUnder(l.slice(11), dir)}`;
    const side = /^(--- |\+\+\+ )(.+)$/.exec(l);
    if (side) return `${side[1]}${under(side[2] ?? "", dir)}`;
    const moved = /^((?:rename|copy) (?:from|to) )(.+)$/.exec(l);
    if (moved) return `${moved[1]}${plainUnder(moved[2] ?? "", dir)}`;
    return l;
  }).join("\n");
}
