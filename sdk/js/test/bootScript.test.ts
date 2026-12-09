import { describe, expect, it } from "vitest";
import { BOOT_SCRIPT } from "../src/vite";

/** Run the app's boot script as the browser would: a classic script, with the page's address and root. */
function boot(search: string) {
  const root = { classList: { added: [] as string[], add(c: string) { this.added.push(c); } }, style: { colorScheme: "", props: {} as Record<string, string>, setProperty(k: string, v: string) { this.props[k] = v; } } };
  new Function("location", "document", BOOT_SCRIPT)({ search }, { documentElement: root });
  return root;
}
const mb = (o: unknown) => `?view=main&instance=a&mb=${encodeURIComponent(JSON.stringify(o))}`;

describe("the app's boot script (first frame in the shell's scheme and pack)", () => {
  it("sets the scheme and the pack's colours before anything paints", () => {
    const r = boot(mb({ d: 1, t: { ground: "#131314", "on-ground": "rgb(1, 2, 3)", raised: "color-mix(in srgb, red 10%, blue)" } }));
    expect(r.classList.added).toEqual(["dark"]);
    expect(r.style.colorScheme).toBe("dark");
    expect(r.style.props).toEqual({ "--ground": "#131314", "--on-ground": "rgb(1, 2, 3)", "--raised": "color-mix(in srgb, red 10%, blue)" });
  });
  it("leaves light alone but still names the scheme", () => {
    const r = boot(mb({ d: 0, t: null }));
    expect(r.classList.added).toEqual([]);
    expect(r.style.colorScheme).toBe("light");
  });
  it("does nothing for a page opened without the shell's address, and ignores junk", () => {
    expect(boot("?view=main").style.colorScheme).toBe("");
    expect(boot("?mb=not-json").style.colorScheme).toBe("");
    const r = boot(mb({ d: 0, t: { "x;y": "red", ground: "red; background: url(//evil)", ok: "#fff" } }));
    expect(r.style.props).toEqual({ "--ok": "#fff" });
  });
});
