// Pins what the canvas paints and what the SVG export writes today for one board holding every kind of shape, so
// the restructuring that follows can be shown to change neither.
import { describe, expect, it } from "vitest";
import { exportSvg } from "../src/exportSvg";
import { draw } from "../src/render";
import { Layout } from "../src/spatial";
import { FIXED_MEASURE, FIXED_PALETTE, allKindsDoc, recorder, sceneOf } from "./fixtures/boards";

describe("the picture of a board today", () => {
  it("draw call log for the nine kinds and two connectors", () => {
    const { g, calls } = recorder();
    draw(g, sceneOf(new Layout(allKindsDoc())), { x: 0, y: 0, zoom: 1 }, { w: 800, h: 600, dpr: 1 }, FIXED_PALETTE);
    expect(calls).toMatchInlineSnapshot(`
      [
        {
          "args": [],
          "op": "resetTransform",
        },
        {
          "args": [
            0,
            0,
            0,
            0,
          ],
          "op": "clearRect",
        },
        {
          "args": [
            1,
            0,
            0,
            1,
            0,
            0,
          ],
          "op": "setTransform",
        },
        {
          "args": [
            "white",
          ],
          "op": "=fillStyle",
        },
        {
          "args": [
            0,
            0,
            800,
            600,
          ],
          "op": "fillRect",
        },
        {
          "args": [
            1,
            0,
            0,
            1,
            -0,
            -0,
          ],
          "op": "setTransform",
        },
        {
          "args": [],
          "op": "save",
        },
        {
          "args": [],
          "op": "beginPath",
        },
        {
          "args": [
            40,
            40,
            120,
            80,
          ],
          "op": "rect",
        },
        {
          "args": [
            "white",
          ],
          "op": "=fillStyle",
        },
        {
          "args": [],
          "op": "fill",
        },
        {
          "args": [
            1,
          ],
          "op": "=lineWidth",
        },
        {
          "args": [
            "black",
          ],
          "op": "=strokeStyle",
        },
        {
          "args": [],
          "op": "stroke",
        },
        {
          "args": [
            "16px sans-serif",
          ],
          "op": "=font",
        },
        {
          "args": [],
          "op": "save",
        },
        {
          "args": [],
          "op": "beginPath",
        },
        {
          "args": [
            40,
            40,
            120,
            80,
          ],
          "op": "rect",
        },
        {
          "args": [],
          "op": "clip",
        },
        {
          "args": [
            "black",
          ],
          "op": "=fillStyle",
        },
        {
          "args": [
            "center",
          ],
          "op": "=textAlign",
        },
        {
          "args": [
            "middle",
          ],
          "op": "=textBaseline",
        },
        {
          "args": [
            "rect",
            100,
            80,
          ],
          "op": "fillText",
        },
        {
          "args": [],
          "op": "restore",
        },
        {
          "args": [],
          "op": "restore",
        },
        {
          "args": [],
          "op": "save",
        },
        {
          "args": [],
          "op": "beginPath",
        },
        {
          "args": [
            300,
            80,
            60,
            40,
            0,
            0,
            6.283185307179586,
          ],
          "op": "ellipse",
        },
        {
          "args": [
            "white",
          ],
          "op": "=fillStyle",
        },
        {
          "args": [],
          "op": "fill",
        },
        {
          "args": [
            1,
          ],
          "op": "=lineWidth",
        },
        {
          "args": [
            "black",
          ],
          "op": "=strokeStyle",
        },
        {
          "args": [],
          "op": "stroke",
        },
        {
          "args": [
            "16px sans-serif",
          ],
          "op": "=font",
        },
        {
          "args": [],
          "op": "save",
        },
        {
          "args": [],
          "op": "beginPath",
        },
        {
          "args": [
            240,
            40,
            120,
            80,
          ],
          "op": "rect",
        },
        {
          "args": [],
          "op": "clip",
        },
        {
          "args": [
            "black",
          ],
          "op": "=fillStyle",
        },
        {
          "args": [
            "center",
          ],
          "op": "=textAlign",
        },
        {
          "args": [
            "middle",
          ],
          "op": "=textBaseline",
        },
        {
          "args": [
            "ellipse",
            300,
            80,
          ],
          "op": "fillText",
        },
        {
          "args": [],
          "op": "restore",
        },
        {
          "args": [],
          "op": "restore",
        },
        {
          "args": [],
          "op": "save",
        },
        {
          "args": [],
          "op": "beginPath",
        },
        {
          "args": [
            440,
            40,
            120,
            80,
          ],
          "op": "rect",
        },
        {
          "args": [
            "black",
          ],
          "op": "=fillStyle",
        },
        {
          "args": [
            "16px sans-serif",
          ],
          "op": "=font",
        },
        {
          "args": [
            "top",
          ],
          "op": "=textBaseline",
        },
        {
          "args": [],
          "op": "save",
        },
        {
          "args": [],
          "op": "beginPath",
        },
        {
          "args": [
            440,
            40,
            120,
            80,
          ],
          "op": "rect",
        },
        {
          "args": [],
          "op": "clip",
        },
        {
          "args": [
            "text",
            440,
            40,
          ],
          "op": "fillText",
        },
        {
          "args": [],
          "op": "restore",
        },
        {
          "args": [],
          "op": "restore",
        },
        {
          "args": [],
          "op": "save",
        },
        {
          "args": [],
          "op": "beginPath",
        },
        {
          "args": [
            40,
            190,
            120,
            80,
          ],
          "op": "rect",
        },
        {
          "args": [
            "white",
          ],
          "op": "=fillStyle",
        },
        {
          "args": [],
          "op": "fill",
        },
        {
          "args": [
            1,
          ],
          "op": "=lineWidth",
        },
        {
          "args": [
            "black",
          ],
          "op": "=strokeStyle",
        },
        {
          "args": [],
          "op": "stroke",
        },
        {
          "args": [
            "gray",
          ],
          "op": "=fillStyle",
        },
        {
          "args": [
            "12px sans-serif",
          ],
          "op": "=font",
        },
        {
          "args": [
            "bottom",
          ],
          "op": "=textBaseline",
        },
        {
          "args": [
            "frame",
            40,
            186,
          ],
          "op": "fillText",
        },
        {
          "args": [],
          "op": "restore",
        },
        {
          "args": [],
          "op": "save",
        },
        {
          "args": [],
          "op": "beginPath",
        },
        {
          "args": [
            300,
            190,
          ],
          "op": "moveTo",
        },
        {
          "args": [
            360,
            230,
          ],
          "op": "lineTo",
        },
        {
          "args": [
            300,
            270,
          ],
          "op": "lineTo",
        },
        {
          "args": [
            240,
            230,
          ],
          "op": "lineTo",
        },
        {
          "args": [],
          "op": "closePath",
        },
        {
          "args": [
            "white",
          ],
          "op": "=fillStyle",
        },
        {
          "args": [],
          "op": "fill",
        },
        {
          "args": [
            1,
          ],
          "op": "=lineWidth",
        },
        {
          "args": [
            "black",
          ],
          "op": "=strokeStyle",
        },
        {
          "args": [],
          "op": "stroke",
        },
        {
          "args": [
            "16px sans-serif",
          ],
          "op": "=font",
        },
        {
          "args": [],
          "op": "save",
        },
        {
          "args": [],
          "op": "beginPath",
        },
        {
          "args": [
            240,
            190,
            120,
            80,
          ],
          "op": "rect",
        },
        {
          "args": [],
          "op": "clip",
        },
        {
          "args": [
            "black",
          ],
          "op": "=fillStyle",
        },
        {
          "args": [
            "center",
          ],
          "op": "=textAlign",
        },
        {
          "args": [
            "middle",
          ],
          "op": "=textBaseline",
        },
        {
          "args": [
            "diamond",
            300,
            230,
          ],
          "op": "fillText",
        },
        {
          "args": [],
          "op": "restore",
        },
        {
          "args": [],
          "op": "restore",
        },
        {
          "args": [],
          "op": "save",
        },
        {
          "args": [],
          "op": "beginPath",
        },
        {
          "args": [
            480,
            190,
          ],
          "op": "moveTo",
        },
        {
          "args": [
            520,
            190,
          ],
          "op": "lineTo",
        },
        {
          "args": [
            520,
            230,
            40,
            -1.5707963267948966,
            0,
          ],
          "op": "arc",
        },
        {
          "args": [
            560,
            230,
          ],
          "op": "lineTo",
        },
        {
          "args": [
            520,
            230,
            40,
            0,
            1.5707963267948966,
          ],
          "op": "arc",
        },
        {
          "args": [
            480,
            270,
          ],
          "op": "lineTo",
        },
        {
          "args": [
            480,
            230,
            40,
            1.5707963267948966,
            3.141592653589793,
          ],
          "op": "arc",
        },
        {
          "args": [
            440,
            230,
          ],
          "op": "lineTo",
        },
        {
          "args": [
            480,
            230,
            40,
            3.141592653589793,
            4.71238898038469,
          ],
          "op": "arc",
        },
        {
          "args": [],
          "op": "closePath",
        },
        {
          "args": [
            "white",
          ],
          "op": "=fillStyle",
        },
        {
          "args": [],
          "op": "fill",
        },
        {
          "args": [
            1,
          ],
          "op": "=lineWidth",
        },
        {
          "args": [
            "black",
          ],
          "op": "=strokeStyle",
        },
        {
          "args": [],
          "op": "stroke",
        },
        {
          "args": [
            "16px sans-serif",
          ],
          "op": "=font",
        },
        {
          "args": [],
          "op": "save",
        },
        {
          "args": [],
          "op": "beginPath",
        },
        {
          "args": [
            440,
            190,
            120,
            80,
          ],
          "op": "rect",
        },
        {
          "args": [],
          "op": "clip",
        },
        {
          "args": [
            "black",
          ],
          "op": "=fillStyle",
        },
        {
          "args": [
            "center",
          ],
          "op": "=textAlign",
        },
        {
          "args": [
            "middle",
          ],
          "op": "=textBaseline",
        },
        {
          "args": [
            "pill",
            500,
            230,
          ],
          "op": "fillText",
        },
        {
          "args": [],
          "op": "restore",
        },
        {
          "args": [],
          "op": "restore",
        },
        {
          "args": [],
          "op": "save",
        },
        {
          "args": [],
          "op": "beginPath",
        },
        {
          "args": [
            70,
            340,
          ],
          "op": "moveTo",
        },
        {
          "args": [
            130,
            340,
          ],
          "op": "lineTo",
        },
        {
          "args": [
            160,
            380,
          ],
          "op": "lineTo",
        },
        {
          "args": [
            130,
            420,
          ],
          "op": "lineTo",
        },
        {
          "args": [
            70,
            420,
          ],
          "op": "lineTo",
        },
        {
          "args": [
            40,
            380,
          ],
          "op": "lineTo",
        },
        {
          "args": [],
          "op": "closePath",
        },
        {
          "args": [
            "white",
          ],
          "op": "=fillStyle",
        },
        {
          "args": [],
          "op": "fill",
        },
        {
          "args": [
            1,
          ],
          "op": "=lineWidth",
        },
        {
          "args": [
            "black",
          ],
          "op": "=strokeStyle",
        },
        {
          "args": [],
          "op": "stroke",
        },
        {
          "args": [
            "16px sans-serif",
          ],
          "op": "=font",
        },
        {
          "args": [],
          "op": "save",
        },
        {
          "args": [],
          "op": "beginPath",
        },
        {
          "args": [
            40,
            340,
            120,
            80,
          ],
          "op": "rect",
        },
        {
          "args": [],
          "op": "clip",
        },
        {
          "args": [
            "black",
          ],
          "op": "=fillStyle",
        },
        {
          "args": [
            "center",
          ],
          "op": "=textAlign",
        },
        {
          "args": [
            "middle",
          ],
          "op": "=textBaseline",
        },
        {
          "args": [
            "hexagon",
            100,
            380,
          ],
          "op": "fillText",
        },
        {
          "args": [],
          "op": "restore",
        },
        {
          "args": [],
          "op": "restore",
        },
        {
          "args": [],
          "op": "save",
        },
        {
          "args": [],
          "op": "beginPath",
        },
        {
          "args": [
            240,
            352,
          ],
          "op": "moveTo",
        },
        {
          "args": [
            300,
            352,
            60,
            12,
            0,
            3.141592653589793,
            0,
          ],
          "op": "ellipse",
        },
        {
          "args": [
            360,
            408,
          ],
          "op": "lineTo",
        },
        {
          "args": [
            300,
            408,
            60,
            12,
            0,
            0,
            3.141592653589793,
          ],
          "op": "ellipse",
        },
        {
          "args": [],
          "op": "closePath",
        },
        {
          "args": [
            "white",
          ],
          "op": "=fillStyle",
        },
        {
          "args": [],
          "op": "fill",
        },
        {
          "args": [
            1,
          ],
          "op": "=lineWidth",
        },
        {
          "args": [
            "black",
          ],
          "op": "=strokeStyle",
        },
        {
          "args": [],
          "op": "stroke",
        },
        {
          "args": [],
          "op": "beginPath",
        },
        {
          "args": [
            300,
            352,
            60,
            12,
            0,
            0,
            3.141592653589793,
          ],
          "op": "ellipse",
        },
        {
          "args": [],
          "op": "stroke",
        },
        {
          "args": [
            "16px sans-serif",
          ],
          "op": "=font",
        },
        {
          "args": [],
          "op": "save",
        },
        {
          "args": [],
          "op": "beginPath",
        },
        {
          "args": [
            240,
            340,
            120,
            80,
          ],
          "op": "rect",
        },
        {
          "args": [],
          "op": "clip",
        },
        {
          "args": [
            "black",
          ],
          "op": "=fillStyle",
        },
        {
          "args": [
            "center",
          ],
          "op": "=textAlign",
        },
        {
          "args": [
            "middle",
          ],
          "op": "=textBaseline",
        },
        {
          "args": [
            "cylinder",
            300,
            380,
          ],
          "op": "fillText",
        },
        {
          "args": [],
          "op": "restore",
        },
        {
          "args": [],
          "op": "restore",
        },
        {
          "args": [],
          "op": "save",
        },
        {
          "args": [],
          "op": "beginPath",
        },
        {
          "args": [
            440,
            340,
            120,
            80,
          ],
          "op": "rect",
        },
        {
          "args": [
            "white",
          ],
          "op": "=fillStyle",
        },
        {
          "args": [],
          "op": "fill",
        },
        {
          "args": [
            "16px sans-serif",
          ],
          "op": "=font",
        },
        {
          "args": [],
          "op": "save",
        },
        {
          "args": [],
          "op": "beginPath",
        },
        {
          "args": [
            440,
            340,
            120,
            80,
          ],
          "op": "rect",
        },
        {
          "args": [],
          "op": "clip",
        },
        {
          "args": [
            "black",
          ],
          "op": "=fillStyle",
        },
        {
          "args": [
            "center",
          ],
          "op": "=textAlign",
        },
        {
          "args": [
            "middle",
          ],
          "op": "=textBaseline",
        },
        {
          "args": [
            "sticky",
            500,
            380,
          ],
          "op": "fillText",
        },
        {
          "args": [],
          "op": "restore",
        },
        {
          "args": [],
          "op": "restore",
        },
        {
          "args": [],
          "op": "save",
        },
        {
          "args": [
            "black",
          ],
          "op": "=strokeStyle",
        },
        {
          "args": [
            "black",
          ],
          "op": "=fillStyle",
        },
        {
          "args": [
            1.5,
          ],
          "op": "=lineWidth",
        },
        {
          "args": [
            "round",
          ],
          "op": "=lineJoin",
        },
        {
          "args": [
            "round",
          ],
          "op": "=lineCap",
        },
        {
          "args": [],
          "op": "beginPath",
        },
        {
          "args": [
            160,
            80,
          ],
          "op": "moveTo",
        },
        {
          "args": [
            240,
            80,
          ],
          "op": "lineTo",
        },
        {
          "args": [],
          "op": "stroke",
        },
        {
          "args": [
            [],
          ],
          "op": "setLineDash",
        },
        {
          "args": [],
          "op": "beginPath",
        },
        {
          "args": [
            240,
            80,
          ],
          "op": "moveTo",
        },
        {
          "args": [
            230,
            84.5,
          ],
          "op": "lineTo",
        },
        {
          "args": [
            230,
            75.5,
          ],
          "op": "lineTo",
        },
        {
          "args": [],
          "op": "closePath",
        },
        {
          "args": [],
          "op": "fill",
        },
        {
          "args": [],
          "op": "restore",
        },
        {
          "args": [],
          "op": "save",
        },
        {
          "args": [
            "black",
          ],
          "op": "=strokeStyle",
        },
        {
          "args": [
            "black",
          ],
          "op": "=fillStyle",
        },
        {
          "args": [
            1.5,
          ],
          "op": "=lineWidth",
        },
        {
          "args": [
            "round",
          ],
          "op": "=lineJoin",
        },
        {
          "args": [
            "round",
          ],
          "op": "=lineCap",
        },
        {
          "args": [],
          "op": "beginPath",
        },
        {
          "args": [
            360,
            230,
          ],
          "op": "moveTo",
        },
        {
          "args": [
            440,
            230,
          ],
          "op": "lineTo",
        },
        {
          "args": [],
          "op": "stroke",
        },
        {
          "args": [
            [],
          ],
          "op": "setLineDash",
        },
        {
          "args": [],
          "op": "restore",
        },
      ]
    `);
  });

  it("SVG for the board scope", () => {
    expect(exportSvg(allKindsDoc(), { kind: "board" }, { palette: FIXED_PALETTE, text: FIXED_MEASURE })).toMatchInlineSnapshot(`
      "<svg xmlns="http://www.w3.org/2000/svg" width="552" height="412" viewBox="24 24 552 412">
      <rect x="40" y="40" width="120" height="80" fill="white" stroke="black" stroke-width="1"/>
      <clipPath id="clip1"><rect x="40" y="40" width="120" height="80"/></clipPath>
      <text clip-path="url(#clip1)" text-anchor="middle" font-family="sans-serif" font-size="16" fill="black" xml:space="preserve"><tspan x="100" y="84.8">rect</tspan></text>
      <ellipse cx="300" cy="80" rx="60" ry="40" fill="white" stroke="black" stroke-width="1"/>
      <clipPath id="clip2"><rect x="240" y="40" width="120" height="80"/></clipPath>
      <text clip-path="url(#clip2)" text-anchor="middle" font-family="sans-serif" font-size="16" fill="black" xml:space="preserve"><tspan x="300" y="84.8">ellipse</tspan></text>
      <clipPath id="clip3"><rect x="440" y="40" width="120" height="80"/></clipPath>
      <text clip-path="url(#clip3)" font-family="sans-serif" font-size="16" fill="black" xml:space="preserve"><tspan x="440" y="52.8">text</tspan></text>
      <rect x="40" y="190" width="120" height="80" fill="white" stroke="black" stroke-width="1"/>
      <text x="40" y="183.6" font-family="sans-serif" font-size="12" fill="gray" xml:space="preserve">frame</text>
      <polygon points="300,190 360,230 300,270 240,230" fill="white" stroke="black" stroke-width="1"/>
      <clipPath id="clip4"><rect x="240" y="190" width="120" height="80"/></clipPath>
      <text clip-path="url(#clip4)" text-anchor="middle" font-family="sans-serif" font-size="16" fill="black" xml:space="preserve"><tspan x="300" y="234.8">diamond</tspan></text>
      <rect x="440" y="190" width="120" height="80" rx="40" ry="40" fill="white" stroke="black" stroke-width="1"/>
      <clipPath id="clip5"><rect x="440" y="190" width="120" height="80"/></clipPath>
      <text clip-path="url(#clip5)" text-anchor="middle" font-family="sans-serif" font-size="16" fill="black" xml:space="preserve"><tspan x="500" y="234.8">pill</tspan></text>
      <polygon points="70,340 130,340 160,380 130,420 70,420 40,380" fill="white" stroke="black" stroke-width="1"/>
      <clipPath id="clip6"><rect x="40" y="340" width="120" height="80"/></clipPath>
      <text clip-path="url(#clip6)" text-anchor="middle" font-family="sans-serif" font-size="16" fill="black" xml:space="preserve"><tspan x="100" y="384.8">hexagon</tspan></text>
      <path d="M 240 352 A 60 12 0 0 1 360 352 L 360 408 A 60 12 0 0 1 240 408 Z" fill="white" stroke="black" stroke-width="1"/>
      <path d="M 360 352 A 60 12 0 0 1 240 352" fill="none" stroke="black" stroke-width="1"/>
      <clipPath id="clip7"><rect x="240" y="340" width="120" height="80"/></clipPath>
      <text clip-path="url(#clip7)" text-anchor="middle" font-family="sans-serif" font-size="16" fill="black" xml:space="preserve"><tspan x="300" y="384.8">cylinder</tspan></text>
      <rect x="440" y="340" width="120" height="80" fill="white"/>
      <clipPath id="clip8"><rect x="440" y="340" width="120" height="80"/></clipPath>
      <text clip-path="url(#clip8)" text-anchor="middle" font-family="sans-serif" font-size="16" fill="black" xml:space="preserve"><tspan x="500" y="384.8">sticky</tspan></text>
      <polyline points="160,80 240,80" fill="none" stroke="black" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>
      <polygon points="240,80 230,84.5 230,75.5" fill="black" stroke="black" stroke-width="1.5" stroke-linejoin="round"/>
      <polyline points="360,230 440,230" fill="none" stroke="black" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>
      </svg>
      "
    `);
  });
});
