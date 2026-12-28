// @vitest-environment happy-dom
// Lists keep their role in WebKit, which drops it from a list without markers (listSaid.ts).
import { render } from "preact";
import { afterEach, describe, expect, it } from "vitest";
import "./listSaid";

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => render(null, root));
const role = (q: string) => root.querySelector(q)?.getAttribute("role");

describe("every list says that it is one", () => {
  it("gives a list the role, however it was made", () => {
    render(<><ul><li>One</li></ul><ol class="steps"><li>Two</li></ol></>, root);
    expect(role("ul")).toBe("list");
    expect(role("ol")).toBe("list");
    expect(role("li")).toBeNull();
  });
  it("keeps a role that the list has, also when it changes", () => {
    const Picker = ({ open }: { open: boolean }) => <ul role={open ? "listbox" : undefined}><li>One</li></ul>;
    render(<Picker open />, root);
    expect(role("ul")).toBe("listbox");
    render(<Picker open={false} />, root);
    expect(role("ul")).toBe("list");
  });
});
