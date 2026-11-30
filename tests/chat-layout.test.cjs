const assert = require("node:assert/strict");
const test = require("node:test");
const { findRegions, matchQuoteSpeakers, titleBounds, additionalPortraits, messageSenderLayout, captionNames, stickerRegions,
  videoRegions } = require("../assets/chat-layout.js");
const mentions = require("../assets/chat-mentions.js");
const { boxForRange } = require("../assets/sensitive-text.js");
const model = require("../assets/chat-layout-model.js");

function frame(dark = false, width = 840, height = 440) {
  const data = new Uint8ClampedArray(width * height * 4);
  const background = dark ? [25, 28, 34] : [247, 247, 247];
  const ink = dark ? [224, 224, 224] : [125, 130, 135];
  const lines = [];
  function fill(x, y, w, h, color, radius = 0) {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        const dx = Math.max(0, x + radius - xx, xx - (x + w - 1 - radius));
        const dy = Math.max(0, y + radius - yy, yy - (y + h - 1 - radius));
        if (dx * dx + dy * dy > radius * radius) continue;
        data.set([...color, 255], (yy * width + xx) * 4);
      }
    }
  }
  fill(0, 0, width, height, background);
  function label(text, x, y, recognized = true, size = 12) {
    let index = 0;
    const spans = [];
    Array.from(text).forEach((character, at) => {
      const left = x + at * size;
      if (character.trim()) {
        fill(left + 1, y, size - 3, 13, ink);
        spans.push({ start: index, end: index + character.length, box: { x0: left + 1, y0: y, x1: left + size - 2, y1: y + 13 } });
      }
      index += character.length;
    });
    const box = { x0: spans[0].box.x0, y0: y, x1: spans[spans.length - 1].box.x1, y1: y + 13 };
    if (recognized) lines.push({ box, text, spans });
    return box;
  }
  function avatar(x, y, color) {
    fill(x, y, 48, 48, color, 8);
    fill(x + 13, y + 12, 23, 20, [115, 84, 144], 5);
    fill(x + 15, y + 21, 16, 18, [210, 121, 87], 5);
  }
  return { width, height, data, lines, fill, avatar, label, dark };
}

function covers(list, box) {
  return list.some(other => other.x0 <= box.x0 + 2 && other.x1 >= box.x1 - 2 &&
    other.y0 <= box.y0 + 2 && other.y1 >= box.y1 - 2);
}

for (const dark of [false, true]) {
  test(`${dark ? "dark" : "light"} chat keeps avatars, unlabelled nicknames and quote senders distinct from messages`, () => {
    const pic = frame(dark);
    pic.avatar(22, 30, dark ? [32, 35, 46] : [255, 255, 239]);
    const incomingName = pic.label("mango_7🌙", 89, 32);
    pic.fill(80, 56, 300, 56, dark ? [52, 55, 62] : [230, 231, 235], 9);
    const body = pic.label("龙哥刚刚到了", 100, 76);
    pic.fill(89, 125, 3, 43, dark ? [104, 108, 118] : [205, 205, 205]);
    const quoteLine = pic.label("片羽: 麻烦何姐回复", 100, 135);
    pic.label("我找陈小雨确认", 100, 152);

    pic.avatar(765, 216, dark ? [112, 90, 160] : [130, 175, 208]);
    pic.fill(696, 216, 49, 50, dark ? [57, 94, 82] : [153, 233, 175], 9);
    const shortBody = pic.label("OK", 708, 234);

    const result = findRegions(pic, pic.lines, model);
    assert.equal(result.avatars.length, 2);
    assert(covers(result.avatars, { x0: 22, y0: 30, x1: 70, y1: 78 }));
    assert(covers(result.avatars, { x0: 765, y0: 216, x1: 813, y1: 264 }));
    assert(covers(result.associatedNames, incomingName));
    assert(covers(result.associatedNames, { ...quoteLine, x1: 122 }));
    assert(!covers(result.associatedNames, quoteLine));
    assert(!covers(result.associatedNames, body));
    assert(!covers(result.associatedNames, shortBody));
    assert(covers(result.messages, shortBody));

    assert.deepEqual(result.quoteBodies.map(({ line, start }) => line.text.slice(start).trim()),
      ["麻烦何姐回复", "我找陈小雨确认"]);
    const names = mentions.findRegions(pic.lines, { ...result, participantNames: result.associatedNames });
    for (const [text, name] of [["龙哥刚刚到了", "龙哥"], ["片羽: 麻烦何姐回复", "何姐"], ["我找陈小雨确认", "陈小雨"]]) {
      const line = pic.lines.find(line => line.text === text);
      const start = text.indexOf(name);
      assert(names.some(box => {
        const expected = boxForRange(line, start, start + name.length);
        return box.x0 === expected.x0 && box.x1 === expected.x1 && box.y0 === expected.y0 && box.y1 === expected.y1;
      }));
    }
    assert.equal(names.length, 3);
  });
}

test("grey nickname can be detected from its pixels when OCR misses the line", () => {
  const pic = frame();
  pic.avatar(23, 90, [253, 241, 222]);
  const missedName = pic.label("未读名字", 94, 92, false);
  pic.fill(83, 115, 264, 52, [233, 233, 235], 9);
  pic.label("Message", 104, 136);
  const result = findRegions(pic, pic.lines, model);
  assert(covers(result.associatedNames, missedName));
});

test("makes a nickname box follow the glyphs when OCR includes extra vertical space", () => {
  const pic = frame();
  pic.avatar(22, 30, [216, 170, 122]);
  const expected = pic.label("小松饼", 89, 37);
  pic.fill(90, 30, 33, 1, [125, 130, 135]);
  pic.fill(90, 34, 9, 2, [125, 130, 135]);
  const nickname = pic.lines[0];
  nickname.box = { ...nickname.box, y0: 30, y1: 57 };
  nickname.spans = nickname.spans.map(span => ({ ...span, box: { ...span.box, y0: 30, y1: 57 } }));
  pic.fill(80, 58, 240, 56, [230, 231, 235], 9);
  pic.label("Message", 105, 78);
  const result = findRegions(pic, pic.lines, model);
  assert.deepEqual(result.associatedNames, [{ ...expected, y0: 34 }]);
  assert.equal(result.profiles[0].name.line, nickname);
});

test("a central illustrated icon beside a flat widget does not become a chat avatar", () => {
  const pic = frame();
  pic.avatar(260, 110, [143, 207, 167]);
  pic.fill(319, 118, 145, 50, [227, 233, 242], 10);
  pic.label("Settings", 338, 139);
  const result = findRegions(pic, pic.lines, model);
  assert.deepEqual(result.avatars, []);
  assert.deepEqual(result.associatedNames, []);
});

test("reuses a speaker code on a repeated avatar and matching quote sender", () => {
  const pic = frame();
  const portrait = [128, 178, 214];
  pic.avatar(22, 20, portrait);
  const firstName = pic.label("片 羽", 88, 22);
  pic.fill(80, 45, 234, 55, [230, 231, 235], 9);
  pic.label("刚开始", 100, 65);
  pic.fill(89, 112, 3, 40, [205, 205, 205]);
  const quote = pic.label("片羽：之前的回复", 100, 124);

  pic.avatar(22, 180, [222, 188, 122]);
  pic.label("远岚", 88, 182);
  pic.fill(80, 205, 246, 55, [230, 231, 235], 9);
  pic.label("收到回复", 100, 225);

  pic.avatar(22, 310, portrait);
  pic.fill(80, 310, 232, 52, [230, 231, 235], 9);
  pic.label("再发一次", 100, 329);

  const result = findRegions(pic, pic.lines, model);
  const ordered = [...result.avatars].sort((a, b) => a.y0 - b.y0);
  assert.deepEqual(ordered.map(box => result.speakerIds.get(box)), [0, 1, 0]);
  const nickname = result.associatedNames.find(box => covers([box], firstName));
  const sender = result.associatedNames.find(box => box.y0 === quote.y0);
  assert.equal(result.speakerIds.get(nickname), 0);
  assert.equal(result.speakerIds.get(sender), 0);
});

test("recognizes the nickname above a photo beside a repeated avatar", () => {
  const pic = frame();
  const portrait = [128, 178, 214];
  pic.avatar(22, 25, portrait);
  pic.label("林一", 88, 28);
  pic.fill(80, 52, 234, 55, [230, 231, 235], 9);
  pic.label("先发文字", 100, 72);

  pic.avatar(22, 175, portrait);
  const name = pic.label("林一", 88, 179, false);
  const photo = { x0: 88, y0: 209, x1: 208, y1: 317 };
  pic.fill(88, 209, 120, 108, [105, 136, 143]);
  pic.fill(88, 209, 60, 54, [194, 121, 91]);
  pic.fill(148, 263, 60, 54, [83, 99, 133]);

  const result = findRegions(pic, pic.lines, model);
  const nickname = result.associatedNames.find(box => covers([box], name));
  const [first, repeated] = [...result.avatars].sort((a, b) => a.y0 - b.y0);
  assert.equal(result.avatars.length, 2);
  assert(nickname);
  assert.equal(result.speakerIds.get(first), 0);
  assert.equal(result.speakerIds.get(repeated), 0);
  assert.equal(result.speakerIds.get(nickname), 0);
  assert(covers(result.graphics, photo));
  assert(!covers(stickerRegions(pic, result, result.avatars), photo));
  assert(!covers(result.messages, photo));
});

test("finds a wrapped outgoing quote to the left of its bar and links the original sender", () => {
  const pic = frame();
  pic.avatar(22, 35, [128, 178, 214]);
  pic.label("林 一", 88, 37);
  pic.fill(80, 60, 234, 55, [230, 231, 235], 9);
  pic.label("之前的回复", 100, 80);

  pic.avatar(765, 190, [222, 188, 122]);
  pic.fill(645, 190, 106, 50, [153, 233, 175], 9);
  pic.label("收到", 690, 208);
  pic.fill(747, 249, 3, 48, [205, 205, 205]);
  pic.label("林一：之前的回复", 644, 256);
  const quote = pic.lines.at(-1);
  const colon = quote.spans[2].box.x0;
  quote.spans[0].box.x1 = colon + 4;
  pic.label("再补一句", 692, 273);

  const result = findRegions(pic, pic.lines, model);
  const [incoming, outgoing] = [...result.avatars].sort((a, b) => a.y0 - b.y0);
  assert.equal(result.avatars.length, 2);
  assert.equal(result.quoteSenders.length, 1);
  const [{ box, label }] = result.quoteSenders;
  assert.equal(label, "林一");
  assert.equal(box.x1, colon);
  assert.equal(box.rightLimit, colon);
  assert.equal(result.speakerIds.get(box), result.speakerIds.get(incoming));
  assert.notEqual(result.speakerIds.get(box), result.speakerIds.get(outgoing));
  assert.deepEqual(result.quoteBodies.map(({ line, start }) => line.text.slice(start)), ["之前的回复", "再补一句"]);
});

function drawCardOutline(pic, x, y, width, height) {
  const border = [215, 215, 218];
  pic.fill(x, y, width, 2, border);
  pic.fill(x, y + height - 2, width, 2, border);
  pic.fill(x, y, 2, height, border);
  pic.fill(x + width - 2, y, 2, height, border);
}

for (const [kind, summary, cardHeight] of [
  ["video thumbnail", "[Video]", 36],
  ["link card", "[Link] Walk guide", 43],
  ["mini app card", "[Mini app] Route map", 105],
  ["file card", "[File] plan.pdf", 34],
]) {
  test("links a first-time sender beside a " + kind + " to a quote of that message", () => {
    const pic = frame();
    const groupTitle = kind === "video thumbnail" && pic.label("Trail notes (4)", 27, 5);
    pic.avatar(22, 35, [128, 178, 214]);
    const name = pic.label("Mira", 89, 37);
    const card = { x0: 86, y0: 65, x1: 276, y1: 65 + cardHeight };
    let title;
    if (kind === "video thumbnail") {
      pic.fill(86, 65, 190, cardHeight, [125, 151, 173]);
      pic.fill(86, 65, 95, cardHeight / 2, [170, 123, 101]);
      pic.fill(181, 65 + cardHeight / 2, 95, cardHeight / 2, [75, 104, 124]);
    } else {
      drawCardOutline(pic, 86, 65, 190, cardHeight);
      if (kind === "mini app card") {
        pic.fill(108, 72, 16, 16, [130, 145, 175], 2);
        pic.fill(113, 76, 7, 9, [211, 186, 161]);
        pic.fill(131, 75, 28, 14, [224, 226, 234], 2);
        title = pic.label("Map", 134, 77, true, 7);
        pic.fill(95, 95, 172, 65, [109, 157, 176]);
      } else {
        title = pic.label("Walk guide", 97, 73, true, 8);
      }
    }

    pic.avatar(765, 236, [222, 188, 122]);
    if (kind === "video thumbnail") {
      drawCardOutline(pic, 582, 236, 168, 50);
      pic.label("Another card", 596, 247, true, 8);
    } else {
      pic.fill(645, 236, 105, 50, [153, 233, 175], 9);
      pic.label("收到", 690, 252);
    }
    pic.fill(747, 295, 3, 31, [205, 205, 205]);
    const quote = "Mira: " + summary;
    pic.label(quote, 739 - 9 * quote.length, 300, true, 9);

    const result = findRegions(pic, pic.lines, model);
    const incoming = result.avatars.find(box => box.x0 < 100);
    const outgoing = result.avatars.find(box => box.x0 > 700);
    const nickname = result.associatedNames.find(box => covers([box], name));
    assert(incoming && outgoing && nickname);
    assert.equal(result.avatars.length, 2);
    assert.equal(result.speakerIds.get(nickname), result.speakerIds.get(incoming));
    assert(covers(result.graphics, card));
    if (title) assert(!covers(result.associatedNames, title));
    if (groupTitle) assert.deepEqual(result.groupTitle, groupTitle);
    assert.equal(result.quoteSenders.length, 1);
    assert.equal(result.speakerIds.get(result.quoteSenders[0].box), result.speakerIds.get(incoming));
    assert.notEqual(result.speakerIds.get(result.quoteSenders[0].box), result.speakerIds.get(outgoing));
    assert.deepEqual(result.quoteBodies.map(({ line, start }) => line.text.slice(start).trim()), [summary]);
  });
}

test("a central icon and outlined panel are not treated as a chat row", () => {
  const pic = frame();
  pic.avatar(260, 110, [143, 207, 167]);
  pic.label("Settings", 323, 112);
  drawCardOutline(pic, 322, 136, 184, 106);
  pic.label("Display", 335, 150);
  const result = findRegions(pic, pic.lines, model);
  assert.deepEqual(result.avatars, []);
  assert.deepEqual(result.associatedNames, []);
});

test("does not merge speakers with different nicknames even if their portraits match", () => {
  const pic = frame();
  const portrait = [200, 163, 195];
  for (const [y, label] of [[35, "木子"], [195, "竹子"]]) {
    pic.avatar(22, y, portrait);
    pic.label(label, 89, y + 2);
    pic.fill(80, y + 25, 234, 55, [230, 231, 235], 9);
    pic.label("一条消息", 100, y + 46);
  }
  const result = findRegions(pic, pic.lines, model);
  assert.equal(result.avatars.length, 2);
  assert.equal(new Set(result.avatars.map(box => result.speakerIds.get(box))).size, 2);
});

test("links a quote to a recovered nickname only when the speaker is unambiguous", () => {
  const first = { avatar: {}, name: { box: {}, label: "" } };
  const second = { avatar: {}, name: { box: {}, label: "山茶" } };
  const ids = new Map([[first.avatar, 0], [second.avatar, 1]]);
  const clear = { box: {}, label: "远 岚" };
  matchQuoteSpeakers([first, second], [clear], ids, new Map([[first.name.box, "远岚"]]));
  assert.equal(ids.get(clear.box), 0);

  const ambiguous = { box: {}, label: "山茶" };
  matchQuoteSpeakers([first, second], [ambiguous], ids, new Map([[first.name.box, "山茶"]]));
  assert.equal(ids.has(ambiguous.box), false);
});


for (const dark of [false, true]) {
  test(`finds messages and conversation-list identities in a ${dark ? "dark" : "light"} desktop window`, () => {
    const left = 300;
    const pic = frame(dark, 1140, 510);
    const divider = dark ? [40, 43, 49] : [237, 237, 237];
    const incoming = dark ? [51, 56, 63] : [230, 231, 235];
    const outgoing = dark ? [58, 92, 76] : [153, 233, 175];
    pic.fill(0, 0, left, pic.height, dark ? [39, 42, 47] : [229, 230, 233]);
    pic.fill(0, 0, 58, pic.height, dark ? [53, 56, 61] : [208, 209, 212]);
    pic.fill(left - 1, 0, 1, pic.height, divider);
    const listNames = [], listAvatars = [];
    for (const [index, y] of [82, 158, 234, 310].entries()) {
      pic.avatar(71, y, [154 + 14 * index, 133, 172]);
      listAvatars.push({ x0: 71, y0: y, x1: 119, y1: y + 48 });
      listNames.push(pic.label(["Summer", "Jordan", "Rain", "Riley"][index], 129, y + 5));
      pic.label("Last message", 129, y + 32, true, 8);
    }

    const title = pic.label("Studio room (4)", left + 27, 21);
    const call = pic.label("Call", left + 679, 21);
    pic.fill(left + 1, 63, 838, 2, divider);
    const name = pic.label("Mira", left + 88, 101);
    const conversationAvatars = [];
    for (const y of [100, 352]) {
      pic.avatar(left + 22, y, [176, 171, 225]);
      conversationAvatars.push({ x0: left + 22, y0: y, x1: left + 70, y1: y + 48 });
      pic.fill(left + 82, y + 22, 202, 47, incoming, 8);
      pic.label("Good morning", left + 101, y + 37);
    }
    pic.avatar(left + 767, 220, [195, 144, 198]);
    pic.fill(left + 519, 220, 232, 49, outgoing, 9);
    pic.label("Nice to see you", left + 553, 238);
    pic.fill(left + 750, 282, 3, 36, dark ? [105, 105, 115] : [205, 205, 205]);
    const quote = pic.label("Mira: hello", left + 605, 290);
    for (const line of pic.lines) line.confidence = 94;

    const result = findRegions(pic, pic.lines, model);
    assert(Math.abs(result.desktopPane.x0 - left) <= 3);
    assert(covers([result.groupTitle], title));
    assert(!covers([result.groupTitle], call));
    assert(conversationAvatars.every(box => covers(result.avatars, box)));
    assert(covers(result.associatedNames, name));
    assert(listAvatars.every(box => covers(result.sidebarAvatars, box)));
    assert(listNames.every(box => covers(result.sidebarNames, box)));
    const [sender] = result.quoteSenders;
    assert.equal(sender.label, "Mira");
    assert(!covers([sender.box], quote));
    const original = result.avatars.find(avatar => covers([avatar], conversationAvatars[0]));
    assert.notEqual(result.speakerIds.get(original), undefined);
    assert.equal(result.speakerIds.get(sender.box), result.speakerIds.get(original));
  });
}


function contactRows(pic, x, light) {
  const names = [], avatars = [];
  for (const [index, y] of [97, 173, 249].entries()) {
    const x0 = x + 18;
    pic.fill(x0, y, 39, 39, light ? [142 + 12 * index, 147, 157] : [85 + 12 * index, 94, 103], 19);
    pic.fill(x0 + 13, y + 12, 13, 13, [191, 192, 197], 6);
    avatars.push({ x0, x1: x0 + 39, y0: y, y1: y + 39 });
    names.push(pic.label(["Mira Chen", "June West", "Adi Noor"][index], x + 68, y + 14, true, 8));
  }
  return { names, avatars };
}

test("QQ-style desktop chat uses the central pane when a member drawer is open", () => {
  const pic = frame(false, 1360, 620);
  const left = 300, right = 1060;
  pic.fill(0, 0, left, pic.height, [230, 232, 236]);
  pic.fill(right, 0, pic.width - right, pic.height, [236, 238, 242]);
  contactRows(pic, 35, true);
  pic.label("Members", right + 25, 45);
  const drawerName = pic.label("Activity", right + 146, 470);
  const members = contactRows(pic, right + 12, true);
  const title = pic.label("Studio room (8)", left + 25, 32);
  pic.fill(left + 1, 76, right - left - 2, 2, [224, 226, 230]);
  pic.avatar(left + 21, 140, [175, 156, 220]);
  const name = pic.label("Arc", left + 87, 145);
  pic.fill(left + 82, 166, 180, 48, [228, 232, 238], 9);
  pic.label("Ready to start", left + 103, 182, true, 8);
  pic.avatar(right - 66, 228, [100, 157, 199]);
  pic.fill(right - 285, 230, 203, 48, [151, 202, 236], 9);
  pic.label("I am here", right - 260, 245);
  for (const line of pic.lines) line.confidence = 91;

  const result = findRegions(pic, pic.lines, model);
  assert(Math.abs(result.desktopPane.x0 - left) <= 3);
  assert(Math.abs(result.desktopPane.x1 - right) <= 3);
  assert(covers([result.groupTitle], title));
  assert(covers(result.associatedNames, name));
  assert(!covers(result.associatedNames, drawerName));
  assert(members.names.every(box => covers(result.sidebarNames, box)));
  assert(members.avatars.every(box => covers(result.sidebarAvatars, box)));
  assert.equal(result.profiles.length, 2);
  assert(result.profiles.some(profile => profile.side === "right"));
});

for (const app of ["iMessage", "WhatsApp", "Instagram", "小红书私信", "抖音私信", "快手私信"]) {
  test(app + "-style desktop messages find a conversation without per-message avatars", () => {
    const chinese = app.endsWith("私信");
    const dark = app === "Instagram" || app === "抖音私信";
    const pic = frame(dark, 1152, 660);
    const left = 302;
    const chatBackground = dark ? [25, 28, 34] : [247, 247, 247];
    const border = dark ? [63, 64, 68] : [227, 227, 227];
    pic.fill(0, 0, left, pic.height, dark ? [38, 41, 46] : [247, 247, 247]);
    pic.fill(left - 1, 0, 1, pic.height, border);
    const list = contactRows(pic, 20, !dark);
    const heading = app === "iMessage" ? "To: Mira Chen" : chinese ? "周末计划" : "Studio notes";
    const title = pic.label(heading, app === "iMessage" ? 620 : left + 74, 44, true, 10);
    if (app !== "iMessage") {
      pic.fill(left + 24, 33, 34, 34, [131, 132, 142], 17);
      if (dark) {
        const line = pic.lines.at(-1);
        const photo = { x0: left + 24, x1: left + 58, y0: 33, y1: 67 };
        line.text = "Q " + line.text;
        line.box = { ...title, x0: photo.x0, y0: photo.y0, y1: photo.y1 };
        line.spans = [{ start: 0, end: 1, box: photo }, ...line.spans.map(span =>
          ({ ...span, start: span.start + 2, end: span.end + 2 }))];
      }
    }
    pic.fill(left + 2, 84, pic.width - left - 4, 2, border);
    const bodyRows = [];
    const outgoing = dark ? [62, 84, 143] : app === "WhatsApp" ? [202, 230, 186] : [110, 174, 239];
    const incoming = dark ? [54, 59, 69] : app === "WhatsApp" ? [254, 254, 254] : [228, 228, 230];
    if (app === "WhatsApp") {
      pic.fill(left + 1, 86, pic.width - left - 1, 522, [236, 226, 212]);
      for (let y = 102; y < 596; y += 24) {
        for (let x = left + 10; x < pic.width - 7; x += 32) pic.fill(x, y, 16, 3, [214, 204, 196], 1);
      }
    }
    for (const [index, y] of [136, 222, 308, 466].entries()) {
      const right = index % 2 !== 0;
      const x = right ? 899 : left + 29;
      const tall = app === "WhatsApp" && index === 2;
      pic.fill(x, y, 224, tall ? 78 : 44, right ? outgoing : incoming, 12);
      if (tall) {
        const accent = pic.label("Mira Chen", x + 12, y + 8, true, 9);
        pic.fill(accent.x0, accent.y0, accent.x1 - accent.x0, 13, [169, 33, 116]);
      }
      bodyRows.push(pic.label(chinese ? "周末一起去公园" : "A note about today", x + 16, y + (tall ? 39 : 16), !right || app === "WhatsApp", 8));
    }
    pic.fill(left + 3, 609, pic.width - left - 5, 2, chatBackground);
    const input = pic.label(app === "iMessage" ? "iMessage" : chinese ? "输 入 消息" : "Type a message", left + 82, 629, true, 9);
    for (const line of pic.lines) line.confidence = 94;

    const needsReread = app === "抖音私信";
    if (needsReread) pic.lines.find(line => line.text.endsWith(heading)).confidence = 43.0;
    const result = findRegions(pic, pic.lines, model);
    assert(result.desktopPane, app + " conversation was not detected");
    const name = result.groupTitle || result.header?.title;
    assert(name && name.x1 >= title.x1 - 2);
    if (needsReread) {
      assert.equal(result.header.confirmed, false);
      assert(!result.groupTitle);
    }
    if (app === "iMessage") assert(name.x0 > title.x0 + 14);
    else assert(result.header?.portrait);
    assert(list.names.every(box => covers(result.sidebarNames, box)));
    assert(list.avatars.every(box => covers(result.sidebarAvatars, box)));
    assert(bodyRows.every(box => covers(result.messages, box)));
    assert(!covers(result.associatedNames, input));
    assert(bodyRows.every(box => !covers(result.associatedNames, box)));
    if (app === "WhatsApp") {
      const accented = pic.lines.find(line => line.text === "Mira Chen" && line.box.y0 > 300);
      assert(covers(result.associatedNames, accented.box));
    }
  });
}


test("recognizes a tabbed desktop workspace across a sidebar gutter and preserves its chrome", () => {
  const pic = frame(false, 1500, 1000);
  const pane = 502, sidebarEnd = 490;
  pic.fill(0, 0, 90, pic.height, [222, 228, 238]);
  pic.fill(sidebarEnd, 0, pane - sidebarEnd, pic.height, [225, 229, 237]);
  pic.fill(90, 0, sidebarEnd - 90, pic.height, [249, 249, 249]);
  const account = { x0: 24, y0: 57, x1: 66, y1: 99 };
  pic.fill(24, 57, 42, 42, [119, 75, 146], 20);
  const navigation = { x0: 22, y0: 133, x1: 68, y1: 179 };
  pic.fill(22, 133, 46, 46, [249, 249, 249], 22);
  pic.label("消息", 106, 23);
  function paleLogo(x, y, size) {
    pic.fill(x + 8, y, size - 16, 5, [170, 53, 76]);
    pic.fill(x, y + 8, size, size - 8, [123, 155, 194], 6);
  }
  const shortcuts = [];
  for (const [index, label] of ["依柳", "技术分享", "发布流程", "周报"].entries()) {
    const x = 114 + 90 * index;
    if (index === 0) paleLogo(x, 72, 47);
    else pic.fill(x, 72, 47, 47, [114 + 20 * index, 140, 206], 22);
    shortcuts.push({ avatar: { x0: x, y0: 72, x1: x + 47, y1: 119 }, name: pic.label(label, x - 4, 128) });
  }
  const rows = [];
  for (const [index, y] of [192, 278, 364, 450, 536, 622, 708].entries()) {
    if (index === 0) pic.fill(103, y - 12, 375, 74, [221, 232, 249], 7);
    const avatarTop = index === 4 ? y - 4 : y;
    if (index === 0) paleLogo(114, y, 48);
    else if (index === 4) {
      pic.fill(114, avatarTop, 48, 48, [77, 141, 90], 23);
      pic.fill(117, avatarTop + 3, 42, 42, [249, 249, 249], 20);
    } else pic.fill(114, y, 48, 48, [123 + 15 * index, 133, 181 - 8 * index], 23);
    const name = pic.label(["设计读书会", "技术讨论群", "临时项目", "测试通讯录", "周末讨论组", "春日分享会", "内部协作群"][index],
      179, y + 5, index !== 0 && index !== 2);
    const preview = pic.label("Ada Lin: Please review", 179, y + 33, true, 8);
    rows.push({ avatar: { x0: 114, y0: avatarTop, x1: 162, y1: avatarTop + 48 }, name, preview,
      sender: boxForRange(pic.lines.at(-1), 0, "Ada Lin".length) });
    rows.at(-1).clock = pic.label("10:25", 421, y + 5, true, 8);
    if (index === 1) {
      const clock = pic.lines.pop(), title = pic.lines.at(-2);
      const offset = title.text.length + 1;
      title.text += " " + clock.text;
      title.box = { ...title.box, x1: clock.box.x1 };
      title.spans.push(...clock.spans.map(span => ({ ...span, start: span.start + offset, end: span.end + offset })));
    }
  }
  paleLogo(pane + 19, 23, 48);
  const headerAvatar = { x0: pane + 19, x1: pane + 67, y0: 23, y1: 71 };
  const title = pic.label("设计读书会", pane + 83, 30);
  pic.fill(pane + 80, 63, 67, 32, [215, 227, 249], 7);
  const tabs = pic.label("消息 文件 云 文 档 群 公 告", pane + 88, 71, true, 10);
  const headerAccount = { x0: 1218, y0: 25, x1: 1242, y1: 49 };
  pic.fill(1218, 25, 24, 24, [145, 82, 128], 11);
  const video = { x0: 1277, y0: 27, x1: 1303, y1: 51 };
  pic.fill(1277, 27, 26, 24, [100, 110, 116], 6);
  pic.fill(pane + 2, 101, pic.width - pane - 4, 2, [226, 226, 226]);

  const senders = [], bodies = [];
  for (const [index, y] of [154, 391, 664].entries()) {
    pic.avatar(pane + 22, y, [178, 136, 188]);
    pic.fill(pane + 80, y + 36, 235, 54, [231, 231, 233], 9);
    pic.fill(pane + 82, y + 12, 2, 2, [125, 130, 135]);
    if (index === 1) {
      senders.push(pic.label("Mira Ray | 陈 青", pane + 82, y + 9, false, 8));
      pic.label("Mira", pane + 82, y + 9, true, 8);
    } else {
      senders.push(pic.label("Mira Ray | 陈 青", pane + 132, y + 9, index !== 0, 8));
    }
    bodies.push(pic.label("Please review the draft", pane + 92, y + 53, true, 8));
  }
  for (const y of [272, 545]) {
    pic.avatar(1430, y, [104, 169, 205]);
    pic.fill(1185, y + 1, 224, 54, [202, 220, 248], 9);
    bodies.push(pic.label("Thanks for the update", 1200, y + 18, true, 8));
  }

  drawCardOutline(pic, pane + 81, 900, 887, 69);
  const input = pic.label("发送给 设计读书会", pane + 97, 922);
  const target = boxForRange(pic.lines.at(-1), "发送给 ".length, "发送给 设计读书会".length);
  const result = findRegions(pic, pic.lines, model);
  assert(result.desktopPane);
  assert(result.sidebar);
  assert(covers([result.groupTitle], title));
  assert(!covers([result.groupTitle], tabs));
  assert(result.header.portrait && covers([result.header.portrait], headerAvatar));
  assert(covers(result.chromeAvatars, account));
  assert(covers(result.chromeAvatars, headerAccount));
  assert(!covers(result.chromeAvatars, navigation));
  assert(!covers(result.chromeAvatars, video));
  assert(rows.every(row => covers(result.sidebarAvatars, row.avatar)));
  assert(shortcuts.every(({ avatar, name }) => covers(result.sidebarAvatars, avatar) && covers(result.sidebarNames, name)));
  assert(shortcuts.every(({ name }) => !covers(result.sidebarAvatars, name)));
  assert(rows.every(({ name }, index) => index === 2 || covers(result.sidebarNames, name)));
  assert(rows.every(({ sender }) => covers(result.sidebarNames, sender)));
  assert(rows.every(({ preview, clock }) => !covers(result.sidebarNames, preview) && !covers(result.sidebarNames, clock)));
  assert(senders.every(box => covers(result.associatedNames, box)));
  assert(bodies.every(box => !covers(result.associatedNames, box)));
  assert(result.workspaceComposer && covers([result.workspaceComposer], input));
  assert(covers([result.composerTarget], target));
  assert(!covers([result.composerTarget], input));

  const sparse = findRegions(pic, pic.lines.filter(({ box }) => box !== tabs && box !== title && box !== input), model);
  assert(sparse.workspaceTabs);
  assert(covers([sparse.header.title], title));
  assert(!sparse.groupTitle);
  assert(!sparse.composerTarget);
  assert(sparse.composerTargetCrop && covers([sparse.composerTargetCrop], input));
  assert(senders.every(box => covers(sparse.associatedNames, box)));
});

test("protects the title of a desktop direct chat with one message on each side", () => {
  const pic = frame(false, 1140, 660);
  const left = 302;
  pic.fill(left - 1, 0, 1, pic.height, [227, 227, 227]);
  const contacts = contactRows(pic, 20, true);
  pic.label("To: Mira Chen", 620, 44, true, 10);
  const name = boxForRange(pic.lines.at(-1), "To: ".length, "To: Mira Chen".length);
  pic.fill(left + 2, 84, pic.width - left - 4, 2, [227, 227, 227]);
  const messages = [];
  for (const [side, x, y, color] of [
    ["left", left + 29, 136, [228, 228, 230]],
    ["right", 887, 222, [110, 174, 239]],
  ]) {
    pic.fill(x, y, 224, 44, color, 12);
    messages.push(pic.label("A note about today", x + 16, y + 16, side === "left", 8));
  }
  const input = pic.label("iMessage", left + 82, 629, true, 9);

  const result = findRegions(pic, pic.lines, model);
  assert(result.desktopPane);
  assert(covers([result.groupTitle], name));
  assert.equal(result.groupTitle.x0, name.x0);
  assert(contacts.names.every(box => covers(result.sidebarNames, box)));
  assert(messages.every(box => covers(result.messages, box)));
  assert(!covers(result.associatedNames, input));

  const withoutInput = findRegions(pic, pic.lines.filter(line => line.text !== "iMessage"), model);
  assert(!withoutInput.desktopPane);
});

test("links the name in an embedded desktop quote to a visible speaker", () => {
  const pic = frame(false, 1140, 610);
  const left = 290;
  pic.fill(0, 0, left, pic.height, [230, 232, 236]);
  contactRows(pic, 30, true);
  pic.label("Example room (4)", left + 26, 31);
  pic.fill(left + 2, 73, pic.width - left - 4, 2, [226, 226, 226]);
  pic.avatar(left + 22, 110, [169, 179, 221]);
  const original = pic.label("Mira", left + 87, 113);
  pic.fill(left + 83, 137, 204, 47, [229, 231, 237], 9);
  pic.label("First message", left + 102, 154);
  pic.avatar(1069, 231, [145, 186, 196]);
  pic.fill(789, 232, 260, 112, [202, 236, 195], 10);
  pic.fill(798, 243, 3, 57, [83, 105, 196], 1);
  const quoted = pic.label("Mira", 813, 251, true, 8);
  const excerpt = pic.label("First message", 813, 275, true, 8);
  const body = pic.label("I can help", 810, 317, true, 9);
  for (const line of pic.lines) line.confidence = 94;
  const result = findRegions(pic, pic.lines, model);

  assert(result.desktopPane);
  assert(covers(result.associatedNames, original));
  const sender = result.quoteSenders.find(({ label, box }) => label === "Mira" && covers([box], quoted));
  assert(sender);
  assert(!covers(result.associatedNames, excerpt));
  assert(!covers(result.associatedNames, body));
  const speaker = result.profiles.find(({ name }) => name?.label === "Mira");
  assert.notEqual(result.speakerIds.get(speaker.avatar), undefined);
  assert.equal(result.speakerIds.get(sender.box), result.speakerIds.get(speaker.avatar));
});

test("keeps desktop senders with distinct inline names and identical avatars separate in quotes", () => {
  const pic = frame(false, 1140, 720);
  const left = 290;
  pic.fill(0, 0, left, pic.height, [230, 232, 236]);
  pic.label("Example room (4)", left + 26, 31);
  pic.fill(left + 2, 73, pic.width - left - 4, 2, [226, 226, 226]);

  const incoming = [108, 237, 341];
  const names = ["Mira", "Nora", "Nora"];
  for (const [index, y] of incoming.entries()) {
    pic.avatar(left + 22, y, [169, 179, 221]);
    const x = left + 83;
    pic.fill(x, y + 1, 224, 71, [229, 231, 237], 9);
    const name = pic.label(names[index], x + 10, y + 8, true, 8);
    pic.fill(name.x0, name.y0, name.x1 - name.x0, 13, [150, 37, 117]);
    pic.label("First message", x + 13, y + 37, true, 9);
  }
  for (const [index, y] of [443, 580].entries()) {
    pic.avatar(1069, y, [145, 186, 196]);
    pic.fill(789, y + 1, 260, 112, [202, 236, 195], 10);
    pic.fill(798, y + 12, 3, 57, [83, 105, 196], 1);
    pic.label(names[index], 813, y + 20, true, 8);
    pic.label("First message", 813, y + 44, true, 8);
    pic.label("I can help", 810, y + 86, true, 9);
  }

  const result = findRegions(pic, pic.lines, model);
  assert(result.desktopPane);
  const ids = incoming.map(y => {
    const box = { x0: left + 22, x1: left + 70, y0: y, y1: y + 48 };
    const avatar = result.avatars.find(boxFound => covers([boxFound], box));
    assert(avatar);
    assert(result.speakerIds.has(avatar));
    return result.speakerIds.get(avatar);
  });
  assert.notEqual(ids[0], ids[1]);
  assert.equal(ids[1], ids[2]);
  for (const [index, label] of names.slice(0, 2).entries()) {
    const profile = result.profiles.find(({ name }) => name?.label === label);
    const quote = result.quoteSenders.find(sender => sender.label === label);
    assert(profile);
    assert(quote);
    assert.equal(result.speakerIds.get(profile.name.box), ids[index]);
    assert.equal(result.speakerIds.get(quote.box), ids[index]);
  }
});

for (const app of ["小红书", "抖音", "快手", "Instagram"]) {
  test(app + " desktop comment fixture masks authors and preserves ordinary comment text", () => {
    const dark = app === "抖音";
    const inline = app === "Instagram";
    const pic = frame(dark, 1250, 690);
    const start = 744;
    const rule = dark ? [76, 80, 88] : [225, 225, 225];
    pic.fill(start - 1, 0, 1, pic.height, rule);
    pic.fill(19, 102, 680, 465, dark ? [53, 56, 60] : [223, 226, 229], 8);
    pic.avatar(78, 620, [118, 136, 202]);
    const outside = pic.label("Video layout", 138, 638);
    if (app !== "快手") pic.label(inline ? "4 comments" : "全部 4 条评论", start + 19, 110, true, 10);
    const names = [], messages = [], avatars = [];
    function comment(y, inset, handle, content) {
      const size = inset ? 28 : 40;
      const x = start + 25 + inset;
      pic.fill(x, y, size, size, [130 + inset, 111, 149], Math.floor(size / 2));
      pic.fill(x + 8, y + 8, 12, 12, [216, 182, 143], 6);
      avatars.push({ x0: x, x1: x + size, y0: y, y1: y + size });
      if (inline) {
        const text = handle + " " + content;
        pic.label(text, x + size + 9, y + 6, true, 8);
        const line = pic.lines.at(-1);
        names.push(boxForRange(line, 0, handle.length));
        messages.push(boxForRange(line, handle.length + 1, text.length));
        pic.label("2d Reply", x + size + 9, y + 30, true, 7);
      } else {
        names.push(pic.label(handle, x + size + 9, y + 4, true, 8));
        messages.push(pic.label(content, x + size + 9, y + 23, true, 9));
        pic.label("3 天前 回复", x + size + 9, y + 46, true, 7);
      }
    }
    comment(160, 0, inline ? "luna.west" : "小松", inline ? "Great timing" : "这段拍得不错");
    comment(250, 45, inline ? "ada.writes" : "夏空", inline ? "Reply to luna.west: Thanks" : "回复 小松：谢谢你");
    comment(346, 0, inline ? "archer7" : "青禾", inline ? "I like the color" : "喜欢这个颜色");
    comment(481, 0, inline ? "mango__93" : "青山", inline ? "Nice idea" : "我也试试");
    pic.label(inline ? "Add a comment" : "写下你的评论", start + 68, 644, true, 8);
    for (const line of pic.lines) line.confidence = 93;

    const result = findRegions(pic, pic.lines, model);
    assert(result.desktopPane && result.desktopPane.x0 >= start - 3);
    assert(avatars.every(box => covers(result.avatars, box)));
    assert(names.every(box => covers(result.associatedNames, box)));
    assert(!covers(result.associatedNames, outside));
    assert(!covers(result.associatedNames, messages[0]));
    assert(!covers(result.associatedNames, messages[2]));
    const sender = result.quoteSenders.find(({ label }) => label === (inline ? "luna.west" : "小松"));
    assert(sender);
    const first = result.avatars.find(box => covers([box], avatars[0]));
    assert.notEqual(result.speakerIds.get(first), undefined);
    assert.equal(result.speakerIds.get(sender.box), result.speakerIds.get(first));
  });
}

function commentPanel({ narrow = false, missingAuthor = false, handle = "mira.notes" } = {}) {
  const pic = frame(false, narrow ? 560 : 1200, 720);
  const start = narrow ? 0 : 650;
  if (!narrow) {
    pic.fill(start - 1, 0, 1, pic.height, [225, 225, 225]);
    pic.fill(19, 105, 585, 450, [223, 226, 229], 8);
  }
  pic.label("4 comments", start + 22, 100, true, 8);
  const avatars = [], names = [], messages = [];
  const handles = [handle, "amber.west", "nora_15", "rain.gray"];
  for (const [index, y] of [150, 267, 389, 510].entries()) {
    const x = start + 23;
    pic.avatar(x, y, [155 + 12 * index, 133, 197]);
    avatars.push({ x0: x, x1: x + 48, y0: y, y1: y + 48 });
    const author = handles[index];
    if (missingAuthor && index === 0) {
      names.push(pic.label(author, x + 60, y + 4, false, 8));
      messages.push(pic.label("Nice afternoon", x + 60, y + 22, true, 8));
      messages.push(pic.label("for a picnic", x + 60, y + 42, true, 8));
      pic.label("2d Reply", x + 60, y + 63, true, 8);
    } else {
      const prefix = index === 1 ? "Reply to mira.notes: " : "";
      const text = author + " " + prefix + "Nice afternoon";
      pic.label(text, x + 60, y + 4, true, 8);
      const line = pic.lines.at(-1);
      names.push(boxForRange(line, 0, author.length));
      messages.push(boxForRange(line, author.length + 1 + prefix.length, text.length));
      pic.label("2d Reply", x + 60, y + 36, true, 8);
    }
  }
  pic.label("Add a comment", start + 75, 674, true, 8);
  return { pic, avatars, names, messages };
}

test("recovers a missed comment author above the first OCR line without masking the wrapped body", () => {
  const { pic, avatars, names, messages } = commentPanel({ missingAuthor: true });
  const result = findRegions(pic, pic.lines, model);
  assert(result.commentPane);
  assert(covers(result.avatars, avatars[0]));
  assert(names.every(box => covers(result.associatedNames, box)));
  assert(messages.every(box => !covers(result.associatedNames, box)));

  const original = result.profiles.find(({ name }) => covers([name.box], names[0]));
  const reply = result.quoteSenders.find(({ label }) => label === "mira.notes");
  assert(original);
  assert.equal(original.name.label, "");
  assert(original.name.box.y1 <= messages[0].y0);
  assert(covers([original.bubble], messages[0]));
  assert(reply);
  assert(!result.speakerIds.has(reply.box));
  const authorReread = new Map([[original.name.box, "mira.notes"]]);
  matchQuoteSpeakers(result.profiles, result.quoteSenders, result.speakerIds, authorReread);
  assert.notEqual(result.speakerIds.get(original.avatar), undefined);
  assert.equal(result.speakerIds.get(reply.box), result.speakerIds.get(original.avatar));
});

test("protects the authors and links the reply in a narrow crop of a desktop comment pane", () => {
  const { pic, avatars, names, messages } = commentPanel({ narrow: true });
  const result = findRegions(pic, pic.lines, model);
  assert.deepEqual(result.commentPane, { x0: 0, x1: pic.width });
  assert(avatars.every(box => covers(result.avatars, box)));
  assert(names.every(box => covers(result.associatedNames, box)));
  assert(messages.every(box => !covers(result.associatedNames, box)));
  const reply = result.quoteSenders.find(({ label }) => label === "mira.notes");
  const original = result.profiles.find(({ name }) => name.label === "mira.notes");
  assert(reply);
  assert(original);
  assert.notEqual(result.speakerIds.get(original.avatar), undefined);
  assert.equal(result.speakerIds.get(reply.box), result.speakerIds.get(original.avatar));

  const withoutActions = findRegions(pic, pic.lines.filter(line => line.text !== "2d Reply"), model);
  assert(!withoutActions.commentPane);
});

test("protects an uppercase inline comment author and links a lowercase reply", () => {
  const { pic, avatars, names, messages } = commentPanel({ handle: "Mira.Notes" });
  const result = findRegions(pic, pic.lines, model);
  assert(result.commentPane);
  assert(covers(result.avatars, avatars[0]));
  assert(covers(result.associatedNames, names[0]));
  assert(!covers(result.associatedNames, messages[0]));
  const original = result.profiles.find(({ name }) => name.label === "Mira.Notes");
  const reply = result.quoteSenders.find(({ label }) => label === "mira.notes");
  assert(original);
  assert(reply);
  assert.notEqual(result.speakerIds.get(original.avatar), undefined);
  assert.equal(result.speakerIds.get(reply.box), result.speakerIds.get(original.avatar));
});

test("desktop cards and navigation cannot confirm an avatar-free conversation", () => {
  const pic = frame(false, 1200, 680);
  pic.fill(0, 0, 300, pic.height, [229, 232, 235]);
  pic.fill(301, 92, 897, 2, [227, 227, 227]);
  pic.label("Settings", 330, 30);
  for (const [index, y] of [138, 239, 340, 449].entries()) {
    const x = index % 2 ? 947 : 331;
    pic.fill(x, y, 210, 45, [228, 228, 235], 10);
    pic.label("Preference", x + 19, y + 15, true, 8);
  }
  const result = findRegions(pic, pic.lines, model);
  assert(!result.desktopPane);
  assert(!result.groupTitle);
  assert.deepEqual(result.associatedNames, []);
});

test("covers a group title and the visible part of a repeated avatar at the pane edge", () => {
  const pic = frame();
  const portrait = [176, 197, 231];
  pic.avatar(22, 22, portrait);
  pic.fill(0, 0, pic.width, 50, [247, 247, 247]);
  pic.label("Studio room (4)", 24, 17);
  pic.fill(81, 50, 266, 44, [230, 231, 235]);
  pic.label("First", 99, 68);
  for (const [y, tone] of [[144, portrait], [284, [205, 169, 122]]]) {
    pic.avatar(22, y, tone);
    pic.label("Mira", 88, y + 1);
    pic.fill(81, y + 25, 223, 52, [230, 231, 235], 8);
    pic.label("Message", 100, y + 43);
  }
  const result = findRegions(pic, pic.lines, model);
  assert.deepEqual(result.groupTitle, pic.lines[0].box);
  const fragment = result.avatars.find(box => box.clipped);
  assert(fragment);
  assert.deepEqual([fragment.y0, fragment.y1], [50, 70]);
  const reference = result.avatars.find(box => box.y0 === 144);
  assert.equal(result.speakerIds.get(fragment), result.speakerIds.get(reference));
});

test("recovers a repeated avatar joined to the separator below the chat header", () => {
  const pic = frame();
  const portrait = [176, 197, 231];
  pic.avatar(22, 22, portrait);
  pic.fill(0, 0, pic.width, 50, [247, 247, 247]);
  pic.fill(10, 50, pic.width - 20, 1, [227, 227, 227]);
  pic.label("Studio room (4)", 24, 17);
  pic.lines[0].confidence = 90;
  pic.fill(81, 50, 266, 44, [230, 231, 235]);
  pic.label("First", 99, 58);
  for (const [y, tone] of [[144, portrait], [284, [205, 169, 122]]]) {
    pic.avatar(22, y, tone);
    pic.fill(81, y + 25, 223, 52, [230, 231, 235], 8);
    pic.label("Message", 100, y + 43);
  }
  const result = findRegions(pic, pic.lines, model);
  const fragment = result.avatars.find(box => box.clipped);
  const reference = result.avatars.find(box => box.y0 === 144);
  assert(fragment && reference);
  assert(covers([fragment], { x0: 22, x1: 70, y0: 51, y1: 70 }));
  assert.equal(result.speakerIds.get(fragment), result.speakerIds.get(reference));
});

test("uses the divider when title letters resemble an avatar and bubble", () => {
  const pic = frame();
  pic.label("Go 周末 (4)", 24, 18, true, 24);
  const title = pic.lines[0];
  title.confidence = 90;
  pic.fill(25, 31, 21, 10, [125, 130, 135]);
  title.spans[0].box.y1 = title.box.y1 = 41;
  pic.fill(10, 56, pic.width - 20, 2, [237, 237, 237]);
  for (const y of [80, 234]) {
    pic.avatar(22, y, [176, 197, 231]);
    pic.fill(81, y + 23, 232, 47, [230, 231, 235], 9);
    pic.label("Message", 100, y + 38);
  }

  const result = findRegions(pic, pic.lines, model);
  assert.deepEqual(result.groupTitle, title.box);
  assert.equal(result.titleCrop, null);
  assert(!result.header?.portrait);
  assert.equal(result.avatars.length, 2);
  assert.equal(result.messages.length, 2);
});

test("recovers a narrow repeated avatar and uses the same mask size as the other full avatars", () => {
  const pic = frame();
  const portrait = [168, 190, 229];
  for (const [y, tone] of [[24, portrait], [154, [223, 175, 130]]]) {
    pic.avatar(22, y, tone);
    pic.fill(85, y + 23, 214, 52, [230, 231, 235], 8);
    pic.label("Message", 105, y + 44);
  }
  pic.avatar(22, 307, portrait);
  pic.fill(22, 307, 8, 48, [247, 247, 247]);
  pic.fill(62, 307, 8, 48, [247, 247, 247]);
  pic.fill(100, 331, 48, 50, [96, 82, 133], 9);
  const result = findRegions(pic, pic.lines, model);
  assert.equal(result.avatars.length, 3);
  assert(result.avatars.every(box => box.x1 - box.x0 === 48 && box.y1 - box.y0 === 48));
  const matched = result.avatars.filter(box => box.y0 === 24 || box.y0 === 307);
  assert.equal(matched.length, 2);
  assert.equal(new Set(matched.map(box => result.speakerIds.get(box))).size, 1);
});

test("rereads the header when sparse OCR keeps only the first letter and a broken member count", () => {
  const pic = frame();
  const start = pic.label("H", 24, 17);
  pic.lines[0].confidence = 33;
  const count = pic.label("7)", 243, 17);
  pic.lines[1].confidence = 70;
  pic.label("?", 752, 17);
  for (const y of [104, 234]) {
    pic.avatar(22, y, [176, 197, 231]);
    pic.fill(81, y + 22, 232, 47, [230, 231, 235], 9);
    pic.label("Message", 100, y + 37);
  }
  const { groupTitle, titleCrop, messages } = findRegions(pic, pic.lines, model);
  assert.equal(groupTitle, null);
  assert.equal(messages.length, 2);
  assert(covers([titleCrop], { ...start, x1: count.x1 }));
  assert(titleCrop.x1 < pic.lines[2].box.x0);
  assert(titleCrop.y1 < messages[0].y0);
});

test("covers the member count when it is attached to the name", () => {
  const pic = frame();
  const text = "Home 城市!(12)";
  pic.label(text, 24, 17);
  const line = pic.lines[0];
  assert.deepEqual(titleBounds(line), line.box);
});

test("rereads a title when OCR joined only the initial and the member count", () => {
  const pic = frame();
  const title = pic.label("Go team 周末 (4)", 27, 17);
  const line = pic.lines[0];
  const count = line.text.indexOf("(");
  line.text = "G (4)";
  line.spans = [line.spans[0], ...line.spans.filter(span => span.start >= count).map(span => ({
    ...span, start: span.start - count + 2, end: span.end - count + 2,
  }))];
  line.confidence = 92;
  for (const y of [105, 234]) {
    pic.avatar(23, y, [176, 197, 231]);
    pic.fill(81, y + 23, 232, 47, [230, 231, 235], 9);
    pic.label("Message", 100, y + 38);
  }
  const { groupTitle, titleCrop } = findRegions(pic, pic.lines, model);
  assert.equal(groupTitle, null);
  assert(covers([titleCrop], title));
});

test("finds the title above a chat divider when sparse OCR missed the name and member count", () => {
  const pic = frame();
  const title = pic.label("Hi room 周末 (14)", 32, 19, false);
  const control = pic.label("Call", 628, 19);
  pic.fill(10, 56, pic.width - 20, 2, [237, 237, 237]);
  for (const y of [78, 234]) {
    pic.avatar(22, y, [176, 197, 231]);
    pic.fill(81, y + 23, 232, 47, [230, 231, 235], 9);
    pic.label("Message", 100, y + 38);
  }
  const { groupTitle, titleCrop, messages } = findRegions(pic, pic.lines, model);
  assert.equal(groupTitle, null);
  assert.equal(messages.length, 2);
  assert(covers([titleCrop], title));
  assert(titleCrop.x1 < control.x0);
  assert(titleCrop.y1 < 56);
});

test("locates a conversation title beside an avatar and keeps its controls outside the crop", () => {
  const pic = frame(false, 360, 720);
  pic.avatar(34, 41, [228, 172, 76]);
  pic.fill(14, 53, 7, 16, [22, 24, 26]);
  pic.fill(321, 56, 15, 12, [22, 24, 26]);
  const title = pic.label("Mira", 91, 48, true, 9);
  const status = pic.label("4 online", 91, 69, true, 8);
  for (const line of pic.lines) line.confidence = 89;
  const result = findRegions(pic, pic.lines, model);
  assert.equal(result.header.kind, "inline");
  assert(covers([result.header.title], title));
  assert(covers([result.header.count], status));
  assert(result.header.title.x0 > 82 && result.header.title.x1 < 321);
  assert(covers(additionalPortraits(pic, pic.lines, result.header, []).avatars, { x0: 34, x1: 82, y0: 41, y1: 89 }));
  pic.lines.pop();
  assert.equal(findRegions(pic, pic.lines, model).header, null);
});

test("finds a centered title and its small chat portraits on a device mockup", () => {
  const pic = frame(false, 360, 720);
  pic.fill(124, 24, 110, 26, [19, 20, 24], 12);
  pic.avatar(155, 61, [114, 189, 201]);
  pic.fill(28, 80, 12, 13, [22, 24, 26]);
  pic.fill(317, 80, 15, 14, [22, 24, 26]);
  const title = pic.label("Art Room", 145, 115, true, 9);
  pic.lines[0].confidence = 91;
  pic.avatar(15, 198, [209, 113, 156]);
  pic.avatar(15, 355, [209, 113, 156]);
  pic.fill(151, 252, 105, 100, [238, 139, 135], 9);
  const result = findRegions(pic, pic.lines, model);
  assert.equal(result.header.kind, "centered");
  assert(covers([result.header.title], title));
  const portraits = additionalPortraits(pic, pic.lines, result.header, []).avatars;
  assert.equal(portraits.length, 3);
  assert(covers(portraits, {x0: 15, x1: 63, y0: 355, y1: 403}));
});

test("covers a sender's full name above a bottom-aligned avatar and a short message", () => {
  const pic = frame(false, 360, 720);
  const portrait = { x0: 14, y0: 306, x1: 54, y1: 346 };
  pic.fill(14, 306, 40, 40, [210, 115, 145], 18);
  const name = pic.label("Mira Santos", 79, 278, false, 8);
  pic.fill(65, 299, 71, 48, [224, 224, 224], 8);
  const message = pic.label("OK", 80, 311, false, 10);
  const header = { kind: "centered", bodyTop: 169, pane: { x0: 0, x1: pic.width }, tone: [247, 247, 247] };
  const { names: labels, bodies } = messageSenderLayout(pic, [], header, [portrait], [], []);
  assert.equal(labels.length, 1);
  assert(covers(labels, name));
  assert(!covers(labels, message));
  assert(covers(bodies, message));
  assert(!covers(bodies, name));
});

test("reads only names from reply captions and receipts", () => {
  const pic = frame();
  const text = ["Ana replied to you", "You replied to Jacqueline", "Seen by Ana, Alex Walker +3"];
  const readings = new Map();
  for (const [i, value] of text.entries()) {
    const box = pic.label(value, 20, 30 + 25 * i);
    readings.set({ ...box, kind: i === 2 ? "receipt" : "reply" }, { line: pic.lines.at(-1), confidence: 89 });
  }
  const names = captionNames(readings);
  assert.deepEqual(names.map(({ text }) => text), ["Ana", "Jacqueline", "Ana", "Alex Walker"]);
  assert.deepEqual(names.map(({ box }) => box), [
    boxForRange(pic.lines[0], 0, 3), boxForRange(pic.lines[1], 15, text[1].length),
    boxForRange(pic.lines[2], 8, 11), boxForRange(pic.lines[2], 13, 24),
  ]);
});

test("finds independent sticker artwork inside the portrait lane", () => {
  const pic = frame();
  const portrait = [128, 178, 214];
  pic.avatar(22, 30, portrait);
  pic.fill(86, 33, 240, 52, [232, 232, 235], 10);
  pic.label("Email", 104, 51);

  pic.avatar(22, 148, portrait);
  pic.fill(101, 156, 100, 100, [140, 84, 153], 48);
  pic.fill(123, 170, 60, 62, [233, 140, 107], 28);
  pic.fill(89, 222, 130, 37, [222, 176, 88], 13);
  const printed = pic.label("badge@art.test", 95, 235, true, 8);

  const result = findRegions(pic, pic.lines, model);
  const stickers = stickerRegions(pic, result, result.avatars);
  assert.equal(stickers.length, 1);
  assert(covers(stickers, printed));
  assert(covers(stickers, { x0: 101, x1: 201, y0: 156, y1: 256 }));
  assert(result.avatars.every(avatar => !covers(stickers, avatar)));
});

test("finds a painted rectangular sticker beside a bottom-aligned portrait", () => {
  const pic = frame(true);
  const portrait = { x0: 22, y0: 215, x1: 70, y1: 263 };
  pic.avatar(22, 215, [128, 178, 214]);
  pic.fill(89, 118, 142, 144, [40, 78, 91], 8);
  pic.fill(115, 139, 90, 82, [145, 190, 210], 35);
  pic.fill(105, 217, 112, 30, [201, 106, 99], 9);
  pic.label("SEND", 124, 225);
  const result = findRegions(pic, pic.lines, model);
  assert(covers(stickerRegions(pic, result, [portrait]), { x0: 89, y0: 118, x1: 231, y1: 262 }));
});

test("groups a first-time sender whose sticker has disconnected artwork", () => {
  const pic = frame(false, 840, 550);
  pic.label("Project notes (4)", 21, 16);
  pic.fill(0, 53, 840, 2, [232, 232, 232]);
  for (const y of [139, 241]) {
    pic.avatar(22, y, [128, 178, 214]);
    pic.label("Mira", 89, y + 4);
    pic.fill(86, y + 29, 169, 48, [232, 232, 235], 8);
    pic.label("Sounds good", 102, y + 45);
  }
  const right = { x0: 770, y0: 427, x1: 818, y1: 475 };
  pic.avatar(right.x0, right.y0, [125, 90, 158]);
  pic.fill(628, 440, 65, 76, [140, 84, 153], 27);
  pic.fill(641, 452, 40, 42, [233, 140, 107], 17);
  pic.fill(701, 451, 36, 65, [222, 176, 88], 17);
  // A square at the same inset with no adjacent message is not a speaker.
  pic.avatar(770, 322, [124, 180, 116]);

  const chat = findRegions(pic, pic.lines, model);
  const outgoing = chat.avatars.find(box => covers([box], right));
  const incoming = chat.avatars.find(box => box.x0 < 100);
  assert(outgoing && incoming);
  assert.equal(chat.avatars.filter(box => box.x0 > 700).length, 1);
  assert.notEqual(chat.speakerIds.get(outgoing), undefined);
  assert.notEqual(chat.speakerIds.get(outgoing), chat.speakerIds.get(incoming));
  assert(covers(stickerRegions(pic, chat, chat.avatars), { x0: 628, y0: 440, x1: 737, y1: 516 }));
});

test("recovers a video touching the chat divider without treating a photo timer as a video", () => {
  const pic = frame(false, 840, 600);
  pic.label("Project notes (4)", 21, 16);
  pic.fill(0, 53, 840, 2, [232, 232, 232]);
  const video = { x0: 88, y0: 55, x1: 262, y1: 295 };
  pic.fill(88, 55, 174, 240, [77, 91, 126]);
  pic.fill(109, 77, 125, 112, [175, 122, 122], 12);
  pic.fill(95, 184, 156, 103, [125, 105, 165], 8);
  const cx = 175, cy = 156, radius = 26;
  for (let y = -radius - 1; y <= radius + 1; y++) {
    for (let x = -radius - 1; x <= radius + 1; x++) {
      const ring = Math.abs(Math.hypot(x, y) - radius) <= 1.15;
      const triangle = x >= -7 && x <= 11 && Math.abs(y) <= (11 - x) / 2;
      if (ring || triangle) pic.fill(cx + x, cy + y, 1, 1, [255, 255, 255]);
    }
  }
  pic.fill(515, 149, 174, 231, [125, 105, 165], 8);
  pic.fill(538, 165, 118, 121, [190, 130, 111], 16);
  pic.label("1:02", 642, 352, true, 8);
  for (const y of [349, 458]) {
    pic.avatar(22, y, [128, 178, 214]);
    pic.label("Mira", 89, y + 4);
    pic.fill(86, y + 29, 169, 48, [232, 232, 235], 8);
    pic.label("Sounds good", 102, y + 45);
  }

  const chat = findRegions(pic, pic.lines, model);
  assert(!covers(chat.artwork, video));
  const videos = videoRegions(pic, pic.lines, chat);
  assert.equal(videos.length, 1);
  assert(covers(videos, video));
});

test("keeps a rounded photograph eligible for redaction", () => {
  const pic = frame(false, 420, 360);
  const portrait = { x0: 22, y0: 111, x1: 70, y1: 159 };
  pic.avatar(22, 111, [128, 178, 214]);
  pic.fill(89, 115, 142, 134, [110, 130, 160], 51);
  for (let y = 115; y < 249; y++) {
    for (let x = 89; x < 231; x++) {
      const i = (y * pic.width + x) * 4;
      if (pic.data[i] === 247) continue;
      const color = (Math.floor(x / 12) + 11 * Math.floor(y / 9)) % 64;
      pic.data[i] = 60 + 32 * (color % 4);
      pic.data[i + 1] = 73 + 32 * Math.floor(color / 4) % 128;
      pic.data[i + 2] = 67 + 32 * Math.floor(color / 16);
    }
  }
  const result = findRegions(pic, pic.lines, model);
  assert(covers(result.artwork, { x0: 89, y0: 115, x1: 231, y1: 249 }));
  assert.deepEqual(stickerRegions(pic, result, [portrait]), []);
});
