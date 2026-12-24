import assert from "node:assert/strict";
import { test } from "node:test";
import { check, filesIn, mouseOnly } from "./keyboard-reach.mjs";

const lines = (s) => mouseOnly(s).map((x) => x.line);

test("finds a plain element that only a mouse can press", () => {
  assert.deepEqual(mouseOnly("const a = <div class=\"row\" onClick={() => open(1 > 0)}>Open</div>;"), [{ line: 1, tag: "div" }]);
  assert.deepEqual(lines("const a = (\n  <li\n    class=\"x\"\n    onDblClick={rename}>Name</li>\n);"), [2]);
});

test("leaves controls and what answers to keys alone", () => {
  for (const s of [
    "<button onClick={go}>Go</button>", "<IconButton label=\"Go\" onClick={go} />", "<div role=\"option\" onClick={go}>Go</div>", "<div tabIndex={0} onClick={go} onKeyDown={key}>Go</div>",
    "<div aria-hidden=\"true\" onClick={go} />", "<div {...rest} onClick={go}>Go</div>", "<label onClick={go}>Go</label>",
    "<div onClick={(e) => e.stopPropagation()}><b>x</b></div>", "<div onClick={(e) => { e.stopPropagation(); }} />", "<div class=\"qo-scrim\" onClick={close} />",
  ]) assert.deepEqual(lines(`const a = ${s};`), [], s);
});

test("takes a reason beside the element, not a bare mark", () => {
  assert.deepEqual(lines("const a = <p>\n{/* keys-ok: the button in the row does the same */}\n<div onClick={go}>Go</div></p>;"), []);
  assert.deepEqual(lines("const a = <p>\n{/* biome-ignore lint/a11y/useKeyWithClickEvents: the button in the row does the same */}\n<div onClick={go}>Go</div></p>;"), []);
  assert.deepEqual(lines("const a = <p>\n{/* keys-ok: */}\n<div onClick={go}>Go</div></p>;"), [3]);
});

test("nothing in Mini can be pressed with a mouse only", () => {
  assert.ok(filesIn().length > 1000);
  assert.deepEqual(check().map((x) => `${x.file}:${x.line} <${x.tag}>`), []);
});
