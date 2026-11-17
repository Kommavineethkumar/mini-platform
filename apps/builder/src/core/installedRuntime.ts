import type { VisualBlock } from "./visual";
import type { visualRuntime } from "./visualRuntime";

/** Self-contained runtime for packages produced without a local JavaScript toolchain. */
export function installedRuntime(
  blocks: VisualBlock[],
  mount: typeof visualRuntime,
  preact: {
    h: Parameters<typeof visualRuntime>[2];
    render: Parameters<typeof visualRuntime>[3];
  },
  hooks: { useState: Parameters<typeof visualRuntime>[4] },
) {
  let init: { hostUrl: string; token: string; context: unknown } | null = null;
  let resolveReady: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });
  const hello = () => parent.postMessage({ mini: 1, type: "hello" }, "*");
  const retry = setInterval(hello, 500);
  const timeout = setTimeout(() => {
    clearInterval(retry);
    resolveReady();
  }, 5000);
  addEventListener("message", (event) => {
    const data: unknown = event.data;
    if (
      event.source !== parent ||
      !data ||
      typeof data !== "object" ||
      !("mini" in data) ||
      data.mini !== 1 ||
      !("type" in data)
    )
      return;
    if (
      data.type === "init" &&
      "token" in data &&
      typeof data.token === "string" &&
      "hostUrl" in data &&
      typeof data.hostUrl === "string" &&
      /^https?:\/\//.test(data.hostUrl)
    ) {
      init = {
        hostUrl: data.hostUrl,
        token: data.token,
        context: "context" in data ? data.context : undefined,
      };
      document.documentElement.classList.toggle(
        "dark",
        "theme" in data && data.theme === "dark",
      );
      clearInterval(retry);
      clearTimeout(timeout);
      resolveReady();
    }
    if (data.type === "theme")
      document.documentElement.classList.toggle(
        "dark",
        "theme" in data && data.theme === "dark",
      );
    if (data.type === "context" && init && "context" in data)
      init.context = data.context;
  });
  hello();
  const mini = {
    call: async (action: string, input: unknown) => {
      await ready;
      if (!init)
        throw Error("Open this app inside Mini to use its connected actions.");
      const response = await fetch(init.hostUrl + "/api/v1/actions/invoke", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${init.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action,
          input,
          context: init.context,
          waitMs: 15000,
        }),
      });
      const data: unknown = await response.json();
      if (
        !response.ok ||
        !data ||
        typeof data !== "object" ||
        !("status" in data) ||
        data.status !== "ok"
      ) {
        if (
          data &&
          typeof data === "object" &&
          "error" in data &&
          data.error &&
          typeof data.error === "object" &&
          "message" in data.error
        )
          throw Error(String(data.error.message));
        throw Error("Waiting for approval in Mini.");
      }
      return "output" in data ? data.output : null;
    },
  };
  mount(blocks, mini, preact.h, preact.render, hooks.useState);
}
