import { describe, expect, it } from "vitest";
import { ownName, toldApart } from "./toldApart";

const app = (id: string, name: string, sharedBy?: string) => ({ id, ...(sharedBy ? { sharedBy } : {}), manifest: { name, views: [{ id: "main", title: name }, { id: "past", title: "Past ones" }], widgets: [{ id: "w", title: name, preview: { title: name } }] } });
const names = (list: ReturnType<typeof toldApart<ReturnType<typeof app>>>) => list.map((a) => a.manifest.name);

describe("apps with one name", () => {
  it("get who shares them beside it, in their windows and widgets too", () => {
    const [a, b, c] = toldApart([app("local.a", "Request desk", "Priya"), app("local.b", "request  desk", "Noor"), app("local.c", "Goals", "Asha")]);
    expect(a.manifest).toEqual({ name: "Request desk (Priya)", views: [{ id: "main", title: "Request desk (Priya)" }, { id: "past", title: "Past ones" }], widgets: [{ id: "w", title: "Request desk (Priya)", preview: { title: "Request desk (Priya)" } }] });
    expect(b.manifest.name).toBe("request  desk (Noor)");
    expect(c.manifest.name).toBe("Goals");
    expect([a, b, c].map(ownName)).toEqual(["Request desk", "request  desk", "Goals"]);
  });
  it("leave Mini's own app and the reader's own as they are", () => {
    expect(names(toldApart([app("com.mini.tasks", "Tasks"), app("local.t", "Tasks", "Ben"), app("local.mine", "Tasks")]))).toEqual(["Tasks", "Tasks (Ben)", "Tasks"]);
  });
  it("number a second one by the same person, the same whatever the order", () => {
    const list = [app("local.b", "Rota", "Lena"), app("local.a", "Rota", "Lena")];
    expect(names(toldApart(list))).toEqual(["Rota (Lena 2)", "Rota (Lena)"]);
    expect(names(toldApart([...list].reverse()))).toEqual(["Rota (Lena)", "Rota (Lena 2)"]);
    expect(names(toldApart([app("local.a", "Rota", "Lena"), app("local.b", "Rota"), app("local.c", "Rota (Lena)")]))[0]).toBe("Rota (Lena 2)");
  });
  it("change nothing while every name is its own", () => {
    const list = [app("local.a", "Rota", "Lena"), app("local.b", "Goals", "Asha")];
    expect(toldApart(list)).toBe(list);
  });
});
