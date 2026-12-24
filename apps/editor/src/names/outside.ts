// Where a definition is that lies outside the workspace folder, in words: a language program reads libraries the Editor has no
// access to, so the place is named and not opened. Pure.

const last = (p: string, n: number): string => p.split("/").slice(-n).join("/");
/** `path` is absolute with "/" between its parts, or an address of the program's own. `whose`: "the package serde 1.0.2". */
export function outsideWords(path: string): { whose: string; file: string } {
  const p = path.replace(/\\/g, "/"), file = last(p, 2);
  let m = /\/rustlib\/src\/rust\/library\/([^/]+)\/(.+)$/.exec(p);
  if (m) return { whose: "Rust’s standard library", file: `${m[1]}/${m[2]}` };
  m = /\/(?:registry\/src|git\/checkouts)\/[^/]+\/([^/]+?)(?:-(\d+\.\d+\.\d+[^/]*))?\/(.+)$/.exec(p);
  if (m) return { whose: `the package ${m[1]}${m[2] ? ` ${m[2]}` : ""}`, file: m[3] ?? file };
  m = /\/typescript\/lib\/(lib\.[\w.]+\.d\.ts)$/.exec(p);
  if (m) return { whose: /\.dom\./.test(m[1] ?? "") ? "the browser, as TypeScript describes it" : "JavaScript itself, as TypeScript describes it", file: m[1] ?? file };
  m = /\/typeshed(?:-fallback)?\/stdlib\/(.+)$/.exec(p) ?? /\/lib\/python\d[\d.]*\/(?!site-packages\/|dist-packages\/)(.+)$/.exec(p);
  if (m) return { whose: "Python’s standard library", file: m[1] ?? file };
  m = /\/(?:site-packages|dist-packages)\/([^/]+)(?:\/(.+))?$/.exec(p);
  if (m) return { whose: `the package ${(m[1] ?? "").replace(/\.pyi?$/, "")}`, file: m[2] ?? m[1] ?? file };
  // The innermost one: a package can hold packages. A package's types stand under `@types/its-name`.
  const at = p.lastIndexOf("/node_modules/");
  if (at >= 0) {
    const parts = p.slice(at + "/node_modules/".length).split("/"), n = parts[0]?.startsWith("@") ? 2 : 1, name = parts.slice(0, n).join("/");
    return { whose: name === "@types/node" ? "Node.js itself" : `the package ${name.startsWith("@types/") ? name.slice(7).replace("__", "/") : name}`, file: parts.slice(n).join("/") || file };
  }
  m = /\/pkg\/mod\/(.+?)@(v[^/]+)\/(.+)$/.exec(p);
  if (m) return { whose: `the package ${m[1]} ${m[2]}`, file: m[3] ?? file };
  m = /\/go[^/]*\/src\/(.+)$/.exec(p);
  if (m) return { whose: "Go’s standard library", file: m[1] ?? file };
  return { whose: "", file };
}
