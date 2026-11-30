const assert = require("node:assert/strict");
const test = require("node:test");
const { findPattern, repair } = require("../assets/workspace-watermark.js");

const glyphs = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  "2": ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
  "6": ["01111", "10000", "10000", "11110", "10001", "10001", "01110"],
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
};

function fixture({ slope = -.27, repeat = true } = {}) {
  const width = 960, height = 690, pitchX = 192, pitchY = 224;
  const data = new Uint8ClampedArray(width * height * 4);
  const pixel = (x, y) => 4 * (y * width + x);
  function fill(x, y, w, h, color) {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) data.set([...color, 255], pixel(xx, yy));
    }
  }
  fill(0, 0, width, height, [249, 249, 249]);
  fill(43, 366, 314, 69, [213, 229, 250]);
  fill(504, 473, 329, 106, [233, 233, 233]);
  fill(119, 386, 43, 30, [30, 31, 34]);
  fill(581, 487, 43, 27, [41, 42, 45]);
  const before = data.slice();
  const ink = new Set();
  for (let column = 0; column < (repeat ? width / pitchX : 1); column++) {
    for (let row = -1; row < (repeat ? 4 : 1); row++) {
      for (const [label, top] of [["MIRA RAY MIRA", 92], ["2026 0626", 121]]) {
        for (const [i, letter] of [...label].entries()) {
          const glyph = glyphs[letter];
          if (!glyph) continue;
          for (const [line, bits] of glyph.entries()) {
            for (const [dot, on] of [...bits].entries()) {
              if (on !== "1") continue;
              for (let dy = 0; dy < 2; dy++) {
                for (let dx = 0; dx < 2; dx++) {
                  const localX = 6 + i * 12 + dot * 2 + dx;
                  const x = column * pitchX + localX;
                  const y = top + row * pitchY + (column % 2) * (pitchY / 2) + 2 * line + dy +
                    Math.round(localX * slope);
                  if (x < 0 || y < 0 || x >= width || y >= height) continue;
                  const at = pixel(x, y);
                  for (let c = 0; c < 3; c++) data[at + c] -= 13;
                  ink.add(at);
                }
              }
            }
          }
        }
      }
    }
  }
  return { pixels: { width, height, data }, before, ink, pixel, pitchX, pitchY };
}

test("registers a staggered diagonal watermark and erases its identity strokes on flat surfaces", () => {
  const { pixels, before, ink, pixel, pitchX, pitchY } = fixture();
  const pattern = findPattern(pixels, { x0: 295, x1: pixels.width });
  assert(pattern);
  assert.equal(pattern.tile.x, pitchX);
  assert.equal(pattern.tile.y, pitchY);
  repair(pixels, pattern);

  const neutralInk = [...ink].filter(at => before[at] === 249 && before[at + 1] === 249);
  const stillReadable = neutralInk.filter(at => before[at] - pixels.data[at] > 4);
  assert(stillReadable.length < .07 * neutralInk.length);
  for (const [x, y] of [[138, 402], [608, 500], [910, 85], [354, 430], [512, 473]]) {
    const at = pixel(x, y);
    assert.deepEqual(pixels.data.slice(at, at + 4), before.slice(at, at + 4));
  }
});

test("does not identify horizontal repeated labels or a single angled stamp as a tiled watermark", () => {
  assert.equal(findPattern(fixture({ slope: 0 }).pixels), null);
  assert.equal(findPattern(fixture({ repeat: false }).pixels), null);
});
