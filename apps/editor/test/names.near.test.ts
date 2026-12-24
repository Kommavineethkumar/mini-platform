import { describe, expect, it } from "vitest";
import { mask } from "../src/names/mask";
import type { Family } from "../src/names/model";
import { nearby } from "../src/names/near";

/** `«name»` is the use, `‹name›` where it is made; without one nothing local makes it. */
const cases: [Family, string, string][] = [
  ["py", "a parameter", "def f(‹a›, b=1):\n    return «a»\n"],
  ["py", "a starred parameter with a type", "def f(self, *, ‹key›: str = 'key'):\n    x.key = «key»\n"],
  ["py", "the first line that sets it", "def f():\n    # total = 0\n    ‹total› = 0\n    total += 1\n    return «total»\n"],
  ["py", "one of several set at once", "def f():\n    a, ‹b› = pair()\n    print(«b»)\n"],
  ["py", "a loop's name", "def f(xs):\n    for i, ‹x› in enumerate(xs):\n        print(«x»)\n"],
  ["py", "with … as", "def f(p):\n    with open(p) as ‹fh›:\n        «fh».read()\n"],
  ["py", "from the function around", "def outer(‹n›):\n    def inner():\n        return «n»\n    return inner\n"],
  ["py", "not from a function that has ended", "def one(n):\n    return n\n\ndef two():\n    return «n»\n"],
  ["py", "a comprehension", "ys = [«x» * 2 for ‹x› in xs]\n"],
  ["py", "a comparison is not one", "def f():\n    if «y» == 1: pass\n"],
  ["rust", "let", "fn f() {\n    let mut ‹n› = 1;\n    n += 1; g(«n»)\n}\n"],
  ["rust", "a parameter", "fn f(‹path›: &Path, n: u8) -> bool { «path».exists() }\n"],
  ["rust", "not a parameter of the function before", "fn f(path: &Path) {}\nfn g() { «path» }\n"],
  ["rust", "the nearest of two", "fn f(a: A) { let a = 1; { let ‹a› = 2; «a» } }\n"],
  ["rust", "not one of a block that ended", "fn f(‹a›: A) { { let a = 2; } «a» }\n"],
  ["rust", "a closure's", "fn f() { xs.iter().map(|‹x›| «x» + 1) }\n"],
  ["rust", "if let", "fn f() { if let Some(‹x›) = y { «x» } }\n"],
  ["rust", "a match arm", "fn f() { match y { Ok(‹v›) => «v», Err(e) => 0 } }\n"],
  ["rust", "for", "fn f() { for (i, ‹x›) in xs { «x»; } }\n"],
  ["go", ":=", "func f() {\n\tn, ‹err› := g()\n\tif «err» != nil { return }\n}\n"],
  ["go", "a parameter", "func (s *Shop) Add(ctx context.Context, ‹id› string) {\n\ts.x[«id»] = 1\n}\n"],
  ["go", "parameters that share a type", "func f(‹a›, b int) int { return «a» + b }\n"],
  ["go", "var", "func f() {\n\tvar ‹buf› bytes.Buffer\n\t«buf».Write(nil)\n}\n"],
  ["java", "a variable", "class A {\n  int f() {\n    List<String> ‹xs› = new ArrayList<>();\n    return «xs».size();\n  }\n}\n"],
  ["java", "a parameter", "class A {\n  int f(final String ‹s›, int n) { return «s».length(); }\n  int g() { return 1; }\n}\n"],
  ["java", "a lambda's", "class A { void f() { xs.forEach(‹x› -> g(«x»)); } }\n"],
  ["java", "return x is not one", "class A { int f() { return x; } int g() { return «x»; } }\n"],
  ["c", "a pointer", "int f(void) {\n  char *‹buf› = malloc(8);\n  return use(«buf»);\n}\n"],
  ["c", "a parameter", "static int f(const char *‹name›, int n) { return strlen(«name»); }\n"],
  ["c", "a loop's", "void f() { for (int ‹i› = 0; «i» < 3; i++) {} }\n"],
];
describe("the local name a use means", () => {
  it.each(cases)("%s: %s", (family, _, marked) => {
    let made = -1, use = -1, text = "", name = "";
    for (const m of marked.matchAll(/[‹«](\w+)[›»]|[^‹«]+/g)) { if (m[1]) { if (m[0][0] === "‹") made = text.length; else { use = text.length; name = m[1]; } text += m[1]; } else text += m[0]; }
    expect(nearby(mask(text, family), use, name, family)).toBe(made < 0 ? null : made);
  });
});
