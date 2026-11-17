import type { VisualBlock } from "./visual";
/** Plain JavaScript after compilation; shared by the source export and ready-to-install package. */
export function visualRuntime(
  blocks: VisualBlock[],
  mini: { call(action: string, input: unknown): Promise<unknown> },
  h: (...args: any[]) => any,
  render: (node: any, root: HTMLElement) => void,
  useState: (initial: string) => [string, (next: string) => void],
) {
  function App() {
    const [message, setMessage] = useState("");
    const run = async (block: VisualBlock, form?: HTMLFormElement) => {
      if (!block.action) {
        setMessage("Connect an action in Builder first.");
        return;
      }
      setMessage("Running…");
      try {
        const fields = form ? Object.fromEntries(new FormData(form)) : {};
        const result = await mini.call(block.action, {
          ...block.input,
          ...fields,
        });
        setMessage(
          typeof result === "string" ? result : JSON.stringify(result),
        );
      } catch (error) {
        setMessage(error instanceof Error ? error.message : String(error));
      }
    };
    return h(
      "main",
      { style: { padding: 24, maxWidth: 800, margin: "auto" } },
      ...blocks.map((block) => {
        const button = () =>
          h(
            "button",
            {
              onClick: () => void run(block),
              style: {
                background: block.color,
                color: "white",
                padding: 12,
                border: 0,
                borderRadius: 10,
              },
            },
            block.text,
          );
        let content;
        switch (block.kind) {
          case "Hero":
            content = h("h1", null, block.text);
            break;
          case "Metric":
            content = h(
              "strong",
              { style: { fontSize: 32, color: block.color } },
              block.text,
            );
            break;
          case "Button":
            content = button();
            break;
          case "Form":
            content = h(
              "form",
              {
                onSubmit: (event: Event) => {
                  event.preventDefault();
                  void run(block, event.currentTarget as HTMLFormElement);
                },
              },
              h(
                "label",
                null,
                block.text,
                h("input", {
                  name: "text",
                  required: true,
                  placeholder: "Your answer",
                }),
              ),
              h("button", { type: "submit" }, "Submit"),
            );
            break;
          case "List":
            content = h(
              "ul",
              null,
              ...block.text.split("\n").map((text) => h("li", null, text)),
            );
            break;
          case "Chart":
            content = h(
              "div",
              {
                "aria-label": block.text,
                style: {
                  display: "flex",
                  gap: 8,
                  height: 100,
                  alignItems: "end",
                },
              },
              ...[40, 70, 55, 90].map((height) =>
                h("span", {
                  style: { background: block.color, height, width: 32 },
                }),
              ),
            );
            break;
          default:
            content = h("p", null, block.text);
        }
        return h(
          "section",
          {
            key: block.id,
            style: {
              padding: block.padding,
              textAlign: block.align,
              borderRadius: 16,
              border: "1px solid #8883",
              marginBottom: 12,
            },
          },
          content,
          block.action && !["Button", "Form"].includes(block.kind)
            ? h("button", { onClick: () => void run(block) }, "Refresh data")
            : null,
        );
      }),
      h(
        "output",
        { role: "status", style: { whiteSpace: "pre-wrap" } },
        message,
      ),
    );
  }
  render(h(App, null), document.getElementById("app")!);
}
