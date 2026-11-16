// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/main";

const mock = vi.hoisted(() => ({
  locked: false,
  items: [] as any[],
  create: vi.fn(),
  remove: vi.fn(),
  totp: vi.fn(),
  listStatus: vi.fn(),
  setTitle: vi.fn(),
}));
vi.mock("@mini/sdk", () => ({ mini: {
  ready: () => Promise.resolve(),
  on: () => () => {},
  ui: { setTitle: (...args: unknown[]) => mock.setTitle(...args) },
  vault: {
    listStatus: (...args: unknown[]) => mock.listStatus(...args),
    create: (...args: unknown[]) => mock.create(...args),
    delete: (...args: unknown[]) => mock.remove(...args),
    totpCode: (...args: unknown[]) => mock.totp(...args),
  },
} }));

const host = document.createElement("div");
document.body.append(host);
const flush = async () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const button = (name: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === name) as HTMLButtonElement | undefined;
const field = (name: string) => [...host.querySelectorAll<HTMLLabelElement>("label.field")].find(l => l.textContent?.startsWith(name));
const input = (name: string) => field(name)?.querySelector<HTMLInputElement | HTMLTextAreaElement>("input,textarea")!;
async function fill(name: string, value: string) {
  await act(async () => {
    const control = input(name);
    control.value = value;
    control.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  mock.locked = false;
  mock.items = [];
  mock.create.mockReset(); mock.remove.mockReset(); mock.totp.mockReset(); mock.listStatus.mockReset();
  mock.listStatus.mockImplementation(() => Promise.resolve({ items: mock.items, locked: mock.locked }));
  mock.create.mockImplementation(async (item: any) => {
    const created = { id: "v-created", kind: item.kind, name: item.name || "Untitled", site: item.site, username: item.username, hasTotp: !!item.totpSecret };
    mock.items = [...mock.items, created];
    return created;
  });
  mock.remove.mockImplementation(async (id: string) => { mock.items = mock.items.filter(item => item.id !== id); return { ok: true, id }; });
  mock.totp.mockImplementation(async () => ({ code: "123456", digits: 6, period: 30, secondsRemaining: 2 }));
});
afterEach(() => { render(null, host); vi.useRealTimers(); });

it("creates a Login with TOTP, refreshes the list, and selects the new metadata", async () => {
  await act(async () => render(<App />, host));
  await flush();
  await act(async () => button("New item")!.click());
  await fill("Name", "Work");
  await fill("Site", "https://example.com");
  await fill("Username", "ava");
  await fill("Password", "S3cure!");
  await fill("2FA TOTP secret", "JBSWY3DP");
  await act(async () => {
    button("Save item")!.click();
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  });
  expect(mock.create).toHaveBeenCalledWith({ kind: "login", name: "Work", site: "https://example.com", username: "ava", password: "S3cure!", totpSecret: "JBSWY3DP" });
  expect(host.textContent).toContain("Work");
  expect(host.textContent).toContain("ITEM DETAILS");
  expect(host.textContent).toContain("2FA");
});

it("clears entered secrets from the form while a save is still pending", async () => {
  mock.create.mockImplementation(() => new Promise(() => {}));
  await act(async () => render(<App />, host)); await flush();
  await act(async () => button("New item")!.click());
  await fill("Name", "Work");
  await fill("Site", "https://example.com");
  await fill("Password", "private-password");
  await fill("2FA TOTP secret", "JBSWY3DP");
  await act(async () => button("Save item")!.click());
  expect(input("Password").value).toBe("");
  expect(input("2FA TOTP secret").value).toBe("");
});

it("shows the live TOTP ring, refreshes at rollover, then auto-hides by two periods", async () => {
  vi.useFakeTimers();
  mock.items = [{ id: "v1", name: "Work", kind: "login", site: "example.com", hasTotp: true }];
  await act(async () => render(<App />, host)); await flush();
  await act(async () => host.querySelector<HTMLButtonElement>(".item")!.click());
  await act(async () => button("Show 2FA code")!.click()); await flush();
  expect(host.textContent).toContain("123 456");
  expect(host.querySelector('[role="progressbar"]')).not.toBeNull();
  expect(mock.totp).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
  expect(mock.totp).toHaveBeenCalledTimes(2);
  await act(async () => { await vi.advanceTimersByTimeAsync(58_000); });
  expect(host.textContent).not.toContain("123 456");
  expect(host.querySelector('[role="progressbar"]')).toBeNull();
});

it("requires inline delete confirmation and removes the item after confirmation", async () => {
  mock.items = [{ id: "v1", name: "Work", kind: "login", site: "example.com", hasTotp: false }];
  await act(async () => render(<App />, host)); await flush();
  await act(async () => host.querySelector<HTMLButtonElement>(".item")!.click());
  await act(async () => button("Delete")!.click());
  expect(host.textContent).toContain("Delete this item permanently?");
  await act(async () => button("Cancel")!.click());
  expect(mock.remove).not.toHaveBeenCalled();
  await act(async () => button("Delete")!.click());
  await act(async () => button("Confirm delete")!.click()); await flush();
  expect(mock.remove).toHaveBeenCalledWith("v1");
  expect(host.textContent).toContain("Your vault is ready for its first item");
});

it("shows locked-vault status and disables item creation", async () => {
  mock.locked = true;
  await act(async () => render(<App />, host)); await flush();
  expect(host.textContent).toContain("Your vault is locked");
  expect(host.querySelector<HTMLButtonElement>(".heading-actions .primary-button")?.disabled).toBe(true);
  expect(button("Save item")).toBeUndefined();
});

it("prefills a new login password from the generator studio", async () => {
  await act(async () => render(<App />, host)); await flush();
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Reveal generated secret"]')!.click());
  const generated = host.querySelector<HTMLInputElement>('[aria-label="Generated secret"]')!.value;
  await act(async () => button("New item")!.click());
  await act(async () => button("Use generated · Excellent")?.click());
  expect(input("Password").value).toBe(generated);
});

it("masks the generated secret again after 15 seconds", async () => {
  vi.useFakeTimers();
  await act(async () => render(<App />, host)); await flush();
  const generated = host.querySelector<HTMLInputElement>('[aria-label="Generated secret"]')!;
  expect(generated.value).toBe("••••••••••••");
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Reveal generated secret"]')!.click());
  expect(generated.value).not.toBe("••••••••••••");
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  expect(generated.value).toBe("••••••••••••");
});

it("drops the Vault brand, hero and footer inside Mini's shell and titles the view by its filter or item", async () => {
  const parent = vi.spyOn(window, "parent", "get").mockReturnValue({} as Window);
  try {
    mock.items = [{ id: "v1", name: "Work", kind: "login", site: "example.com", hasTotp: false }];
    await act(async () => render(<App />, host)); await flush();
    expect(host.querySelector(".top")).toBeNull();
    expect(host.querySelector(".intro")).toBeNull();
    expect(host.querySelector("footer")).toBeNull();
    expect(host.querySelector("#library-title")?.textContent).toContain("Items");
    expect(host.querySelector(".heading-actions .status")).toBeTruthy();
    expect(mock.setTitle).toHaveBeenLastCalledWith("All", "Vault");
    await act(async () => host.querySelector<HTMLButtonElement>(".item")!.click());
    expect(mock.setTitle).toHaveBeenLastCalledWith("Work", "Vault");
  } finally { parent.mockRestore(); }
});

it("keeps the standalone brand header outside the shell", async () => {
  await act(async () => render(<App />, host)); await flush();
  expect(host.querySelector(".top .brand")?.textContent).toContain("VAULT");
  expect(host.querySelector(".intro")).toBeTruthy();
});
