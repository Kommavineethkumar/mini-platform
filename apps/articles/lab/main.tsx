// The preview: the real App over lab/fake.ts, in a frame whose width and theme can be changed. Built to one file by lab/build.mjs.
// In the address: #dark=1 &width=380|900|1400 &bar=0 &scene=first|quiet|marks|plays|playsshort|playsoffline|offline|short|shortnone|shortwait &params={"tab":"saved"}
import "@mini/kit";
import { Button, Segmented } from "@mini/kit";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { App } from "../src/ui/App";
import "../src/styles.css";
import "../src/ui/front/front.css";
import "./lab.css";
import { BROUGHT } from "./lists";
import { fake, play, query } from "./mini";
import { fakeVoice } from "./voice";

// For the scripts that take pictures of it: a list to paste.
Object.assign(window, { BROUGHT });

if (!window.speechSynthesis) {
  const { engine, Utterance } = fakeVoice({ letter: 60 });
  Object.assign(window, { speechSynthesis: engine, SpeechSynthesisUtterance: Utterance });
}

function Lab() {
  const [dark, setDark] = useState(query.get("dark") === "1" ? "dark" : "light");
  const [width, setWidth] = useState(query.get("width") ?? "full");
  const [scene, setScene] = useState(query.get("scene") ?? "sample");
  useEffect(() => { document.documentElement.classList.toggle("dark", dark === "dark"); }, [dark]);
  return (
    <div class="lab">
      {query.get("bar") !== "0" && (
        <div class="lab-bar">
          <Segmented kind="choice" label="Theme" value={dark} onChange={setDark} items={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
          <Segmented kind="choice" label="Width" value={width} onChange={setWidth} items={[{ value: "380", label: "380" }, { value: "520", label: "520" }, { value: "900", label: "900" }, { value: "1400", label: "1400" }, { value: "full", label: "Full" }]} />
          <Segmented kind="choice" label="Scene" value={scene} onChange={(v) => { play(v); setScene(v); }} items={[{ value: "sample", label: "Sample" }, { value: "first", label: "First visit" }, { value: "quiet", label: "All read" }, { value: "words", label: "Words" }, { value: "marks", label: "Highlights" }, { value: "plays", label: "Videos" }, { value: "offline", label: "No connection" }, { value: "short", label: "Short version" }]} />
          <Button size="sm" onClick={() => fake.go({ add: "fernandink.example" })}>Try Add</Button>
        </div>
      )}
      <div class="lab-frame" style={width === "full" ? undefined : { width: `${width}px` }}><App key={scene} /></div>
    </div>
  );
}
render(<Lab />, document.getElementById("app") ?? document.body);
