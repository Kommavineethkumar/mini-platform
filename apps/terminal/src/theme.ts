import type { ITheme } from "@xterm/xterm";

const read = (name: string, fallback: string) => {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
};

/** xterm colours from the Mini tokens (light and dark) plus a fixed ANSI palette tuned for each. */
export function termTheme(dark: boolean): ITheme {
  const bg = read("--term-bg", dark ? "#18181c" : "#fbfbfb");
  const fg = read("--term-ink", dark ? "#e6e6ea" : "#1d1d20");
  const ansi = dark
    ? { black: "#2b2b31", red: "#ff706b", green: "#4ddb85", yellow: "#f2c14e", blue: "#7aa7ff", magenta: "#a98bff", cyan: "#5fd3e0", white: "#d0d0d6", brightBlack: "#74747d", brightRed: "#ff8a85", brightGreen: "#7ae8a3", brightYellow: "#f7d27a", brightBlue: "#9dbfff", brightMagenta: "#c0a8ff", brightCyan: "#88e2eb", brightWhite: "#f2f2f4" }
    : { black: "#1d1d20", red: "#cc292e", green: "#178542", yellow: "#946200", blue: "#1f5fd1", magenta: "#7047d6", cyan: "#0b7285", white: "#8e8e97", brightBlack: "#5f5f67", brightRed: "#e5484d", brightGreen: "#2c9f6b", brightYellow: "#b87a00", brightBlue: "#3b7bea", brightMagenta: "#8a5cd6", brightCyan: "#2b8fbd", brightWhite: "#141416" };
  return { background: bg, foreground: fg, cursor: read("--ink", fg), cursorAccent: bg, selectionBackground: dark ? "rgba(108,152,248,.35)" : "rgba(47,111,228,.22)", selectionInactiveBackground: dark ? "rgba(255,255,255,.14)" : "rgba(0,0,0,.10)", ...ansi };
}
