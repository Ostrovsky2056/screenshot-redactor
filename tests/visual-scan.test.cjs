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

test("keeps faces inside a chat video out of the avatar masks", async t => {
  const width = 240, height = 210;
  const pixels = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(247) };
  const canvas = { width, height, getContext: () => ({ getImageData: () => pixels }) };
  const video = { x0: 46, y0: 51, x1: 149, y1: 174 };
  const videoFace = { originX: 41, originY: 39, width: 109, height: 94 };
  const otherFace = { originX: 183, originY: 163, width: 25, height: 28 };
  global.ChatLayout = { findRegions: () => ({
    avatars: [], associatedNames: [], messages: [], quoteBodies: [], graphics: [video], profiles: [], quoteSenders: [],
    speakerIds: new Map(), artwork: [video],
  }), stickerRegions: () => [], videoRegions: () => [video] };
  global.ChatLayoutModel = {};
  global.HighlightMentions = { findCrops: () => [] };
  t.after(() => {
    delete global.ChatLayout;
    delete global.ChatLayoutModel;
    delete global.HighlightMentions;
  });
  const detector = { detect: () => ({ detections: [videoFace, otherFace].map(boundingBox => ({ boundingBox })) }) };

  const result = await findRegions(canvas, [], detector, () => true);
  assert.deepEqual(result.videos, [video]);
  assert.deepEqual(result.graphics, []);
  assert.equal(result.faceScanIncomplete, false);
  assert.equal(result.avatars.length, 1);
  assert(result.avatars[0].x0 > video.x1);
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

test("rereads the composer placeholder and protects only the recipient", async t => {
  const width = 600, height = 350;
  const pixels = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(247) };
  const canvas = { width, height, getContext: () => ({ getImageData: () => pixels }) };
  const composer = { x0: 80, y0: 287, x1: 592, y1: 341 };
  const crop = { x0: 100, y0: 305, x1: 212, y1: 322 };
  const prefix = "发 送 给 ";
  const title = "一 光 书 屋";
  function line(text) {
    const spans = [...text.matchAll(/\S/gu)].map(({ index }) => ({
      start: index, end: index + 1, box: { x0: 102 + 8 * index, x1: 107 + 8 * index, y0: 306, y1: 320 },
    }));
    return { text, spans, box: { ...spans[0].box, x1: spans.at(-1).box.x1 } };
  }
  for (const span of line(prefix + title).spans) {
    const first = span.start === prefix.length;
    const { x0, x1, y0, y1 } = first ? { ...span.box, x0: 143, y0: 311, y1: 314 } : span.box;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) pixels.data.set([144, 144, 144, 255], (y * width + x) * 4);
    }
  }
  global.ChatLayout = { ...require("../assets/chat-layout.js"), findRegions: () => ({
    avatars: [], associatedNames: [], messages: [], quoteBodies: [], graphics: [], profiles: [], quoteSenders: [],
    speakerIds: new Map(), workspaceComposer: composer, composerTargetCrop: crop,
  }) };
  global.ChatLayoutModel = {};
  global.HighlightMentions = { findCrops: () => [] };
  t.after(() => {
    delete global.ChatLayout;
    delete global.ChatLayoutModel;
    delete global.HighlightMentions;
  });
  const read = text => async areas => {
    assert.deepEqual(areas, [crop]);
    return new Map([[crop, { line: line(text), confidence: 94 }]]);
  };

  const result = await findRegions(canvas, [], null, () => true, null, read(prefix + title));
  assert.deepEqual(result.associatedNames, [{ x0: 143, x1: 203, y0: 306, y1: 320 }]);
  const draft = await findRegions(canvas, [], null, () => true, null, read("这是正在编辑的消息"));
  assert.deepEqual(draft.associatedNames, []);
});
