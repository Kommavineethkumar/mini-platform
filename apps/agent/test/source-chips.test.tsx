// @vitest-environment happy-dom
// A source chip under an answer shows the site's icon when Mini already knows it, and the globe when it does not.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { answerIcons } from "../src/ui/answerIcons";
import { Sources } from "../src/ui/parts";

const PNG = "data:image/png;base64,AAAA";

afterEach(() => { answerIcons.setSource(undefined, undefined); document.body.innerHTML = ""; });

describe("source chips", () => {
  it("a source chip shows the icon when known, the globe when not, and keeps its title", async () => {
    answerIcons.setSource({ invoke: async (_a, input) => ({ status: "ok", output: { icons: Object.fromEntries((input as { urls: string[] }).urls.filter((u) => u.includes("example.com")).map((u) => [u, PNG])) } }) }, "browser.icons.v1");
    const el = document.createElement("div");
    document.body.append(el);
    const sources = [{ url: "https://example.com/post", title: "A post" }, { url: "https://nowhere.test/page" }] as never;
    act(() => render(<Sources sources={sources} />, el));
    await act(() => new Promise<void>((r) => setTimeout(r, 400)));
    const [known, unknown] = [...el.querySelectorAll("a.chip")] as HTMLAnchorElement[];
    expect(known?.querySelector("img.answer-link-icon")?.getAttribute("src")).toBe(PNG);
    expect(known?.querySelector("svg")).toBeNull();
    expect(known?.getAttribute("title")).toBe("A post");
    expect(known?.textContent).toContain("A post");
    expect(unknown?.querySelector("img")).toBeNull();
    expect(unknown?.querySelector("svg")).not.toBeNull();
    expect(unknown?.getAttribute("title")).toBe("https://nowhere.test/page");
    expect(unknown?.textContent).toContain("nowhere.test");
  });
});
