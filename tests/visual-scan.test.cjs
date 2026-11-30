const assert = require("node:assert/strict");
const test = require("node:test");
const { findRegions } = require("../assets/visual-scan.js");

test("keeps a detected face when no supported conversation header is present", async t => {
  global.ChatLayout = require("../assets/chat-layout.js");
  global.ChatLayoutModel = require("../assets/chat-layout-model.js");
  global.HighlightMentions = require("../assets/highlight-mentions.js");
  t.after(() => {
    delete global.ChatLayout;
    delete global.ChatLayoutModel;
    delete global.HighlightMentions;
  });
  const width = 200, height = 160;
  const pixels = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(247) };
  const canvas = { width, height, getContext: () => ({ getImageData: () => pixels }) };
  const face = { originX: 82, originY: 51, width: 24, height: 24 };
  const detector = { detect: () => ({ detections: [{ boundingBox: face }] }) };

  const result = await findRegions(canvas, [], detector, () => true);
  assert.equal(result.header, null);
  assert.equal(result.faceScanIncomplete, false);
  assert.deepEqual(result.avatars, [{ x0: 76, x1: 112, y0: 43.8, y1: 80.28 }]);
});

test("preserves the desktop composer when a large face box crosses into it", async t => {
  const width = 400, height = 240;
  const pixels = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(247) };
  const canvas = { width, height, getContext: () => ({ getImageData: () => pixels }) };
  const composer = { x0: 40, y0: 178, x1: 380, y1: 224 };
  const target = { x0: 80, y0: 193, x1: 138, y1: 209 };
  const face = { originX: 251, originY: 68, width: 24, height: 24 };
  const huge = { originX: 160, originY: 125, width: 130, height: 105 };
  global.ChatLayout = { findRegions: () => ({
    avatars: [], associatedNames: [], messages: [], quoteBodies: [], graphics: [], profiles: [], quoteSenders: [],
    speakerIds: new Map(), workspaceComposer: composer, composerTarget: target,
  }) };
  global.ChatLayoutModel = {};
  global.HighlightMentions = { findCrops: () => [] };
  global.document = { createElement: () => ({ getContext: () => ({ drawImage() {} }) }) };
  t.after(() => {
    delete global.ChatLayout;
    delete global.ChatLayoutModel;
    delete global.HighlightMentions;
    delete global.document;
  });
  const detector = { detect: image => ({ detections: image === canvas
    ? [huge, face].map(boundingBox => ({ boundingBox })) : [] }) };
  const result = await findRegions(canvas, [], detector, () => true);
  assert.equal(result.faceScanIncomplete, false);
  assert.equal(result.avatars.length, 1);
  assert(result.avatars[0].y1 < composer.y0);
  assert.deepEqual(result.associatedNames, [target]);
});

test("rereads a missed sidebar preview and returns only its sender span", async t => {
  const width = 250, height = 200;
  const pixels = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(247) };
  const canvas = { width, height, getContext: () => ({ getImageData: () => pixels }) };
  const crop = { x0: 74, y0: 81, x1: 223, y1: 95 };
  const text = "Ada Lin: Ready for review";
  const spans = [...text.matchAll(/\S/gu)].map(({ index }) => ({
    start: index, end: index + 1, box: { x0: 75 + 6 * index, y0: 82, x1: 80 + 6 * index, y1: 94 },
  }));
  const line = { text, box: { x0: 75, x1: 224, y0: 82, y1: 94 }, spans };
  global.ChatLayout = { ...require("../assets/chat-layout.js"), findRegions: () => ({
    avatars: [], associatedNames: [], messages: [], quoteBodies: [], graphics: [], profiles: [], quoteSenders: [],
    speakerIds: new Map(), sidebarNames: [], sidebarPreviewCrops: [crop],
  }) };
  global.ChatLayoutModel = {};
  global.HighlightMentions = { findCrops: () => [] };
  t.after(() => {
    delete global.ChatLayout;
    delete global.ChatLayoutModel;
    delete global.HighlightMentions;
  });
  const read = async crops => new Map(crops.map(box => [box, { line, confidence: 93 }]));
  const result = await findRegions(canvas, [], null, () => true, null, read);
  assert.deepEqual(result.associatedNames, [{ x0: 75, x1: 116, y0: 82, y1: 94 }]);
});
