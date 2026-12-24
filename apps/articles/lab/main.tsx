// The preview: the real App over lab/fake.ts, in a frame whose width and theme can be changed. Built to one file by lab/build.mjs.
// In the address: #dark=1 &width=380|900|1400 &bar=0 &scene=first|quiet|offline &params={"tab":"saved"}
import "@mini/kit";
import { Button, Segmented } from "@mini/kit";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { App } from "../src/ui/App";
import "../src/styles.css";
import "./lab.css";
import { BROUGHT } from "./lists";
import { fake, query } from "./mini";

// For the scripts that take pictures of it: a list to paste.
Object.assign(window, { BROUGHT });

const again = (change: Record<string, string>) => { const q = new URLSearchParams(location.hash.slice(1)); for (const [k, v] of Object.entries(change)) if (v) q.set(k, v); else q.delete(k); location.hash = q.toString(); location.reload(); };
function Lab() {
  const [dark, setDark] = useState(query.get("dark") === "1" ? "dark" : "light");
  const [width, setWidth] = useState(query.get("width") ?? "full");
  useEffect(() => { document.documentElement.classList.toggle("dark", dark === "dark"); }, [dark]);
  return (
    <div class="lab">
      {query.get("bar") !== "0" && (
        <div class="lab-bar">
          <Segmented kind="choice" label="Theme" value={dark} onChange={setDark} items={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
          <Segmented kind="choice" label="Width" value={width} onChange={setWidth} items={[{ value: "380", label: "380" }, { value: "520", label: "520" }, { value: "900", label: "900" }, { value: "1400", label: "1400" }, { value: "full", label: "Full" }]} />
          <Segmented kind="choice" label="Scene" value={query.get("scene") ?? "sample"} onChange={(v) => again({ scene: v === "sample" ? "" : v })} items={[{ value: "sample", label: "Sample" }, { value: "first", label: "First visit" }, { value: "quiet", label: "All read" }, { value: "offline", label: "No connection" }]} />
          <Button size="sm" onClick={() => fake.go({ add: "fernandink.example" })}>Try Add</Button>
        </div>
      )}
      <div class="lab-frame" style={width === "full" ? undefined : { width: `${width}px` }}><App /></div>
    </div>
  );
}
render(<Lab />, document.getElementById("app") ?? document.body);
