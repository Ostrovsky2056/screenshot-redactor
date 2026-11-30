(function () {
  const { boxForRange, exactBoxForRange } = typeof module === "undefined"
    ? window.SensitiveText : require("./sensitive-text.js");
  const width = box => box.x1 - box.x0;
  const height = box => box.y1 - box.y0;
  const centerY = box => (box.y0 + box.y1) / 2;
  const length = box => (width(box) + height(box)) / 2;

  function bounds(boxes) {
    return {
      x0: Math.min(...boxes.map(box => box.x0)),
      y0: Math.min(...boxes.map(box => box.y0)),
      x1: Math.max(...boxes.map(box => box.x1)),
      y1: Math.max(...boxes.map(box => box.y1)),
    };
  }

  function overlap(a, b) {
    const w = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
    const h = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
    return (w * h) / Math.min(width(a) * height(a), width(b) * height(b));
  }

  function distance(data, i, tone) {
    return Math.abs(data[i] - tone[0]) + Math.abs(data[i + 1] - tone[1]) + Math.abs(data[i + 2] - tone[2]);
  }

  function pixelIndex(pixels, x, y) {
    return (Math.floor(y) * pixels.width + Math.floor(x)) * 4;
  }

  function dominantTone(pixels, { x0 = 0, y0 = 0, x1 = pixels.width, y1 = pixels.height } = {}) {
    const counts = new Map();
    const step = Math.max(6, Math.round(Math.min(pixels.width, pixels.height) / 48));
    let total = 0;
    let dominant = [0, 0, 0, 0];
    for (let y = y0 + step / 2; y < y1; y += step) {
      for (let x = x0 + step / 2; x < x1; x += step) {
        const i = pixelIndex(pixels, x, y);
        const [r, g, b] = pixels.data.subarray(i, i + 3);
        const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
        const bin = counts.get(key) || [0, 0, 0, 0];
        bin[0]++;
        bin[1] += r;
        bin[2] += g;
        bin[3] += b;
        counts.set(key, bin);
        if (bin[0] > dominant[0]) dominant = bin;
        total++;
      }
    }
    if (dominant[0] < total * .36) return null;
    return dominant.slice(1).map(channel => channel / dominant[0]);
  }

  function components(pixels, tone, startY = 0, endY = pixels.height, contrast = 14, chroma = 0,
    pane = { x0: 0, x1: pixels.width }) {
    const step = Math.max(1, Math.ceil(Math.max(width(pane), pixels.height) / 840));
    const cols = Math.ceil(width(pane) / step);
    const rows = Math.ceil((endY - startY) / step);
    const occupied = new Uint8Array(cols * rows);
    const pending = new Int32Array(occupied.length);
    for (let i = 0; i < occupied.length; i++) {
      const x = pane.x0 + (i % cols) * step;
      const y = startY + Math.floor(i / cols) * step;
      const index = pixelIndex(pixels, x, y);
      const { data } = pixels;
      if (distance(data, index, tone) <= contrast) continue;
      if (chroma) {
        const r = data[index], g = data[index + 1], b = data[index + 2];
        if (Math.max(r, g, b) - Math.min(r, g, b) < chroma) continue;
      }
      occupied[i] = 1;
    }
    const shapes = [];
    for (let cell = 0; cell < occupied.length; cell++) {
      if (!occupied[cell]) continue;
      let read = 0, queued = 0, left = cols, right = 0, top = rows, bottom = 0;
      function push(next) {
        if (!occupied[next]) return;
        occupied[next] = 0;
        pending[queued++] = next;
      }
      push(cell);
      while (read < queued) {
        const i = pending[read++];
        const x = i % cols;
        const y = Math.floor(i / cols);
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
        if (x > 0) push(i - 1);
        if (x + 1 < cols) push(i + 1);
        if (y > 0) push(i - cols);
        if (y + 1 < rows) push(i + cols);
      }
      if (queued < 4) continue;
      const fill = queued / ((right - left + 1) * (bottom - top + 1));
      shapes.push({
        x0: pane.x0 + left * step,
        x1: Math.min(pane.x1, pane.x0 + (right + 1) * step),
        y0: startY + top * step,
        y1: Math.min(endY, startY + (bottom + 1) * step),
        fill,
      });
    }
    return shapes;
  }

  function surface(pixels, box, tone) {
    const colors = new Map();
    let total = 0;
    let dominant = [0, 0, 0, 0];
    for (let y = 0; y < 11; y++) {
      for (let x = 0; x < 11; x++) {
        const i = pixelIndex(pixels, box.x0 + width(box) * (x + .5) / 11, box.y0 + height(box) * (y + .5) / 11);
        if (distance(pixels.data, i, tone) <= 14) continue;
        const key = ((pixels.data[i] >> 4) << 8) | ((pixels.data[i + 1] >> 4) << 4) | (pixels.data[i + 2] >> 4);
        const sample = colors.get(key) || [0, 0, 0, 0];
        sample[0]++;
        sample[1] += pixels.data[i];
        sample[2] += pixels.data[i + 1];
        sample[3] += pixels.data[i + 2];
        colors.set(key, sample);
        if (sample[0] > dominant[0]) dominant = sample;
        total++;
      }
    }
    return {
      flatness: total ? dominant[0] / total : 0,
      color: dominant.slice(1).map(channel => channel / dominant[0]),
    };
  }

  function bubbleBody(pixels, box, color) {
    const step = Math.max(1, Math.ceil(width(box) / 48));
    const sampleCount = Math.ceil(width(box) / step);
    let first = box.y1;
    let last = box.y0;
    // Thin attached marks can extend a component beyond the main bubble surface.
    for (let y = box.y0; y < box.y1; y++) {
      let matches = 0;
      for (let x = box.x0; x < box.x1; x += step) {
        if (distance(pixels.data, pixelIndex(pixels, x, y), color) <= 17) matches++;
      }
      if (matches >= sampleCount * .47) {
        first = Math.min(first, y);
        last = y + 1;
      }
    }
    return last - first >= height(box) * .40 ? { ...box, y0: first, y1: last } : box;
  }

  function pairInputs(avatar, bubble, side, imageWidth, imageLeft = 0) {
    const size = length(avatar);
    const gap = side === "left" ? bubble.x0 - avatar.x1 : avatar.x0 - bubble.x1;
    const outer = side === "left" ? avatar.x0 - imageLeft : imageLeft + imageWidth - avatar.x1;
    return [
      Math.abs(gap / size - .28),
      Math.abs((bubble.y0 - avatar.y0) / size - .26),
      Math.abs(Math.log(width(avatar) / height(avatar))),
      avatar.flatness,
      bubble.flatness,
      Number(bubble.hasText),
      Math.min(1, outer / imageWidth * 3),
      Math.min(3, width(bubble) / size) / 3,
      bubble.fill,
    ];
  }

  function avatarCandidates(shapes, minimum, maximum) {
    return shapes.filter(box => {
      const w = width(box);
      const h = height(box);
      return w >= minimum && h >= minimum && w <= maximum && h <= maximum &&
        box.fill >= .48 && w / h >= .72 && w / h <= 1.38;
    });
  }

  function profilePairs(pixels, tone, shapes, lines, model, likelyAvatars, minimum, pane) {
    const likelyBubbles = shapes.filter(box => width(box) >= minimum && height(box) >= minimum * .66 &&
      width(box) <= width(pane) * .9 && height(box) <= pixels.height * .36 && box.fill >= .58);
    const surfaces = new Map();
    for (const box of new Set([...likelyAvatars, ...likelyBubbles])) {
      surfaces.set(box, surface(pixels, box, tone));
    }
    const bubbles = [];
    for (const box of likelyBubbles) {
      const { flatness, color } = surfaces.get(box);
      if (flatness <= .52) continue;
      const body = bubbleBody(pixels, box, color);
      bubbles.push({ ...body, color, flatness, hasText: lines.some(line => overlap(body, line.box) > .65) });
    }
    const pairs = [];
    for (const box of likelyAvatars) {
      const avatar = { ...box, flatness: surfaces.get(box).flatness };
      const size = length(avatar);
      const side = (avatar.x0 + avatar.x1) / 2 < (pane.x0 + pane.x1) / 2 ? "left" : "right";
      for (const bubble of bubbles) {
        const gap = side === "left" ? bubble.x0 - avatar.x1 : avatar.x0 - bubble.x1;
        const drop = bubble.y0 - avatar.y0;
        if (gap < size * .04 || gap > size * 1.1 || drop < size * -.42 || drop > size * 1.25) continue;
        if (height(bubble) < size * .35 || width(bubble) < size * .36) continue;
        const confidence = model.score(pairInputs(avatar, bubble, side, width(pane), pane.x0));
        if (confidence >= model.threshold) pairs.push({ avatar, bubble, side, size, confidence });
      }
    }
    pairs.sort((a, b) => b.confidence - a.confidence);
    const selected = [];
    for (const pair of pairs) {
      if (!selected.some(existing => overlap(pair.avatar, existing.avatar) > .55 ||
        overlap(pair.bubble, existing.bubble) > .65 || overlap(pair.avatar, existing.bubble) > .55 ||
        overlap(pair.bubble, existing.avatar) > .55)) selected.push(pair);
    }
    return { pairs: selected, bubbles };
  }

  function inside(box, x, y) {
    return x >= box.x0 && x < box.x1 && y >= box.y0 && y < box.y1;
  }

  function spanBoxes(line, area) {
    return line.spans.filter(({ box }) => box &&
      inside(area, (box.x0 + box.x1) / 2, centerY(box)));
  }

  function inkColumns(pixels, tone, area, contrast = 46) {
    const columns = [];
    for (let x = Math.ceil(area.x0); x < area.x1; x++) {
      let top = Infinity;
      let bottom = 0;
      for (let y = Math.ceil(area.y0); y < area.y1; y++) {
        if (distance(pixels.data, pixelIndex(pixels, x, y), tone) > contrast) {
          top = Math.min(top, y);
          bottom = y + 1;
        }
      }
      if (bottom - top >= 2) columns.push({ x0: x, x1: x + 1, y0: top, y1: bottom });
    }
    return columns;
  }

  function pixelNickname(pixels, tone, area, edge, side, size, gap = Math.max(4, size * .13), contrast = 46) {
    const columns = inkColumns(pixels, tone, area, contrast);
    if (side === "right") columns.reverse();
    const nearest = columns[0];
    if (!nearest || Math.abs(nearest.x0 - edge) > size * .43) return null;
    const chain = [nearest];
    for (const column of columns.slice(1)) {
      if (Math.abs(column.x0 - chain[chain.length - 1].x0) > gap) break;
      chain.push(column);
    }
    const box = bounds(chain);
    const rows = new Uint16Array(height(box));
    for (let y = box.y0; y < box.y1; y++) {
      for (let x = box.x0; x < box.x1; x++) {
        if (distance(pixels.data, pixelIndex(pixels, x, y), tone) > contrast) rows[y - box.y0]++;
      }
    }
    // Keep the main line of glyphs across sparse rows, without joining an isolated rule.
    const minimum = Math.max(2, Math.ceil(Math.max(...rows) * .14));
    let top = 0, bottom = 0, start = 0;
    let lastInk = -Infinity;
    for (let row = 0; row < rows.length; row++) {
      if (rows[row] < minimum) continue;
      if (row - lastInk > 3) start = row;
      if (row + 1 - start > bottom - top) {
        top = start;
        bottom = row + 1;
      }
      lastInk = row;
    }
    box.y1 = box.y0 + bottom;
    box.y0 += top;
    return width(box) > size * .15 && height(box) > size * .12 && height(box) < size * .58 ? box : null;
  }

  function nickname(pixels, tone, lines, { avatar, bubble, side, size }) {
    if (bubble.y0 - avatar.y0 < size * .24) return null;
    const edge = side === "left" ? bubble.x0 : bubble.x1;
    const area = {
      x0: Math.max(0, edge - (side === "left" ? size * .16 : size * 4.2)),
      x1: Math.min(pixels.width, edge + (side === "left" ? size * 4.2 : size * .16)),
      y0: Math.max(0, avatar.y0 - size * .15),
      y1: Math.min(bubble.y0 - Math.max(2, size * .075), avatar.y0 + size * .79),
    };
    const choices = [];
    for (const line of lines) {
      const spans = spanBoxes(line, area);
      if (!spans.length) continue;
      const text = line.text.slice(spans[0].start, spans[spans.length - 1].end).trim();
      if (!/[\p{L}\p{N}]/u.test(text) || text.length > 56 || /\d{1,2}:\d{2}|[。？！!?；;]/.test(text)) continue;
      const box = bounds(spans.map(span => span.box));
      const offset = Math.abs((side === "left" ? box.x0 : box.x1) - edge);
      if (offset < size * .47 && height(box) >= size * .10 && height(box) <= size * .62) {
        choices.push({ box, offset, label: text, line, start: spans[0].start, end: spans.at(-1).end });
      }
    }
    choices.sort((a, b) => a.offset - b.offset);
    const best = choices[0];
    const ink = pixelNickname(pixels, tone, area, edge, side, size);
    if (!best) return ink ? { box: ink, label: "" } : null;
    if (!ink) return best;
    const commonWidth = Math.min(ink.x1, best.box.x1) - Math.max(ink.x0, best.box.x0);
    // OCR can extend a nickname box into empty space above the bubble.
    const sameName = commonWidth >= .8 * Math.max(width(ink), width(best.box)) &&
      overlap(ink, best.box) >= .75 && height(ink) <= height(best.box) + 2;
    return sameName ? { ...best, box: ink } : best;
  }

  function hasCardOutline(pixels, tone, box) {
    const band = Math.max(1, Math.ceil(Math.max(pixels.width, pixels.height) / 840));
    const edges = [
      [box.x0, box.y0, width(box), 0, 0, 1],
      [box.x0, box.y1 - 1, width(box), 0, 0, -1],
      [box.x0, box.y0, 0, height(box), 1, 0],
      [box.x1 - 1, box.y0, 0, height(box), -1, 0],
    ];
    return edges.every(([x, y, dx, dy, inwardX, inwardY]) => {
      let hits = 0;
      for (let i = 2; i <= 8; i++) {
        for (let depth = 0; depth < band; depth++) {
          const at = pixelIndex(pixels, x + dx * i / 10 + inwardX * depth, y + dy * i / 10 + inwardY * depth);
          if (distance(pixels.data, at, tone) <= 14) continue;
          hits++;
          break;
        }
      }
      return hits >= 5;
    });
  }

  function illustratedTile(pixels, box, color) {
    const size = 24;
    let border = 0;
    let plainBorder = 0;
    let drawnRows = 0;
    for (let row = 0; row < size; row++) {
      let run = 0;
      let longest = 0;
      for (let col = 0; col < size; col++) {
        const x = box.x0 + (col + 1.5) * width(box) / (size + 2);
        const y = box.y0 + (row + 1.5) * height(box) / (size + 2);
        const delta = distance(pixels.data, pixelIndex(pixels, x, y), color);
        if (row === 0 || row === size - 1 || col === 0 || col === size - 1) {
          border++;
          if (delta < 52) plainBorder++;
        }
        run = delta > 82 ? run + 1 : 0;
        longest = Math.max(longest, run);
      }
      if (longest >= 5) drawnRows++;
    }
    return plainBorder >= .66 * border && drawnRows >= .20 * size;
  }

  function limitedPalette(pixels, box, tone) {
    const size = 40;
    const bins = new Uint16Array(512);
    let foreground = 0;
    for (let row = 0; row < size; row++) {
      const y = box.y0 + (row + .5) * height(box) / size;
      for (let col = 0; col < size; col++) {
        const x = box.x0 + (col + .5) * width(box) / size;
        const i = pixelIndex(pixels, x, y);
        if (distance(pixels.data, i, tone) < 27) continue;
        const { data } = pixels;
        const key = ((data[i] >> 5) << 6) | ((data[i + 1] >> 5) << 3) | (data[i + 2] >> 5);
        bins[key]++;
        foreground++;
      }
    }
    bins.sort();
    const common = bins[511] + bins[510] + bins[509];
    return foreground > 0 && common >= .43 * foreground;
  }

  function stickerRegions(pixels, { artwork, tone, header, groupTitle, messages, desktopPane }, avatars) {
    if (!artwork?.length || !avatars.length) return [];
    const pane = desktopPane || header?.pane || { x0: 0, x1: pixels.width };
    const top = header?.bodyTop ?? groupTitle?.y1 ?? 0;
    const center = (pane.x0 + pane.x1) / 2;
    const anchors = avatars.filter(box => box !== header?.portrait && !box.clipped && box.y0 >= top - 2 &&
      (!desktopPane || box.x0 >= pane.x0))
      .map(box => ({ box, size: length(box), left: (box.x0 + box.x1) / 2 < center }))
      .filter(({ box, size, left }) => {
        const margin = left ? box.x0 - pane.x0 : pane.x1 - box.x1;
        return size >= 10 && margin >= -2 && margin < Math.min(.22 * width(pane), 2.5 * size);
      });
    return artwork.filter(box => {
      const w = width(box), h = height(box);
      if (box.y0 < top || box.x0 < pane.x0 || box.x1 > pane.x1 || w > .61 * width(pane) ||
          w < .54 * h || w > 1.72 * h) return false;
      // An artwork message sits inward from its sender's portrait, even in bottom-aligned chats.
      const anchor = anchors.find(({ box: avatar, size, left }) => {
        const gap = left ? box.x0 - avatar.x1 : avatar.x0 - box.x1;
        const drop = box.y0 - avatar.y0;
        const aligned = (drop >= -.30 * size && drop <= 1.30 * size) ||
          (drop <= .30 * size && Math.abs(box.y1 - avatar.y1) <= .44 * size);
        return aligned && gap >= Math.max(3, .08 * size) && gap <= 1.35 * size &&
          w >= .82 * size && h >= .82 * size && w <= 8 * size && h <= 8 * size;
      });
      if (!anchor || messages.some(message => width(message) * height(message) > 1.3 * w * h &&
          overlap(box, message) >= .96)) return false;
      const { flatness, color } = surface(pixels, box, tone);
      // Rounded photos can share a cutout's silhouette. Require a concentrated palette for cutouts.
      if (box.fill < .92 && !hasCardOutline(pixels, tone, box) && (flatness < .72 || box.fill < .55) &&
          limitedPalette(pixels, box, tone)) return true;
      return w >= 1.28 * anchor.size && h >= 1.28 * anchor.size && w >= .73 * h && w <= 1.37 * h &&
        flatness >= .44 && flatness <= .87 && illustratedTile(pixels, box, color);
    });
  }

  function cardCandidates(pixels, tone, shapes, minimum, pane) {
    // Thumbnails can be textured, and a card may have only a thin edge against the chat background.
    return shapes.filter(box => width(box) >= minimum && height(box) >= minimum &&
      width(box) <= width(pane) * .85 && height(box) <= pixels.height * .8 &&
      box.x0 > pane.x0 && box.y0 > 0 && box.x1 < pane.x1 && box.y1 < pixels.height &&
      (box.fill >= .6 || hasCardOutline(pixels, tone, box)));
  }

  const playCircle = Array.from({ length: 12 }, (_, index) => {
    const angle = Math.PI * index / 6;
    return [Math.cos(angle), Math.sin(angle)];
  });

  function videoControl(pixels, box, duration) {
    const size = Math.min(width(box), height(box));
    const middle = (box.x0 + box.x1) / 2;
    const step = Math.max(1, Math.round(size / 145));
    const reach = .22 * height(box);
    const { data } = pixels;
    const white = (x, y) => {
      const at = pixelIndex(pixels, x, y);
      return data[at] >= 232 && data[at + 1] >= 232 && data[at + 2] >= 232;
    };
    for (let y = Math.ceil(centerY(box) - reach); y <= centerY(box) + reach; y += step) {
      if (!duration && !white(middle, y)) continue;
      for (let radius = Math.max(7, Math.ceil(.06 * size)); radius <= .22 * size; radius += step) {
        const slack = Math.max(2, .067 * radius);
        const onRing = (dx, dy) => {
          for (const r of [radius - slack / 2, radius, radius + slack / 2]) {
            if (white(middle + dx * r, y + dy * r)) return true;
          }
          return false;
        };
        if (!onRing(0, -1) || !onRing(0, 1)) continue;
        // A pale circle can be part of the image. Check the play glyph or the duration label as well.
        const triangle = white(middle - .15 * radius, y - .17 * radius) &&
          white(middle - .15 * radius, y + .17 * radius) && white(middle + .20 * radius, y) &&
          !white(middle + .18 * radius, y - .27 * radius) && !white(middle + .18 * radius, y + .27 * radius);
        if (!triangle && !duration) continue;
        let strokes = 0;
        for (const [dx, dy] of playCircle) {
          if (!onRing(dx, dy)) continue;
          if (!white(middle + dx * (radius - 2 * slack), y + dy * (radius - 2 * slack)) ||
              !white(middle + dx * (radius + 2 * slack), y + dy * (radius + 2 * slack))) strokes++;
        }
        if (strokes >= 9) return true;
      }
    }
    return false;
  }

  function videoRegions(pixels, lines, { artwork, tone, desktopPane, header, groupTitle, profiles }) {
    if (!artwork || !tone || !(header || groupTitle || profiles.length)) return [];
    const pane = desktopPane || header?.pane || { x0: 0, x1: pixels.width };
    const divider = !header && groupTitle ? headerDivider(pixels, .16 * pixels.height, pane, true) : null;
    const top = Math.ceil(header?.bodyTop ?? Math.max(groupTitle?.y1 ?? 0, (divider ?? -1) + 1));
    const minimum = Math.max(30, .045 * Math.min(width(pane), pixels.height));
    // A thumbnail touching the divider can belong to the same component as the header.
    const cut = top > 0 ? components(pixels, tone, top, pixels.height, 14, 0, pane)
      .filter(box => box.y0 <= top + 2 && !artwork.some(other => other.y0 >= top - 2 &&
        width(other) >= .8 * width(box) && height(other) >= .8 * height(box) && overlap(box, other) >= .9)) : [];
    const times = lines.filter(({ text }) => /^\s*\d{1,2}(?:\s*:\s*\d{2}){1,2}\s*$/u.test(text));
    return [...artwork, ...cut].filter(box => {
      const w = width(box), h = height(box);
      if (box.y0 < top - 2 || box.x0 < pane.x0 || box.x1 > pane.x1 || w < minimum || h < minimum ||
          w > .85 * width(pane) || w < .40 * h || w > 2.4 * h || box.fill < .65) return false;
      if (profiles.some(({ avatar }) => w <= 1.13 * width(avatar) && h <= 1.13 * height(avatar) &&
          overlap(box, avatar) >= .85)) return false;
      const duration = times.some(({ box: time }) => time.y0 >= box.y0 + .67 * h && time.y1 <= box.y1 &&
        time.x0 >= box.x0 && time.x1 <= box.x1 && Math.min(time.x0 - box.x0, box.x1 - time.x1) <= .22 * w);
      return videoControl(pixels, box, duration);
    });
  }

  function splitSticker(pixels, tone, shapes, avatar, side, occupied) {
    const size = length(avatar);
    const left = side === "left";
    const distanceToAvatar = box => left ? box.x0 - avatar.x1 : avatar.x0 - box.x1;
    const pieces = shapes.filter(box => {
      const distance = distanceToAvatar(box);
      return distance >= .08 * size && distance <= 3.3 * size &&
        box.y0 >= avatar.y0 - .45 * size && box.y0 <= avatar.y0 + .85 * size &&
        width(box) >= .24 * size && width(box) <= 2.1 * size && height(box) >= .42 * size &&
        height(box) <= 2.65 * size && box.fill < .93 && !occupied(box);
    });
    for (const near of pieces) {
      if (distanceToAvatar(near) > 1.25 * size) continue;
      for (const far of pieces) {
        const gap = left ? far.x0 - near.x1 : near.x0 - far.x1;
        const shared = Math.min(near.y1, far.y1) - Math.max(near.y0, far.y0);
        if (gap < 0 || gap > .35 * size || shared < .45 * Math.min(height(near), height(far))) continue;
        const box = bounds([near, far]);
        if (box.y0 > avatar.y0 + .45 * size || width(box) < 1.25 * size || height(box) < .82 * size ||
            width(box) > 1.72 * height(box) || !limitedPalette(pixels, box, tone)) continue;
        return { ...box, fill: (near.fill * width(near) * height(near) + far.fill * width(far) * height(far)) /
          (width(box) * height(box)) };
      }
    }
    return null;
  }

  function mediaProfiles(pixels, tone, lines, cards, shapes, avatars, textProfiles, pane) {
    const occupied = textProfiles.flatMap(({ avatar, bubble }) => [avatar, bubble]);
    const isOccupied = box => occupied.some(other => overlap(other, box) > .55);
    const profiles = [];
    for (const avatar of avatars) {
      if (avatar.clipped || isOccupied(avatar)) continue;
      const size = length(avatar);
      const center = (avatar.x0 + avatar.x1) / 2;
      const side = center < (pane.x0 + pane.x1) / 2 ? "left" : "right";
      const margin = side === "left" ? avatar.x0 - pane.x0 : pane.x1 - avatar.x1;
      const inChatLane = textProfiles.some(profile => profile.side === side &&
        Math.abs((profile.avatar.x0 + profile.avatar.x1) / 2 - center) <= .42 * size);
      if (!inChatLane && margin > Math.min(.16 * width(pane), 2 * size)) continue;

      let nearest = null;
      let nearestDistance = Infinity;
      for (const bubble of cards) {
        const gap = side === "left" ? bubble.x0 - avatar.x1 : avatar.x0 - bubble.x1;
        const drop = bubble.y0 - avatar.y0;
        if (gap < .04 * size || gap > 1.1 * size || drop < -.18 * size || drop > .95 * size ||
          width(bubble) < 1.2 * size || height(bubble) < .6 * size || isOccupied(bubble)) continue;
        const separation = gap + Math.abs(drop) * .45;
        if (separation >= nearestDistance) continue;
        const profile = { avatar, bubble, side, size };
        const name = nickname(pixels, tone, lines, profile);
        if (!name && !inChatLane && Math.abs(drop) > .2 * size) continue;
        nearest = { ...profile, name };
        nearestDistance = separation;
      }
      // A sticker may have separate pieces, with none wide enough to be a media card by itself.
      if (!nearest && avatar.fill >= .72 && textProfiles.some(profile => {
        const inset = profile.side === "left" ? profile.avatar.x0 - pane.x0 : pane.x1 - profile.avatar.x1;
        return Math.abs(inset - margin) <= .46 * size && Math.abs(profile.size - size) <= .23 * size;
      })) {
        const bubble = splitSticker(pixels, tone, shapes, avatar, side, isOccupied);
        if (bubble) {
          const profile = { avatar, bubble, side, size };
          nearest = { ...profile, name: nickname(pixels, tone, lines, profile) };
        }
      }
      if (nearest) {
        profiles.push(nearest);
        occupied.push(avatar, nearest.bubble);
      }
    }
    return profiles;
  }

  function quoteNameBounds(pixels, tone, line, start, end, separator) {
    const box = boxForRange(line, start, end);
    const colon = exactBoxForRange(line, separator, separator + 1);
    if (!box || !colon) return box;
    const rightLimit = Math.floor(colon.x0);
    if (rightLimit >= box.x1) return { ...box, rightLimit };
    // A symbol box can overlap the colon. Only shorten it at a gap near the end of the name.
    if (rightLimit <= box.x0 || box.x1 - rightLimit > .2 * width(box)) return box;
    const boundary = {
      x0: rightLimit - 1, x1: rightLimit, y0: Math.max(0, box.y0 - 1), y1: Math.min(pixels.height, box.y1 + 1),
    };
    return inkColumns(pixels, tone, boundary).length ? box : { ...box, x1: rightLimit, rightLimit };
  }

  function quotes(pixels, tone, shapes, lines, pairs) {
    const senders = [];
    const bodies = new Map();
    for (const { bubble, side, size } of pairs) {
      const edge = side === "left" ? bubble.x0 : bubble.x1;
      for (const rail of shapes) {
        if (width(rail) > size * .14 || height(rail) < size * .49 || width(rail) / height(rail) >= .23 || rail.fill < .68) continue;
        if (rail.y0 < bubble.y1 - size * .10 || rail.y0 > bubble.y1 + size * .9) continue;
        if (Math.abs(rail.x0 - edge) > size * .51) continue;
        const alongside = lines.filter(({ box }) => centerY(box) >= rail.y0 && centerY(box) <= rail.y1);
        const toLeft = side === "right" ? alongside.filter(({ box }) => {
          const gap = rail.x0 - box.x1;
          return gap >= 0 && gap <= size * .78;
        }) : [];
        const align = toLeft.length ? "x1" : "x0";
        const quotedLines = (toLeft.length ? toLeft : alongside.filter(({ box }) => {
          const gap = box.x0 - rail.x1;
          return gap >= 0 && gap <= size * .78;
        })).sort((a, b) => centerY(a.box) - centerY(b.box));
        const first = quotedLines[0];
        if (!first) continue;
        for (const line of quotedLines) {
          if (Math.abs(line.box[align] - first.box[align]) > size * .35) continue;
          if (!bodies.has(line)) bodies.set(line, 0);
        }
        if (centerY(first.box) > rail.y0 + size * .62 || bodies.get(first)) continue;
        const match = first.text.match(/^\s*([\p{L}\p{N}\p{So}][\p{L}\p{N}\p{So}\p{M}\u200d_@. ·'’-]{0,32}?)\s*[:：]/u);
        if (!match || /^[\d ]+$/.test(match[1])) continue;
        const start = match[0].indexOf(match[1]);
        const sender = quoteNameBounds(pixels, tone, first, start, start + match[1].length, match[0].length - 1);
        if (sender) senders.push({ box: sender, label: match[1] });
        bodies.set(first, match[0].length);
      }
    }
    return { senders, quoteBodies: Array.from(bodies, ([line, start]) => ({ line, start })) };
  }

  function titleBounds(line, pixels) {
    const suffix = line.text.match(/\(\s*[1-9](?:\s*[0-9]){0,3}\s*\)\s*$/u);
    if (!suffix || !/\p{L}/u.test(line.text.slice(0, suffix.index))) return null;
    const title = exactBoxForRange(line, 0, suffix.index);
    const count = exactBoxForRange(line, suffix.index, line.text.length);
    if (!title || !count || count.x0 <= title.x0) return null;
    if (pixels && count.x0 - title.x1 > height(title)) {
      // A valid count can follow a title whose intervening glyphs the OCR skipped.
      const gap = { x0: title.x1, x1: count.x0, y0: title.y0, y1: title.y1 };
      const at = pixelIndex(pixels, (gap.x0 + gap.x1) / 2, Math.max(0, gap.y0 - 2));
      const tone = pixels.data.subarray(at, at + 3);
      if (inkColumns(pixels, tone, gap).length >= .3 * height(title)) return null;
    }
    return bounds([title, count]);
  }

  function headerDivider(pixels, before, pane, last = false) {
    const { data, height } = pixels;
    const paneWidth = width(pane);
    const reach = Math.max(3, Math.round(.004 * height));
    const step = Math.ceil(.86 * paneWidth / 48);
    const start = Math.max(12, Math.round(.016 * height));
    let divider = null;
    for (let y = start; y < before && y + reach < height; y++) {
      let probes = 0, edge = 0, rail = 0;
      for (let x = pane.x0 + Math.ceil(.07 * paneWidth); x < pane.x0 + .93 * paneWidth; x += step) {
        const at = pixelIndex(pixels, x, y);
        const above = pixelIndex(pixels, x, y - reach);
        const below = pixelIndex(pixels, x, y + reach);
        probes++;
        if (distance(data, at, [data[above], data[above + 1], data[above + 2]]) < 14) continue;
        edge++;
        if (distance(data, at, [data[below], data[below + 1], data[below + 2]]) >= 14) rail++;
      }
      if (edge < .8 * probes || rail < .35 * probes) continue;
      if (!last) return y;
      divider = y;
    }
    return divider;
  }

  function titleCropAboveDivider(pixels, candidates, divider, pane) {
    const paneWidth = width(pane);
    const start = candidates.filter(({ box, text }) => box.x0 < pane.x0 + .17 * paneWidth &&
      box.y0 > .15 * divider && box.y1 < divider && /\p{L}/u.test(text))
      .sort((a, b) => a.box.x0 - b.box.x0)[0]?.box;
    const size = start ? height(start) : .36 * divider;
    const padding = Math.ceil(.35 * size);
    const row = {
      x0: Math.max(pane.x0 + Math.ceil(.015 * paneWidth), (start?.x0 ?? pane.x0) - 1.5 * size),
      x1: pane.x0 + Math.floor(.86 * paneWidth),
      y0: Math.max(0, (start?.y0 ?? .23 * divider) - padding),
      y1: Math.min(divider, (start?.y1 ?? .77 * divider) + padding),
    };
    const at = pixelIndex(pixels, pane.x0 + .63 * paneWidth, Math.max(0, row.y0 - 2));
    const tone = pixels.data.subarray(at, at + 3);
    const columns = inkColumns(pixels, tone, row);
    const first = columns[0];
    if (!first || first.x0 > pane.x0 + .22 * paneWidth) return null;
    let last = first;
    for (const column of columns.slice(1)) {
      if (column.x0 - last.x1 > Math.max(6, 1.6 * size)) break;
      last = column;
    }
    if (last.x1 - first.x0 < size) return null;
    return { ...row, x0: Math.max(pane.x0, first.x0 - padding), x1: Math.min(row.x1, last.x1 + padding),
      allowUnnumbered: pane.x0 > 0 || pixels.width > 1.12 * pixels.height };
  }

  function chatHeader(lines, pairs, pixels, divider, pane) {
    const empty = { groupTitle: null, titleCrop: null };
    if (pairs.length < 2) return empty;
    // A pair of title glyphs can resemble a small avatar and bubble.
    const chatBelow = divider && pairs.filter(({ avatar, bubble }) => avatar.y0 >= divider && bubble.y0 >= divider).length >= 2;
    const limit = chatBelow ? divider : Math.min(...pairs.map(({ bubble }) => bubble.y0));
    const candidates = lines.filter(({ box }) => box.x0 >= pane.x0 && box.x1 <= pane.x1 &&
      box.y0 < .15 * pixels.height && box.y1 < limit && height(box) >= 8);
    for (const line of candidates) {
      const { box, text, confidence } = line;
      // Sparse OCR sometimes puts the count on its own line and drops its opening parenthesis.
      if (confidence < 42 || !/(?:\(\s*|^|\s)[1-9](?:\s*[0-9]){0,3}\s*\)\s*$/u.test(text)) continue;
      const row = candidates.filter(({ box: part }) => part.x0 <= box.x0 &&
        part.x1 <= box.x1 && Math.abs(centerY(part) - centerY(box)) <= .4 * Math.max(height(part), height(box)) &&
        Math.min(part.y1, box.y1) - Math.max(part.y0, box.y0) >= .5 * Math.min(height(part), height(box)));
      const start = row.filter(part => part.box.x0 < pane.x0 + .17 * width(pane) &&
        !(part.confidence < 25) && /\p{L}/u.test(part.text)).sort((a, b) => a.box.x0 - b.box.x0)[0];
      if (!start) continue;

      const title = confidence < 48 ? null : titleBounds(line, pixels);
      const area = bounds([start.box, box]);
      const padding = Math.ceil(.32 * Math.max(height(start.box), height(box)));
      if (!title || start.box.x0 < title.x0) {
        const titleCrop = { x0: Math.max(pane.x0, area.x0 - padding), y0: Math.max(0, area.y0 - padding),
          x1: Math.min(pane.x1, area.x1 + padding), y1: Math.min(limit, area.y1 + padding) };
        // Cover the adjacent prefix even when the focused read is unavailable.
        const groupTitle = title && start.box.x1 <= title.x0 && title.x0 - start.box.x1 < height(title)
          ? bounds([start.box, title]) : title;
        return { groupTitle, titleCrop };
      }
      return { groupTitle: title, titleCrop: null };
    }
    // A toolbar divider and chat rows below it allow a focused read even when sparse OCR misses the count.
    return chatBelow ? { groupTitle: null, titleCrop: titleCropAboveDivider(pixels, candidates, divider, pane) } : empty;
  }

  function colorShare(pixels, box) {
    const step = Math.max(1, Math.floor(Math.min(width(box), height(box)) / 9));
    let vivid = 0;
    let sampled = 0;
    for (let y = box.y0; y < box.y1; y += step) {
      for (let x = box.x0; x < box.x1; x += step) {
        const i = pixelIndex(pixels, x, y);
        const { data } = pixels;
        const high = Math.max(data[i], data[i + 1], data[i + 2]);
        const low = Math.min(data[i], data[i + 1], data[i + 2]);
        if (high - low >= 22) vivid++;
        sampled++;
      }
    }
    return vivid / sampled;
  }

  function toolbarText(pixels, tone, area, gap, leadingGap = gap) {
    const columns = inkColumns(pixels, tone, area);
    if (!columns.length || columns[0].x0 - area.x0 > leadingGap) return null;
    let end = 1;
    while (end < columns.length && columns[end].x0 - columns[end - 1].x1 <= gap) end++;
    return bounds(columns.slice(0, end));
  }

  function textRows(pixels, tone, area) {
    const rows = [];
    for (let y = Math.ceil(area.y0); y < area.y1; y++) {
      let ink = 0;
      for (let x = Math.ceil(area.x0); x < area.x1; x++) {
        if (distance(pixels.data, pixelIndex(pixels, x, y), tone) > 85) ink++;
      }
      if (ink < 2) continue;
      const last = rows.at(-1);
      if (last && y - last.y1 <= 1) last.y1 = y + 1;
      else rows.push({ y0: y, y1: y + 1 });
    }
    return rows;
  }

  function phoneEdges(pixels, center) {
    const { width: w, height: h, data } = pixels;
    function edge(direction) {
      for (let x = Math.round(center); x >= 0 && x < w; x += direction) {
        let dark = 0;
        for (let probe = 0; probe < 12; probe++) {
          const y = (.36 + .033 * probe) * h;
          const i = pixelIndex(pixels, x, y);
          if (Math.max(data[i], data[i + 1], data[i + 2]) < 55) dark++;
        }
        if (dark >= 10) return x - direction;
      }
      return direction < 0 ? 0 : w;
    }
    return { x0: edge(-1), x1: edge(1) };
  }

  function centeredHeader(pixels, tone, shapes, lines) {
    const { width: w, height: h, data } = pixels;
    if (Math.min(...tone) < 200) return null;
    const notch = shapes.find(box => {
      if (box.y0 >= .17 * h || height(box) < 9 || width(box) <= .11 * w || width(box) > .38 * w ||
          width(box) < height(box) * 2.4 || width(box) >= height(box) * 6.5 || box.fill < .72) return false;
      const center = pixelIndex(pixels, (box.x0 + box.x1) / 2, centerY(box));
      return Math.max(data[center], data[center + 1], data[center + 2]) < 50;
    });
    if (!notch) return null;
    const middle = (notch.x0 + notch.x1) / 2;
    const pane = phoneEdges(pixels, middle);
    const portrait = shapes.find(box => box.y0 >= notch.y1 && box.y0 - notch.y1 < .7 * height(notch) &&
      width(box) >= .32 * width(notch) && width(box) <= .72 * width(notch) &&
      Math.abs((box.x0 + box.x1) / 2 - middle) <= .2 * width(box) &&
      Math.abs(width(box) - height(box)) <= .28 * width(box) && colorShare(pixels, box) >= .24);
    if (!portrait) return null;
    const size = height(portrait);
    const controls = shapes.some(box => Math.abs(centerY(box) - centerY(portrait)) <= .52 * size &&
      (box.x1 < portrait.x0 - size || box.x0 > portrait.x1 + size) &&
      box.x0 >= pane.x0 && box.x1 <= pane.x1 && width(box) > .14 * size && height(box) >= .16 * size);
    if (!controls) return null;
    const line = lines.find(({ box, text, confidence }) => confidence >= 48 &&
      /\p{L}[\p{L}\p{N}]/u.test(text) && !/[!?]$/.test(text) &&
      box.y0 >= portrait.y1 - .10 * size && box.y0 <= portrait.y1 + .30 * size &&
      height(box) <= .47 * size && Math.abs((box.x0 + box.x1) / 2 - middle) < .22 * size &&
      box.x0 >= pane.x0 && box.x1 <= pane.x1);
    if (!line) return null;
    const title = { x0: Math.max(pane.x0, line.box.x0 - 2), y0: Math.max(portrait.y1, line.box.y0 - 2),
      x1: Math.min(pane.x1, line.box.x1 + 2), y1: line.box.y1 + 2 };
    return { kind: "centered", title, portrait, pane, bodyTop: title.y1 + .20 * size, confirmed: true };
  }

  function memberStatus(text) {
    return /^\s*\d[\d,. ]*\s*(?:online|active|members?|人(?:在线|活跃)?|在线|活跃)\s*$/iu.test(text);
  }

  function inlineHeader(pixels, tone, shapes, lines, profiles) {
    const { width: w, height: h } = pixels;
    const compact = shapes.filter(box => width(box) >= 3 && height(box) >= 3);
    const minimum = Math.max(13, Math.min(w, h) * .021);
    const maximum = Math.min(w, h) * .18;
    const portraits = compact.filter(box => {
      const boxWidth = width(box), boxHeight = height(box);
      return box.y0 < Math.min(.19 * h, .23 * w) && Math.min(boxWidth, boxHeight) >= minimum &&
        Math.max(boxWidth, boxHeight) <= maximum && boxWidth / boxHeight >= .76 &&
        boxWidth / boxHeight <= 1.31 && box.fill >= .37 && colorShare(pixels, box) >= .16;
    });
    for (const portrait of portraits) {
      const size = height(portrait);
      const wide = w > h * 1.15 && portrait.x0 > .23 * w && portrait.x1 < .67 * w;
      const control = box => Math.abs(centerY(box) - centerY(portrait)) < .47 * size &&
        height(box) >= Math.max(3, size * .075) && height(box) <= .86 * size &&
        width(box) <= 1.08 * size;
      const leading = !wide ? portrait.x0 < .24 * w && compact.some(box =>
        box.x1 < portrait.x0 - 2 && portrait.x0 - box.x1 < 1.7 * size && control(box)) :
        compact.some(box => box.y0 >= portrait.y1 + .28 * size && box.y0 <= portrait.y1 + 2.5 * size &&
          Math.abs(box.x0 - portrait.x0) <= .18 * size && Math.abs(width(box) - width(portrait)) < .25 * size);
      if (!leading) continue;
      const right = compact.filter(box => box.x0 > portrait.x1 + 1.25 * size && box.x0 > .62 * w && control(box));
      if (!right.length) continue;
      const start = portrait.x1 + 2;
      const rowEnd = Math.min(w, start + Math.ceil(.88 * size));
      const rows = textRows(pixels, tone, { x0: start, x1: rowEnd, y0: portrait.y0, y1: portrait.y1 })
        .filter(row => height(row) >= .17 * size && height(row) <= .72 * size);
      const row = rows.find(row => row.y0 < centerY(portrait) + .13 * size);
      if (!row) continue;
      const gap = Math.max(4, Math.round(height(row) * .62));
      const title = toolbarText(pixels, tone, { x0: start, x1: w - 2,
        y0: Math.max(portrait.y0, row.y0 - 1), y1: Math.min(portrait.y1, row.y1 + 1) }, gap, Math.max(gap, .36 * size));
      if (!title || width(title) < .50 * size || width(title) >= .69 * w ||
        right.some(box => overlap(box, title) > .45 && width(box) >= .55 * size)) continue;
      if (!right.some(box => box.x0 - title.x1 >= Math.max(4, .14 * size))) continue;
      const evidence = lines.filter(({ box }) => box.x0 >= start - 2 && box.x0 <= title.x0 + size * .55 &&
        box.y0 >= title.y1 && box.y1 <= portrait.y1 + size * .12);
      const countLine = evidence.find(({ text }) => memberStatus(text));
      const isChat = profiles.some(({ bubble }) => bubble.y0 >= portrait.y1) || countLine;
      if (!isChat) continue;
      const count = countLine && { ...countLine.box };
      const second = !count && !wide && rows.find(part => part.y0 >= title.y1 + 2 && height(part) < height(row) * .85);
      const status = second && toolbarText(pixels, tone, { x0: start, x1: Math.min(w, start + 3 * size),
        y0: second.y0, y1: Math.min(portrait.y1 + 1, second.y1 + 1) }, Math.max(4, height(second) * .75));
      const label = wide && lines.some(line => {
        if (line.confidence < 58) return false;
        const spans = spanBoxes(line, title);
        if (!spans.length) return false;
        const value = line.text.slice(spans[0].start, spans.at(-1).end);
        return /\p{L}.*\p{L}/u.test(value);
      });
      return { kind: wide ? "split" : "inline", title: {
        x0: Math.max(portrait.x1, title.x0 - 2), x1: title.x1 + 2,
        y0: title.y0 - 2, y1: Math.min(count?.y0 ?? portrait.y1 + 1, title.y1 + 2),
      }, portrait, count, status, pane: { x0: wide ? portrait.x0 - .38 * size : 0, x1: w },
      bodyTop: Math.ceil(portrait.y1 + .12 * size), confirmed: label };
    }
    return null;
  }

  function numberedHeader(pixels, tone, shapes, lines) {
    const { width: w, height: h } = pixels;
    const line = lines.find(({ box, text, confidence }) => confidence >= 32 && box.y0 < .09 * h &&
      box.x0 < .28 * w && box.x1 < .77 * w && /[（([\s]\s*\d{1,4}\s*[)）\]]\s*$/u.test(text) &&
      /\p{L}/u.test(text));
    if (!line) return null;
    const band = { y0: line.box.y0, y1: line.box.y1 };
    const controls = shapes.filter(box => box.y0 < band.y1 && box.y1 > band.y0 && width(box) >= 4 &&
      width(box) < .10 * w && height(box) >= 2 && height(box) < .085 * h);
    const left = controls.find(box => box.x1 <= line.box.x0 + .04 * w && box.x0 < .21 * w);
    const right = controls.find(box => box.x0 > .78 * w && box.x0 - line.box.x1 > .08 * w);
    if (!left || !right) return null;
    const start = left.x1 + 2;
    const row = textRows(pixels, tone, { ...band, x0: start, x1: Math.min(line.box.x1, start + .21 * w) })
      .find(row => height(row) >= 5);
    if (!row) return null;
    const title = toolbarText(pixels, tone, { y0: Math.max(0, row.y0 - 1), y1: row.y1 + 1,
      x0: start, x1: right.x0 }, Math.max(4, .036 * w));
    if (!title || width(title) < .16 * w || title.x1 < line.box.x1 - .08 * w) return null;
    return { kind: "numbered", title: { x0: title.x0 - 1, x1: title.x1 + 2,
      y0: Math.max(0, title.y0 - 1), y1: title.y1 + 2 }, pane: { x0: 0, x1: w },
    bodyTop: Math.ceil(Math.max(title.y1, right.y1) + .01 * h), confirmed: true };
  }

  function conversationHeader(pixels, tone, lines, profiles = []) {
    if (!tone) return null;
    const top = Math.ceil(Math.min(.43 * pixels.height, .46 * pixels.width));
    const strong = components(pixels, tone, 0, top, 53);
    const centered = centeredHeader(pixels, tone, strong, lines);
    if (centered) return { ...centered, tone };
    const shapes = components(pixels, tone, 0, top, 20);
    const header = inlineHeader(pixels, tone, shapes, lines, profiles) || numberedHeader(pixels, tone, strong, lines);
    return header && { ...header, tone };
  }

  function portraitShapes(pixels, tone, top, minimum, maximum, pane, requireColor = true) {
    const start = Math.max(0, Math.floor(top));
    const end = Math.min(pixels.height, Math.ceil(pane?.y1 ?? pixels.height));
    const sharp = components(pixels, tone, start, end, 48, 0, pane);
    const colors = components(pixels, tone, start, end, 32, 24, pane);
    const portraits = avatarCandidates([...sharp, ...colors], minimum, maximum)
      .filter(box => !requireColor || colorShare(pixels, box) >= .18)
      .sort((a, b) => {
        const square = box => Math.min(width(box), height(box)) / Math.max(width(box), height(box));
        return square(b) - square(a) || length(b) - length(a);
      });
    const distinct = [];
    for (const box of portraits) {
      if (!distinct.some(other => overlap(box, other) >= .75)) distinct.push(box);
    }
    return distinct;
  }

  function closeLane(a, b) {
    const size = Math.min(width(a), width(b));
    return Math.abs((a.x0 + a.x1 - b.x0 - b.x1) / 2) <= .32 * size &&
      Math.abs(width(a) - width(b)) <= .36 * size && Math.abs(centerY(a) - centerY(b)) >= .8 * size;
  }

  function nearbyMessage(lines, avatar, side, pane) {
    const size = length(avatar);
    return lines.some(({ box, text }) => {
      const gap = side === "left" ? box.x0 - avatar.x1 : avatar.x0 - box.x1;
      return box.x0 >= pane.x0 && box.x1 <= pane.x1 && /\p{L}/u.test(text) && gap >= 0 &&
        gap <= 2.2 * size && box.y0 <= avatar.y1 + .5 * size && box.y1 >= avatar.y0 - 2.4 * size;
    });
  }

  function listName(lines, avatar, end, below = false, desktop = false, cell = null) {
    const size = length(avatar);
    const area = below ? { x0: cell?.x0 ?? avatar.x0 - .12 * size, x1: cell?.x1 ?? avatar.x1 + .12 * size,
      y0: avatar.y1 + .04 * size, y1: avatar.y1 + .53 * size } :
      { x0: avatar.x1 + .06 * size, x1: desktop ? end : Math.min(avatar.x1 + 4 * size, end),
        y0: avatar.y0 - .06 * size, y1: avatar.y0 + (desktop ? .69 : .51) * size };
    const choices = [];
    for (const line of lines) {
      const spans = spanBoxes(line, area);
      if (!spans.length) continue;
      const start = spans[0].start;
      const label = line.text.slice(start, spans.at(-1).end).trimEnd();
      const clock = desktop && !below && label.match(/\s+(?:\d{1,2}\s*[:：]\s*\d{2}(?:\s*[ap]m)?|\d{1,2}\s*月\s*\d{1,2}\s*日|昨天|前天|yesterday)$/iu);
      const title = clock ? label.slice(0, clock.index).trimEnd() : label;
      if (!/\p{L}/u.test(title) || /[:：]/u.test(title) || (!desktop && /[\[\]]/u.test(title)) ||
          title.length > 54 || (desktop && !desktopLabel(title))) continue;
      const box = boxForRange(line, start, start + title.length);
      if (box.x0 < area.x0 - .15 * size || !below && box.x0 - avatar.x1 > .70 * size ||
          height(box) < .12 * size || height(box) > .64 * size) continue;
      choices.push({ box, label: title });
    }
    return choices.sort((a, b) => a.box.y0 - b.box.y0)[0] || null;
  }

  function sidebarPortraits(pixels, lines, shapes, end, minimum, maximum, desktop = false, tabbed = false) {
    const sidebar = shapes.filter(box => box.x1 <= end && width(box) >= minimum && width(box) <= maximum);
    const named = sidebar.map(avatar => ({ avatar, name: listName(lines, avatar, end, false, desktop) })).filter(({ name }) => name);
    let lane = [];
    for (const row of named) {
      const aligned = named.filter(other => other === row || closeLane(other.avatar, row.avatar));
      if (aligned.length > lane.length) lane = aligned;
    }
    if (lane.length < (desktop ? 2 : 3)) return { entries: [], bounds: null };
    if (tabbed) {
      const anchors = [...lane];
      const topRow = Math.min(...anchors.map(row => row.avatar.y0));
      const topIcons = sidebar.filter(box => box.y1 + .25 * length(box) < topRow);
      for (const avatar of sidebar) {
        if (lane.some(row => overlap(row.avatar, avatar) > .65) ||
            !anchors.some(row => closeLane(row.avatar, avatar))) continue;
        if (topIcons.includes(avatar) && topIcons.filter(peer =>
          Math.abs(centerY(peer) - centerY(avatar)) <= .28 * length(avatar) &&
          Math.abs(width(peer) - width(avatar)) <= .35 * width(avatar)).length >= 3) continue;
        const size = length(avatar);
        // The shortcut caption is centered below its icon, outside the list's title column.
        const rowText = lines.some(({ box }) => box.x0 >= avatar.x1 + .10 * size &&
          box.x0 <= avatar.x1 + 1.4 * size && centerY(box) >= avatar.y0 && centerY(box) <= avatar.y1 + .4 * size);
        if (rowText || avatar.y0 >= topRow) {
          lane.push({ avatar, name: listName(lines, avatar, end, false, true) });
        }
      }
    }
    lane.sort((a, b) => a.avatar.y0 - b.avatar.y0);
    const first = lane[0].avatar;
    const rowSize = Math.round(length(first));
    const gaps = lane.slice(1).map(({ avatar }, i) => avatar.y0 - lane[i].avatar.y0)
      .filter(gap => gap >= rowSize * 1.04 && gap <= (tabbed ? 2.2 : 1.65) * rowSize).sort((a, b) => a - b);
    if (gaps.length >= 2) {
      const middle = Math.floor(gaps.length / 2);
      const pitch = Math.round((gaps[middle] + gaps[Math.floor((gaps.length - 1) / 2)]) / 2);
      const start = tabbed && first.y0 - pitch >= .12 * pixels.height ? first.y0 - pitch : first.y0 + pitch;
      for (let y = start; y + .34 * rowSize < pixels.height; y += pitch) {
        const avatar = { x0: first.x0, x1: first.x1, y0: y, y1: Math.min(pixels.height, y + rowSize) };
        if (lane.some(row => overlap(avatar, row.avatar) > .55)) continue;
        const name = listName(lines, avatar, end, false, desktop);
        const clipped = height(avatar) < rowSize;
        if ((!name && !clipped) || colorShare(pixels, avatar) < (tabbed ? .10 : .16)) continue;
        lane.push({ avatar: { ...avatar, clipped }, name });
      }
    }
    const shortcuts = sidebar.filter(box => box.y1 < first.y0 - .35 * rowSize &&
      Math.abs(width(box) - rowSize) <= .35 * rowSize);
    const strip = shortcuts.filter(box => shortcuts.filter(other => Math.abs(other.y0 - box.y0) < .30 * rowSize).length >= 3);
    const ordered = [...strip].sort((a, b) => a.x0 - b.x0);
    const shortcutsWithNames = ordered.map((avatar, i) => {
      const size = length(avatar);
      const cell = tabbed ? {
        x0: ordered[i - 1] ? (ordered[i - 1].x1 + avatar.x0) / 2 : Math.max(0, avatar.x0 - .5 * size),
        x1: ordered[i + 1] ? (avatar.x1 + ordered[i + 1].x0) / 2 : Math.min(end, avatar.x1 + .5 * size),
      } : null;
      return { avatar, name: listName(lines, avatar, end, true, tabbed, cell), shortcut: true };
    });
    const entries = [...lane, ...shortcutsWithNames];
    return { entries, bounds: { x0: Math.max(0, first.x0 - .18 * rowSize), x1: end,
      y0: Math.min(first.y0, ...strip.map(box => box.y0)) - 3, y1: pixels.height } };
  }

  function additionalPortraits(pixels, lines, header, knownAvatars, profiles = []) {
    const { pane } = header;
    const paneWidth = pane.x1 - pane.x0;
    const tone = header.tone;
    const size = header.portrait ? length(header.portrait) : paneWidth * .16;
    const minimum = Math.max(10, .40 * size);
    const maximum = header.kind === "split" ? 2.3 * size : 1.42 * size;
    const shapes = portraitShapes(pixels, tone, header.bodyTop, minimum, maximum);
    const sidebar = header.kind === "split"
      ? sidebarPortraits(pixels, lines, shapes, pane.x0, width(header.portrait), 2.3 * width(header.portrait))
      : { entries: [], bounds: null };
    const candidates = shapes.filter(box => {
      const edge = Math.min(box.x0 - pane.x0, pane.x1 - box.x1);
      return edge >= -2 && edge <= Math.min(paneWidth * .14, .95 * width(box)) &&
        centerY(box) < .90 * pixels.height && (header.kind !== "split" || length(box) <= 1.4 * size);
    });
    const entries = [...sidebar.entries];
    for (const avatar of candidates) {
      const side = (avatar.x0 + avatar.x1) / 2 < (pane.x0 + pane.x1) / 2 ? "left" : "right";
      const lane = [...knownAvatars, ...candidates].some(other => closeLane(avatar, other));
      if (!lane && !nearbyMessage(lines, avatar, side, pane)) continue;
      entries.push({ avatar: { ...avatar, topLimit: Math.floor(header.bodyTop) - 2 }, side });
    }
    const names = entries.filter(({ name }) => name).map(({ name }) => name.box);
    const avatars = entries.map(({ avatar }) => avatar);
    if (header.portrait) avatars.unshift(header.portrait);
    const artworkLabels = new Set(profiles.filter(({ name }) => name && !name.label && colorShare(pixels, name.box) >= .28)
      .map(({ name }) => name.box));
    return { avatars, names, artworkLabels, sidebar: sidebar.bounds };
  }

  function nicknameAboveMessage(pixels, header, { bubble, avatar }, previous) {
    const size = length(avatar);
    const area = {
      x0: bubble.x0 + .14 * size,
      x1: Math.min(header.pane.x1, bubble.x0 + 4.2 * size),
      y0: Math.max(header.bodyTop, bubble.y0 - .76 * size, (previous?.y1 ?? 0) + 1),
      y1: bubble.y0 - 1,
    };
    if (height(area) < .19 * size) return null;
    const tone = dominantTone(pixels, area) || header.tone;
    const name = pixelNickname(pixels, tone, area, bubble.x0 + .42 * size, "left", size, Math.max(6, size * .31));
    return name && width(name) >= .46 * size && height(name) <= .52 * size ? name : null;
  }

  function leftMessageRows(pixels, header, avatars, profiles) {
    if (header.kind === "inline") return profiles.filter(({ avatar, bubble, side }) =>
      side === "left" && bubble.y0 >= header.bodyTop && bubble.y0 <= avatar.y0 + .06 * length(avatar));
    if (header.kind !== "centered") return [];
    const { pane, tone } = header;
    const incoming = avatars.filter(box => box !== header.portrait && box.y0 >= header.bodyTop &&
      box.x0 >= pane.x0 && box.x1 < pane.x0 + .27 * width(pane));
    const rows = [];
    const shapes = components(pixels, tone, Math.ceil(header.bodyTop), Math.floor(.91 * pixels.height), 55);
    for (const bubble of shapes) {
      if (bubble.fill < .66 || bubble.x1 > pane.x1) continue;
      const avatar = incoming.find(box => {
        const size = length(box);
        const gap = bubble.x0 - box.x1;
        return gap >= 0 && gap <= .68 * size && width(bubble) >= 1.6 * size && height(bubble) >= .67 * size &&
          box.y0 < bubble.y1 + 2 * size && box.y1 > bubble.y0 - .5 * size;
      });
      if (avatar && surface(pixels, bubble, tone).flatness >= .43) rows.push({ bubble, avatar });
    }
    return rows;
  }

  function labelInk(pixels, box) {
    const rgb = [0, 0, 0];
    let count = 0;
    for (let y = Math.ceil(box.y0); y < box.y1; y++) {
      for (let x = Math.ceil(box.x0); x < box.x1; x++) {
        const i = pixelIndex(pixels, x, y);
        const { data } = pixels;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        if (Math.max(r, g, b) - Math.min(r, g, b) < 28 || Math.min(r, g, b) > 192) continue;
        rgb[0] += r;
        rgb[1] += g;
        rgb[2] += b;
        count++;
      }
    }
    return count >= 5 ? rgb.map(value => value / count) : null;
  }

  function repeatedMessageSenders(pixels, lines, header, labels) {
    // Some conversations omit the avatar on later messages from the same sender.
    const repeated = [];
    for (const label of labels) {
      const source = lines.find(({ box, text, confidence }) => confidence >= 55 && box.x0 >= label.x0 - 2 &&
        box.x1 <= label.x1 + 2 && overlap(box, label) >= .65 && /^[\p{L}\p{M}\p{N} ._'’-]{2,40}$/u.test(text));
      if (!source) continue;
      const ink = labelInk(pixels, source.box);
      if (!ink) continue;
      const size = height(source.box);
      for (const entry of lines) {
        const { box } = entry;
        if (entry === source || entry.text !== source.text || entry.confidence < 55 || box.y0 < header.bodyTop ||
            Math.abs(box.x0 - source.box.x0) > .35 * size || Math.abs(height(box) - size) > .25 * size) continue;
        const color = labelInk(pixels, box);
        if (color && color.every((value, i) => Math.abs(value - ink[i]) < 24)) repeated.push({ ...box });
      }
    }
    return repeated;
  }

  function messageSenderLayout(pixels, lines, header, avatars, profiles, known) {
    const rows = leftMessageRows(pixels, header, avatars, profiles).sort((a, b) => a.bubble.y0 - b.bubble.y0);
    const labels = [];
    let previous;
    for (const row of rows) {
      const name = nicknameAboveMessage(pixels, header, row, previous);
      if (name) labels.push(name);
      previous = row.bubble;
    }
    return {
      names: [...labels, ...repeatedMessageSenders(pixels, lines, header, [...known, ...labels])],
      bodies: rows.map(({ bubble }) => bubble),
    };
  }

  function captionCrop(pixels, tone, area, size, kind) {
    const columns = inkColumns(pixels, tone, area);
    if (!columns.length) return null;
    const box = bounds(columns);
    return width(box) >= 1.2 * size && height(box) >= .14 * size && height(box) <= .41 * size
      ? { ...box, kind } : null;
  }

  function messageCaptionCrops(pixels, header) {
    if (header.kind !== "inline" || !header.portrait || header.count) return [];
    const { pane, tone } = header;
    const size = length(header.portrait);
    const bottom = Math.floor(.91 * pixels.height);
    const shapes = components(pixels, tone, Math.ceil(header.bodyTop), bottom, 19)
      .filter(box => box.x0 >= pane.x0 && box.x1 <= pane.x1 && height(box) >= .58 * size && box.fill >= .61);
    const bubbles = shapes.filter(box => width(box) >= 1.45 * size && height(box) <= 3.1 * size);
    const crops = [];
    for (const rail of shapes) {
      if (width(rail) > .24 * size || height(rail) > 1.62 * size || rail.fill < .72) continue;
      const left = rail.x0 < (pane.x0 + pane.x1) / 2;
      const bubble = bubbles.find(box => {
        const gap = left ? box.x0 - rail.x1 : rail.x0 - box.x1;
        return gap >= .06 * size && gap < .63 * size && Math.abs(box.y0 - rail.y0) < .19 * size &&
          Math.abs(height(box) - height(rail)) < .25 * size;
      });
      if (!bubble) continue;
      const area = {
        x0: left ? Math.max(pane.x0, bubble.x0 - .18 * size) : bubble.x0,
        x1: left ? bubble.x1 : Math.min(pane.x1, bubble.x1 + .11 * size),
        y0: Math.max(header.bodyTop, rail.y0 - .81 * size),
        y1: rail.y0 - .15 * size,
      };
      const crop = captionCrop(pixels, tone, area, size, "reply");
      if (crop && !crops.some(other => overlap(other, crop) > .65)) crops.push({ ...crop, bubble });
    }
    // A small receipt can follow the last outgoing message in a conversation with reply captions.
    if (crops.length) {
      const last = bubbles.filter(box => box.x1 > pane.x1 - .45 * size && box.y1 > .66 * pixels.height &&
        colorShare(pixels, box) > .42).sort((a, b) => b.y1 - a.y1)[0];
      if (last) {
        const area = { x0: last.x0, x1: last.x1, y0: last.y1 + 1, y1: Math.min(bottom, last.y1 + .54 * size) };
        const receipt = captionCrop(pixels, tone, area, size, "receipt");
        if (receipt) crops.push(receipt);
      }
    }
    return crops.slice(0, 12);
  }

  function captionNames(readings) {
    const names = [];
    for (const [crop, { line, confidence }] of readings) {
      if (!line || confidence < 53) continue;
      const { text } = line;
      const match = crop.kind === "receipt" ? text.match(/^(?:seen\s+by\s+|已\s*读\s*[:：]\s*)(.+?)(?:\s*\+\s*\d+)?$/iu) :
        text.match(/^(?:you\s+replied\s+to\s+|你\s*回\s*复\s*了?\s*)(.+?)[.。]?$/iu) ||
        text.match(/^(.+?)(?:\s+replied\s+to\s+you|\s*回\s*复\s*了?\s*你)[.。]?$/iu);
      if (!match) continue;
      const value = match[1];
      const start = crop.kind === "receipt" || /^(?:you\s+replied|你\s*回\s*复)/iu.test(text)
        ? text.lastIndexOf(value) : match.index;
      for (const part of value.matchAll(/[^,，]+/gu)) {
        const name = part[0].trim();
        if (!/^[\p{L}\p{M}\p{N} _.'’·-]{2,48}$/u.test(name) || !/\p{L}/u.test(name)) continue;
        const from = start + part.index + part[0].indexOf(name);
        const box = exactBoxForRange(line, from, from + name.length);
        if (!box || overlap(box, crop) < .65) continue;
        names.push({ text: name, box, bubble: crop.bubble });
      }
    }
    return names;
  }

  function sameAvatarFragment(pixels, tone, fragment, avatar, atStart) {
    const step = Math.max(1, Math.ceil(width(fragment) / 27));
    const samples = [];
    for (let y = fragment.y0; y < fragment.y1; y += step) {
      for (let x = fragment.x0; x < fragment.x1; x += step) {
        const i = pixelIndex(pixels, x, y);
        if (distance(pixels.data, i, tone) > 28) samples.push({ x, y, i });
      }
    }
    if (samples.length < 12) return false;
    const offset = atStart ? avatar.y1 - fragment.y1 : avatar.y0 - fragment.y0;
    const slack = Math.round(.14 * height(avatar));
    for (let dy = -slack; dy <= slack; dy++) {
      for (let dx = -step; dx <= step; dx++) {
        let same = 0;
        for (const { x, y, i } of samples) {
          const refX = x + dx, refY = y + offset + dy;
          if (refX < avatar.x0 || refX >= avatar.x1 || refY < avatar.y0 || refY >= avatar.y1) continue;
          const j = pixelIndex(pixels, refX, refY);
          const data = pixels.data;
          if (Math.abs(data[i] - data[j]) + Math.abs(data[i + 1] - data[j + 1]) +
            Math.abs(data[i + 2] - data[j + 2]) < 118) same++;
        }
        if (same >= .78 * samples.length) return true;
      }
    }
    return false;
  }

  function repeatedAvatars(pixels, tone, shapes, colorCrops, profiles, lines, groupTitle, speakerIds, divider, pane) {
    const recovered = [];
    const below = divider === null ? [] : profiles.filter(({ avatar, bubble }) => avatar.y0 >= divider && bubble.y0 >= divider);
    // A divider can connect the topmost portrait to a much larger component.
    const start = (divider ?? 0) + 2;
    const edgeShapes = below.length >= 2
      ? components(pixels, tone, start, Math.min(pixels.height, start + Math.ceil(1.4 * Math.max(...below.map(({ avatar }) => height(avatar))))),
        14, 0, pane)
      : [];
    const edgeFragments = new Set(edgeShapes.filter(box => box.y0 <= start + 2 && height(box) < .65 * width(box)));
    const neighbors = [...shapes, ...edgeShapes];
    for (const shape of [...shapes, ...colorCrops, ...edgeFragments]) {
      const w = width(shape), h = height(shape);
      if (w < 10 || h < 5 || profiles.some(({ avatar }) => overlap(avatar, shape) > .65) ||
        recovered.some(avatar => overlap(avatar, shape) > .65)) continue;
      const clipped = h < .65 * w;
      const atDivider = edgeFragments.has(shape);
      const nearTop = shape.y0 <= 3 || atDivider ||
        (groupTitle && shape.y0 >= groupTitle.y1 && shape.y0 < .26 * pixels.height);
      const nearBottom = pixels.height - shape.y1 <= 3;
      if (clipped && (!nearTop && !nearBottom)) continue;

      let matchedSpeaker;
      for (const { avatar, side } of profiles) {
        const size = width(avatar);
        if (w < .56 * size || w > 1.12 * size || h > 1.12 * height(avatar) ||
          shape.x0 < avatar.x0 - .10 * size || shape.x1 > avatar.x1 + .10 * size) continue;
        if (clipped && h > .64 * height(avatar)) continue;
        if (!clipped && (h < .72 * height(avatar) || shape.outlined !== undefined)) continue;
        const adjacent = !clipped || neighbors.some(bubble => {
          const gap = side === "left" ? bubble.x0 - shape.x1 : shape.x0 - bubble.x1;
          const cut = nearTop ? Math.abs(bubble.y0 - shape.y0) : Math.abs(bubble.y1 - shape.y1);
          return gap >= 0 && gap <= 1.6 * size && cut <= Math.max(3, .10 * size) &&
            height(bubble) >= h && width(bubble) >= .85 * size && bubble.fill > .5;
        }) || lines.some(({ box, confidence }) => {
          const gap = side === "left" ? box.x0 - shape.x1 : shape.x0 - box.x1;
          return !(confidence < 55) && gap >= 0 && gap <= 1.85 * size &&
            Math.abs(centerY(box) - centerY(shape)) < .57 * height(avatar) && width(box) >= .75 * size;
        });
        if (!adjacent || !sameAvatarFragment(pixels, tone, shape, avatar, !clipped || nearTop)) continue;
        const speaker = speakerIds.get(avatar);
        if (matchedSpeaker !== undefined && speaker !== matchedSpeaker) {
          matchedSpeaker = undefined;
          break;
        }
        matchedSpeaker = speaker;
        if (!atDivider) break;
      }
      if (matchedSpeaker !== undefined) {
        const portrait = clipped ? { ...shape, clipped,
          x0: Math.max(pane.x0, shape.x0 - 2), x1: Math.min(pane.x1, shape.x1 + 2),
          y0: atDivider ? divider + 1 : shape.y0 } : { ...shape };
        recovered.push(portrait);
        speakerIds.set(portrait, matchedSpeaker);
      }
    }
    return recovered;
  }

  function avatarSlots(profiles, recovered, pixels, speakerIds, pane) {
    const avatars = profiles.map(({ avatar }) => avatar);
    if (profiles.length < 2) return [...avatars, ...recovered];
    const sizes = avatars.map(box => Math.max(width(box), height(box))).sort((a, b) => a - b);
    const typical = sizes[Math.floor(sizes.length / 2)];
    const size = sizes.findLast(value => value <= 1.17 * typical);
    return [...avatars, ...recovered].map(avatar => {
      if (avatar.clipped || width(avatar) > size || height(avatar) > size ||
        width(avatar) < .44 * size || height(avatar) < .74 * size) return avatar;
      const middle = (avatar.x0 + avatar.x1) / 2;
      const lane = avatars.map(box => (box.x0 + box.x1) / 2)
        .filter(x => Math.abs(x - middle) <= .20 * size).sort((a, b) => a - b);
      const center = lane[Math.floor(lane.length / 2)] ?? middle;
      const left = Math.max(pane.x0, Math.min(pane.x1 - size, avatar.x0,
        Math.max(avatar.x1 - size, Math.floor(center - size / 2))));
      const top = Math.max(0, Math.min(pixels.height - size, Math.floor(centerY(avatar) - size / 2)));
      const box = { x0: left, y0: top, x1: left + size, y1: top + size };
      if (profiles.some(({ bubble }) => overlap(bubble, box) > .08)) return avatar;
      speakerIds.set(box, speakerIds.get(avatar));
      return box;
    });
  }

  function fingerprint(pixels, box) {
    const samples = new Float32Array(6 * 6 * 3);
    for (let y = 0; y < 6; y++) {
      for (let x = 0; x < 6; x++) {
        const target = (y * 6 + x) * 3;
        for (const dy of [.25, .75]) {
          for (const dx of [.25, .75]) {
            const left = box.x0 + width(box) * (.1 + .8 * (x + dx) / 6);
            const top = box.y0 + height(box) * (.1 + .8 * (y + dy) / 6);
            const source = pixelIndex(pixels, left, top);
            for (let channel = 0; channel < 3; channel++) {
              samples[target + channel] += pixels.data[source + channel] / 4;
            }
          }
        }
      }
    }
    return samples;
  }

  function speakerKey(label) {
    return label.normalize("NFKC").toLowerCase()
      .replace(/(\p{Script=Han})\s+(?=\p{Script=Han})/gu, "$1").replace(/\s+/g, " ").trim();
  }

  function groupSpeakers(pixels, profiles, { groups, ids }) {
    const ordered = [...profiles].sort((a, b) => a.avatar.y0 - b.avatar.y0 || a.avatar.x0 - b.avatar.x0);
    for (const { avatar, side, name } of ordered) {
      const existing = ids.get(avatar);
      if (existing !== undefined) {
        if (name) {
          const group = groups[existing];
          if (group.key) name.label = group.key;
          else group.key = speakerKey(name.label);
          ids.set(name.box, existing);
        }
        continue;
      }
      const key = speakerKey(name?.label || "");
      const portrait = fingerprint(pixels, avatar);
      let closest;
      let distance = Infinity;
      for (const group of groups) {
        if (group.side !== side || (key && group.key && key !== group.key)) continue;
        const difference = portrait.reduce((sum, channel, i) => sum + Math.abs(channel - group.portrait[i]), 0) / portrait.length;
        const tolerance = key && group.key === key ? 22 : 10;
        if (difference > tolerance || difference >= distance) continue;
        closest = group;
        distance = difference;
      }
      if (!closest) {
        closest = { id: groups.length, side, key, portrait };
        groups.push(closest);
      } else if (!closest.key) {
        closest.key = key;
      }
      ids.set(avatar, closest.id);
      if (name) ids.set(name.box, closest.id);
    }
  }

  function matchQuoteSpeakers(profiles, senders, ids, labels = new Map()) {
    for (const { box, label } of senders) {
      const key = speakerKey(label);
      if (!key || ids.has(box)) continue;
      const matches = new Set();
      for (const { avatar, name } of profiles) {
        if (!name) continue;
        if (speakerKey(name.label || labels.get(name.box) || "") === key) matches.add(ids.get(avatar));
      }
      if (matches.size === 1) ids.set(box, matches.values().next().value);
    }
  }

  function regionsInPane(pixels, lines, model, colorCrops, pane) {
    const tone = dominantTone(pixels, pane);
    if (!tone) {
      const topTone = dominantTone(pixels, { x0: .10 * pixels.width, x1: .90 * pixels.width,
        y1: Math.min(.20 * pixels.height, .22 * pixels.width) });
      return { header: pane.x0 === 0 ? conversationHeader(pixels, topTone, lines) : null, avatars: [], associatedNames: [],
        messages: [], quoteBodies: [], graphics: [], profiles: [], quoteSenders: [], speakerIds: new Map() };
    }
    const shapes = components(pixels, tone, 0, pixels.height, 14, 0, pane);
    const shortest = Math.min(width(pane), pixels.height);
    const minimum = Math.max(14, shortest * .028);
    const minimumAvatar = Math.max(11, shortest * .012);
    const cards = cardCandidates(pixels, tone, shapes, minimum, pane);
    const outlines = cards.filter(box => box.fill < .6);
    const insideCard = box => outlines.some(card => width(card) > width(box) + 2 &&
      height(card) > height(box) + 2 && overlap(card, box) >= .98);
    // Words and icons inside an outlined card can resemble a small avatar and bubble.
    const messageShapes = shapes.filter(box => !insideCard(box));
    const likelyAvatars = avatarCandidates(messageShapes, minimumAvatar, shortest * .21);
    const { pairs: detectedPairs, bubbles } = profilePairs(pixels, tone, messageShapes, lines, model, likelyAvatars, minimumAvatar, pane);
    const divider = detectedPairs.length >= 2 ? headerDivider(pixels, .16 * pixels.height, pane) : null;
    let { groupTitle, titleCrop } = chatHeader(lines, detectedPairs, pixels, divider, pane);
    const titleArea = groupTitle || titleCrop;
    const pairs = titleArea ? detectedPairs.filter(({ avatar, bubble }) =>
      overlap(avatar, titleArea) < .65 || overlap(bubble, titleArea) < .65) : detectedPairs;
    const profiles = pairs.map(pair => ({ ...pair, name: nickname(pixels, tone, lines, pair) }));
    const speakerIds = new Map();
    const grouping = { groups: [], ids: speakerIds };
    groupSpeakers(pixels, profiles, grouping);
    const recovered = repeatedAvatars(pixels, tone, shapes, colorCrops, profiles, lines, titleArea, speakerIds, divider, pane);
    const unpairedAvatars = [...recovered, ...likelyAvatars].filter(box => !titleArea || overlap(box, titleArea) < .65);
    const media = mediaProfiles(pixels, tone, lines, cards.filter(box => !insideCard(box)), messageShapes, unpairedAvatars, profiles, pane);
    groupSpeakers(pixels, media, grouping);
    profiles.push(...media);
    if (media.length && !groupTitle && !titleCrop && profiles.length >= 2) {
      const mediaDivider = detectedPairs.length >= 2 ? divider : headerDivider(pixels, .16 * pixels.height, pane);
      ({ groupTitle, titleCrop } = chatHeader(lines, profiles, pixels, mediaDivider, pane));
    }

    const paired = new Set(media.map(({ avatar }) => avatar));
    const avatars = avatarSlots(profiles, recovered.filter(avatar => !paired.has(avatar)), pixels, speakerIds, pane);
    const mediaCards = new Set(media.map(({ bubble }) => bubble));
    const artwork = [...new Set([...shapes.filter(box => width(box) >= minimum && height(box) >= minimum &&
      box.x0 > pane.x0 && box.y0 > 0 && box.x1 < pane.x1 && box.y1 < pixels.height), ...mediaCards])];
    const graphics = artwork.filter(box => mediaCards.has(box) || box.fill >= .5);
    const { senders, quoteBodies } = quotes(pixels, tone, shapes, lines, profiles);
    matchQuoteSpeakers(profiles, senders, speakerIds);
    return {
      avatars,
      groupTitle,
      titleCrop,
      header: groupTitle || pane.x0 > 0 ? null : conversationHeader(pixels, tone, lines, profiles),
      associatedNames: [
        ...profiles.filter(({ name }) => name).map(({ name }) => name.box),
        ...senders.map(({ box }) => box),
      ],
      messages: pairs.map(({ bubble }) => bubble),
      quoteBodies,
      graphics,
      artwork,
      tone,
      bubbles,
      profiles,
      quoteSenders: senders,
      speakerIds,
    };
  }

  function desktopPanes(pixels) {
    const { width: w, height: h, data } = pixels;
    if (w < 640 || w < .95 * h) return [];
    const reach = Math.max(2, Math.round(w / 900));
    const seams = [];
    const brightness = i => data[i] + data[i + 1] + data[i + 2];
    for (let x = Math.ceil(.055 * w); x < .91 * w; x++) {
      let lighter = 0, darker = 0, rule = 0;
      for (let row = 0; row < 24; row++) {
        const y = (.19 + .68 * row / 23) * h;
        const left = pixelIndex(pixels, x - reach, y);
        const right = pixelIndex(pixels, x + reach, y);
        const middle = pixelIndex(pixels, x, y);
        const delta = brightness(left) - brightness(right);
        if (delta >= 18) lighter++;
        if (delta <= -18) darker++;
        if (Math.abs(delta) < 12 && Math.abs(brightness(middle) - brightness(left)) >= 15 &&
            Math.abs(brightness(middle) - brightness(right)) >= 15) rule++;
      }
      const strength = Math.max(lighter, darker, rule);
      if (strength < 18) continue;
      const previous = seams.at(-1);
      if (previous && x - previous.end <= reach) {
        previous.end = x;
        previous.strength = Math.max(previous.strength, strength);
      } else seams.push({ start: x, end: x, strength });
    }
    const edges = seams.filter(seam => seam.end - seam.start <= 4 * reach)
      .sort((a, b) => b.strength - a.strength).slice(0, 6)
      .map(seam => Math.round((seam.start + seam.end) / 2)).sort((a, b) => a - b);
    const breaks = [0, ...edges, w];
    return breaks.slice(1).map((x1, index) => ({ x0: breaks[index], x1 }))
      .filter(pane => width(pane) >= Math.max(155, Math.min(245, .18 * w)));
  }

  function desktopLabel(text) {
    const value = speakerKey(text);
    if (!value || value.length > 54 || !/[\p{L}\p{N}]/u.test(value) ||
        /^(?:https?:|www\.)/iu.test(value) || /[!?。！？；;]/u.test(value) ||
        /^\d{1,2}[:：]\d{2}(?:\s*[ap]m)?$/iu.test(value) || memberStatus(value) ||
        /^(?:chats?|all chats|messages?|inbox|profile|search|settings|contacts|more|online|active now|you|me|call|details|reply|like|follow|new message|comments?|no comments|聊天|会话|消息|私信|联系人|通讯录|搜索|设置|更多|在线|我|回复|点赞|关注|评论|全部评论)$/iu.test(value) ||
        /^(?:type|write|send|add)\s+(?:a\s+)?(?:message|comment)\b|^(?:输入|发送|写下|发布)(?:一条)?(?:消息|评论)/iu.test(value)) return false;
    return /\p{L}/u.test(value) || /^\+?[\d ()-]{7,}$/u.test(value);
  }

  function workspacePortraitBounds(pixels, avatar) {
    const size = Math.round(width(avatar));
    if (avatar.clipped || size < 12) return avatar;
    const x0 = Math.floor(avatar.x0), x1 = Math.ceil(avatar.x1);
    const rails = [];
    for (let dx = 3; dx <= Math.max(5, Math.round(.17 * size)); dx += 2) {
      if (x0 - dx >= 0) rails.push(x0 - dx);
      if (x1 + dx < pixels.width) rails.push(x1 + dx);
    }
    if (rails.length < 3) return avatar;
    const reach = Math.ceil(.27 * size);
    const top = Math.max(0, Math.floor(avatar.y0) - reach);
    const bottom = Math.min(pixels.height, Math.ceil(avatar.y1) + reach);
    const minimumInk = Math.max(2, Math.round(.055 * size));
    const maximumGap = Math.max(2, Math.round(.07 * size));
    const bands = [];
    const { data } = pixels;
    for (let y = top; y < bottom; y++) {
      // Sample this row's background so that a selected tile and the rest of the list can use different colors.
      const tone = [0, 1, 2].map(channel => {
        const values = rails.map(x => data[pixelIndex(pixels, x, y) + channel]).sort((a, b) => a - b);
        return values[Math.floor(values.length / 2)];
      });
      let ink = 0;
      for (let x = x0; x < x1; x++) ink += Number(distance(data, pixelIndex(pixels, x, y), tone) > 44);
      if (ink < minimumInk) continue;
      const previous = bands.at(-1);
      if (previous && y - previous.y1 <= maximumGap) previous.y1 = y + 1;
      else bands.push({ y0: y, y1: y + 1 });
    }
    const band = bands.find(({ y0, y1 }) => y0 <= centerY(avatar) && y1 >= centerY(avatar) &&
      Math.min(y1, avatar.y1) - Math.max(y0, avatar.y0) >= .6 * height(avatar));
    if (!band) return avatar;
    const y0 = Math.min(avatar.y0, band.y0), y1 = Math.max(avatar.y1, band.y1);
    // Bridge light gaps in a logo only while the result still fits its portrait slot.
    return y1 - y0 <= 1.18 * size ? { ...avatar, y0, y1 } : avatar;
  }

  function workspaceSelectedName(pixels, avatar, tile) {
    const size = length(avatar);
    const area = {
      x0: avatar.x1 + .08 * size, x1: tile.x1 - .38 * size,
      y0: Math.max(tile.y0 + .09 * height(tile), avatar.y0 - .13 * size),
      y1: Math.min(tile.y0 + .57 * height(tile), avatar.y0 + .64 * size),
    };
    const tone = dominantTone(pixels, tile);
    if (!tone) return null;
    for (const row of textRows(pixels, tone, area)) {
      if (height(row) < .10 * size || height(row) > .57 * size) continue;
      const box = toolbarText(pixels, tone, { ...area, ...row }, Math.max(4, .28 * size), .65 * size);
      if (box && width(box) >= .25 * size) return { box, label: "" };
    }
    return null;
  }

  function desktopConversationList(pixels, lines, pane, profiles, tabbed = false) {
    if (!pane) return { entries: [], bounds: null };
    const tone = dominantTone(pixels, pane);
    if (!tone) return { entries: [], bounds: null };
    const sizes = profiles.map(({ size }) => size).sort((a, b) => a - b);
    const typical = sizes[Math.floor(sizes.length / 2)] ?? .065 * Math.min(pixels.width, pixels.height);
    const minimum = Math.max(11, .47 * typical);
    const maximum = Math.max(minimum + 5, 1.8 * typical);
    const shapes = portraitShapes(pixels, tone, pane.y0 ?? 0, minimum, maximum, pane, false);
    const tiles = tabbed ? components(pixels, tone, 0, pixels.height, 31, 0, pane).filter(box =>
      height(box) >= typical && height(box) <= 2.5 * typical && box.fill > .65 &&
      (width(box) >= .55 * width(pane) || (box.y0 < .16 * pixels.height &&
        width(box) >= 1.25 * typical && width(box) <= 1.9 * typical))) : [];
    for (const tile of tiles) {
      const selectedTone = dominantTone(pixels, tile);
      if (!selectedTone) continue;
      for (const avatar of portraitShapes(pixels, selectedTone, tile.y0, minimum, maximum, tile, false)) {
        if (!shapes.some(box => overlap(box, avatar) >= .75)) shapes.push(avatar);
      }
    }
    const list = sidebarPortraits(pixels, lines, shapes, pane.x1, minimum, maximum, true, tabbed);
    if (tabbed) {
      for (const entry of list.entries) {
        const avatar = workspacePortraitBounds(pixels, entry.avatar);
        entry.avatar = avatar;
        if (entry.name || entry.shortcut) continue;
        const middle = (avatar.x0 + avatar.x1) / 2;
        const tile = tiles.find(box => width(box) >= .55 * width(pane) && inside(box, middle, centerY(avatar)));
        if (tile) entry.name = workspaceSelectedName(pixels, avatar, tile);
      }
    }
    return { ...list, pane };
  }

  function workspaceTabs(pixels, lines, pane) {
    const imageHeight = pixels.height;
    const tabs = [/消息|\bmessages?\b/iu, /文件|\bfiles\b/iu, /云文档|\b(?:cloud )?docs\b/iu, /群公告|\bannouncements?\b/iu];
    const labels = lines.filter(({ box }) => box.x0 >= pane.x0 && box.x1 <= pane.x1 &&
      box.y0 >= .035 * imageHeight && box.y1 <= .14 * imageHeight && height(box) <= .044 * imageHeight)
      .map(({ box, text }) => ({ box, text: speakerKey(text) })).filter(({ text }) => tabs.some(tab => tab.test(text)));
    for (const { box } of labels) {
      const row = labels.filter(label => Math.abs(centerY(label.box) - centerY(box)) <= .6 * height(box));
      if (Math.min(...row.map(label => label.box.x0)) > pane.x0 + .27 * width(pane)) continue;
      if (tabs.filter(tab => row.some(({ text }) => tab.test(text))).length >= 3) return bounds(row.map(label => label.box));
    }

    // Sparse OCR sometimes joins the avatar, tabs and controls into one tall line.
    const divider = headerDivider(pixels, .16 * imageHeight, pane);
    if (!divider || divider < .061 * imageHeight) return null;
    const tone = dominantTone(pixels, { ...pane, y1: divider });
    if (!tone) return null;
    const shapes = components(pixels, tone, 0, divider, 24, 0, pane);
    const portrait = avatarCandidates(shapes, .36 * divider, .78 * divider).find(box =>
      box.x0 <= pane.x0 + .066 * width(pane) && box.y0 <= .42 * divider && box.y1 >= .53 * divider);
    if (!portrait) return null;
    return shapes.find(box => {
      if (box.x0 < portrait.x1 - 2 || box.x0 - portrait.x1 > .55 * width(portrait) ||
          box.y0 < .48 * divider || box.y1 < .79 * divider || box.y1 >= divider ||
          width(box) < 1.53 * height(box) || width(box) > 3.7 * height(box) || box.fill < .76) return false;
      const { color, flatness } = surface(pixels, box, tone);
      if (flatness < .72 || color[2] - color[0] < 19 || color[2] - color[1] < 8) return false;
      const controls = shapes.filter(other => other.x0 >= box.x1 + .22 * height(box) &&
        other.x0 - box.x1 < 8 * width(box) && centerY(other) >= box.y0 && centerY(other) <= box.y1 &&
        height(other) >= .24 * height(box) && height(other) <= .75 * height(box));
      return controls.some(a => controls.some(b => b.x0 - a.x1 >= 1.5 * height(box)));
    }) || null;
  }

  function previewSender(line, area) {
    const parts = spanBoxes(line, area);
    if (!parts.length) return null;
    const start = parts[0].start;
    const text = line.text.slice(start, parts.at(-1).end);
    const sender = text.match(/^\s*([^:@＠：\[\]]{2,38}?)\s*[:：]\s*(?=\S)/u);
    if (!sender || !desktopLabel(sender[1])) return null;
    const offset = start + sender[0].indexOf(sender[1]);
    return boxForRange(line, offset, offset + sender[1].length);
  }

  function workspacePreviews(pixels, lines, { entries, bounds: sidebar }) {
    const names = [], crops = [], areas = [];
    if (!sidebar) return { names, crops, areas };
    for (const { avatar, name, shortcut } of entries) {
      if (shortcut) continue;
      const size = length(avatar);
      const area = { x0: avatar.x1 + .10 * size, x1: Math.min(sidebar.x1, avatar.x1 + 5.8 * size),
        y0: Math.max(avatar.y0 + .59 * size, (name?.box.y1 ?? avatar.y0) + .12 * size),
        y1: Math.min(pixels.height, avatar.y1 + .36 * size) };
      if (area.y0 >= area.y1) continue;
      areas.push(area);
      const expectedLeft = avatar.x1 + .86 * size;
      const sender = lines.filter(line => line.box.y1 > area.y0 && line.box.y0 < area.y1)
        .map(line => previewSender(line, area))
        .find(box => box && box.x0 <= expectedLeft && height(box) <= .51 * size);
      if (sender) names.push(sender);
      const tone = dominantTone(pixels, area);
      if (!tone) continue;
      const row = textRows(pixels, tone, area).find(box => height(box) >= .11 * size && height(box) <= .47 * size);
      if (!row) continue;
      const box = toolbarText(pixels, tone, { ...area, ...row }, Math.max(4, .38 * size), expectedLeft - area.x0);
      if (box && width(box) >= size && box.x0 <= expectedLeft) {
        // Reread when the first pass stopped at the sender or skipped visible text later in the preview.
        const complete = sender && lines.some(line => line.confidence >= 68 && centerY(line.box) >= box.y0 &&
          centerY(line.box) <= box.y1 && line.box.x0 <= box.x0 + .13 * size && line.box.x1 >= box.x1 - .10 * size &&
          line.box.x1 <= area.x1 + .2 * size);
        if (!complete) crops.push(box);
      }
    }
    return { names, crops, areas };
  }

  function workspaceNickname(pixels, tone, lines, { avatar, bubble, size, side, name }, pane) {
    if (side !== "left" || !tone || !bubble.hasText || bubble.y0 - avatar.y0 < .36 * size) return name;
    const area = { x0: Math.max(pane.x0, bubble.x0 - .10 * size), x1: Math.min(pane.x1, bubble.x0 + 5.7 * size),
      y0: Math.max(0, avatar.y0 - .04 * size), y1: Math.min(bubble.y0 - .06 * size, avatar.y0 + .73 * size) };
    if (!name) {
      for (const line of lines) {
        const parts = spanBoxes(line, area);
        if (!parts.length || (line.confidence ?? 70) < 43) continue;
        const start = parts[0].start, end = parts.at(-1).end;
        const label = line.text.slice(start, end).trim();
        const box = bounds(parts.map(part => part.box));
        if (desktopLabel(label) && box.x0 <= bubble.x0 + 1.8 * size && height(box) >= .15 * size &&
            height(box) <= .53 * size && box.y1 <= bubble.y0 - 1) {
          name = { box, label, line, start, end };
          break;
        }
      }
    }
    const columns = inkColumns(pixels, tone, area, 70);
    const first = columns.find(column => height(column) >= .13 * size);
    if (!first || first.x0 > bubble.x0 + 1.8 * size) return name;
    const ink = pixelNickname(pixels, tone, { ...area, x0: Math.max(area.x0, first.x0 - 2) },
      first.x0, "left", size, Math.max(4, .48 * size), 70);
    if (!ink || width(ink) < .32 * size) return name;
    if (!name) return { box: ink, label: "" };
    // Sparse OCR can keep the first word of a bilingual name and omit the rest of the row.
    if (overlap(ink, name.box) < .63 || width(ink) <= 1.15 * width(name.box)) return name;
    return { ...name, box: bounds([name.box, ink]) };
  }

  function composerTextArea(field) {
    const size = height(field);
    return { x0: field.x0 + .10 * size, x1: field.x0 + .55 * width(field),
      y0: field.y0 + .17 * size, y1: field.y1 - .17 * size };
  }

  function composerRecipient(line, field, pixels) {
    const area = { ...field, x1: field.x0 + .55 * width(field) };
    const parts = spanBoxes(line, area);
    if (!parts.length || parts[0].box.x0 > field.x0 + height(field)) return null;
    const start = parts[0].start, end = parts.at(-1).end;
    const value = line.text.slice(start, end);
    const prefix = value.match(/^\s*(?:发\s*送\s*给|send to|message to)\s*[:：]?\s*/iu);
    if (!prefix || !desktopLabel(value.slice(prefix[0].length))) return null;
    const target = boxForRange(line, start + prefix[0].length, end);
    if (!target || target.y0 < field.y0 || target.y1 > field.y1 || height(target) > .6 * height(field)) return null;
    const tone = dominantTone(pixels, composerTextArea(field));
    if (!tone) return target;
    const prefixBox = boxForRange(line, start, start + prefix[0].trimEnd().length);
    if (!prefixBox) return target;
    const size = Math.max(height(target), height(prefixBox));
    const columns = inkColumns(pixels, tone, {
      x0: Math.max(prefixBox.x0, target.x0 - size), x1: Math.min(target.x1, target.x0 + .5 * size),
      y0: Math.max(field.y0 + 1, Math.min(target.y0, prefixBox.y0) - 2),
      y1: Math.min(field.y1 - 1, Math.max(target.y1, prefixBox.y1) + 2),
    });
    // A thin initial glyph can extend left of its OCR box. Use the last visible gap after the prefix.
    let left = target.x0;
    for (let i = 1; i < columns.length; i++) {
      const x = columns[i].x0;
      if (x > target.x0 + .10 * size) break;
      if (x >= target.x0 - .60 * size && x - columns[i - 1].x1 >= Math.max(3, .17 * size)) left = Math.min(x, target.x0);
    }
    return left < target.x0 ? { ...target, x0: left } : target;
  }

  function workspaceInput(pixels, lines, pane) {
    const bottom = Math.floor(.77 * pixels.height);
    const tone = dominantTone(pixels, { ...pane, y0: bottom });
    if (!tone) return null;
    const field = components(pixels, tone, bottom, pixels.height, 30, 0, pane)
      .filter(box => width(box) >= .56 * width(pane) && height(box) >= .033 * pixels.height &&
        height(box) <= .14 * pixels.height && box.fill <= .36 && box.y1 >= .91 * pixels.height)
      .sort((a, b) => b.y1 - a.y1)[0];
    if (!field) return null;
    const target = lines.map(line => composerRecipient(line, field, pixels)).find(Boolean) || null;
    const size = height(field);
    const area = composerTextArea(field);
    const paper = dominantTone(pixels, area);
    if (!paper) return { field, target };
    const row = textRows(pixels, paper, area).find(box => height(box) >= .09 * size && height(box) <= .55 * size);
    const crop = row && toolbarText(pixels, paper, { ...area, ...row }, Math.max(4, .26 * size), .8 * size);
    const targetCrop = crop && width(crop) >= .55 * size && (!target || crop.x1 - target.x1 > .14 * size) ? crop : null;
    return { field, target, targetCrop };
  }

  function workspaceAvatars(pixels, pane, header, sidebar) {
    const avatars = [];
    const { tabs, bodyTop } = header;
    const widthOfRail = sidebar.pane?.x0 ?? 0;
    if (sidebar.bounds && widthOfRail >= 32 && widthOfRail <= .15 * pixels.width) {
      const rail = { x0: 0, x1: widthOfRail, y0: Math.min(.048 * pixels.height, .61 * widthOfRail),
        y1: Math.min(.17 * pixels.height, 1.45 * widthOfRail) };
      const tone = dominantTone(pixels, rail);
      if (tone) {
        const account = portraitShapes(pixels, tone, rail.y0, .30 * widthOfRail, .74 * widthOfRail, rail)
          .filter(box => box.y0 > rail.y0 + 2 && box.y1 < rail.y1 && Math.abs((box.x0 + box.x1 - widthOfRail) / 2) < .19 * widthOfRail)
          .sort((a, b) => a.y0 - b.y0)[0];
        if (account) avatars.push(account);
      }
    }
    const tools = { x0: Math.floor(pane.x0 + .64 * width(pane)), x1: pane.x1, y1: tabs.y0 };
    const tone = dominantTone(pixels, tools);
    if (tone) {
      const size = header.portrait ? length(header.portrait) : .54 * bodyTop;
      avatars.push(...portraitShapes(pixels, tone, 0, .34 * size, .64 * size, tools)
        .filter(box => box.y0 > .10 * tabs.y0 && box.y1 <= tabs.y0 && colorShare(pixels, box) >= .34));
    }
    return avatars;
  }

  function desktopTitle(pixels, lines, pane, firstMessage, tabs = null) {
    const before = Math.min(Math.max(firstMessage, tabs ? tabs.y1 + .02 * pixels.height : 0), .36 * pixels.height);
    const divider = headerDivider(pixels, before, pane, true);
    const bottom = divider ?? (tabs ? tabs.y1 + .3 * height(tabs) : before);
    const titleBottom = tabs?.y0 ?? bottom;
    const top = Math.max(0, bottom - Math.min(.17 * pixels.height, .24 * width(pane)));
    const middle = (pane.x0 + pane.x1) / 2;
    const tone = dominantTone(pixels, { ...pane, y0: top, y1: Math.max(top, bottom - 2) });
    const shapes = tone ? components(pixels, tone, Math.floor(top), Math.ceil(bottom), 32, 0, pane) : [];
    const titles = [];
    for (const line of lines) {
      const { box, text, confidence } = line;
      if (box.y0 < top || box.y1 >= titleBottom || box.x0 < pane.x0 + 4 || box.x1 > pane.x1 - 4 ||
          (tabs && box.x0 > pane.x0 + .36 * width(pane)) ||
          height(box) < 8 || (confidence ?? 70) < 31 || width(box) > .66 * width(pane)) continue;
      const center = (box.x0 + box.x1) / 2;
      const centered = Math.abs(center - middle) <= .20 * width(pane);
      const portraitTitle = [];
      for (const photo of shapes) {
        const size = width(photo);
        if (photo.y0 < top || photo.y1 > bottom || size < 12 || size > .09 * pixels.height ||
            Math.abs(size - height(photo)) > .25 * size || photo.fill < .52 || size < .76 * height(box) ||
            photo.x0 > pane.x0 + .38 * width(pane) ||
            Math.abs(centerY(photo) - centerY(box)) > .64 * size) continue;
        const parts = line.spans.filter(({ box }) => box && box.x0 >= photo.x1 - 1);
        if (!parts.length) continue;
        const title = bounds(parts.map(({ box }) => box));
        if (title.x0 - photo.x1 > .69 * size || title.x1 - title.x0 < .48 * size ||
            !desktopLabel(text.slice(parts[0].start, parts.at(-1).end))) continue;
        portraitTitle.push({ title, portrait: photo, priority: 6, confirmed: (confidence ?? 70) >= 48 });
      }
      if (portraitTitle.length) {
        titles.push(...portraitTitle);
        continue;
      }
      const prefix = text.match(/^\s*(?:To|收\s*件\s*人)\s*[:：]\s*/iu)?.[0].length || 0;
      if ((confidence ?? 70) < 48 || !desktopLabel(text.slice(prefix)) ||
          (!prefix && !centered && box.x0 > pane.x0 + .31 * width(pane))) continue;
      const portrait = centered && shapes.find(photo => {
        const size = width(photo);
        return size >= 12 && size <= .09 * pixels.height && photo.fill >= .52 &&
          Math.abs(size - height(photo)) <= .25 * size && photo.y1 <= box.y0 &&
          box.y0 - photo.y1 < .9 * height(box) && Math.abs((photo.x0 + photo.x1) / 2 - center) <= .55 * size;
      });
      if (!divider && !portrait && !prefix) continue;
      const title = prefix ? boxForRange(line, prefix, text.length) : box;
      if (title) titles.push({ title, portrait: portrait || undefined, confirmed: true,
        priority: 5 * Number(!!portrait) + 4 * Number(!!prefix) + Number(centered) });
    }
    const selected = titles.sort((a, b) => b.priority - a.priority || a.title.y0 - b.title.y0)[0];
    if (!selected && !tabs) return null;
    const portrait = selected?.portrait || (tabs && avatarCandidates(shapes, .34 * bottom, .78 * bottom)
      .find(box => box.x0 <= pane.x0 + .055 * width(pane) && box.y0 < .60 * titleBottom));
    let title = selected?.title;
    if (!title && tabs && portrait && tone) {
      const size = length(portrait);
      const ink = toolbarText(pixels, tone, { x0: portrait.x1 + .08 * size,
        x1: Math.min(pane.x1, portrait.x1 + 6.3 * size), y0: top, y1: tabs.y0 - .09 * size },
      Math.max(5, .34 * size), .72 * size);
      if (ink && height(ink) >= .13 * size && height(ink) <= .69 * size && width(ink) > .36 * size) title = ink;
    }
    return { kind: "desktop", title, portrait: portrait || undefined, pane, tabs,
      bodyTop: divider !== null ? divider + 1 : tabs ? bottom : title.y1, confirmed: !!selected?.confirmed };
  }

  function textBubble(pixels, line, pane) {
    const { box } = line;
    const size = height(box);
    const y = Math.floor(box.y0 - .30 * size);
    if (y < 0) return null;
    const middle = Math.floor((box.x0 + box.x1) / 2);
    const color = pixels.data.subarray(pixelIndex(pixels, middle, y), pixelIndex(pixels, middle, y) + 3);
    const matches = (x, row) => distance(pixels.data, pixelIndex(pixels, x, row), color) <= 18;
    for (const fraction of [.1, .3, .6, .85]) {
      if (!matches(box.x0 + fraction * width(box), y)) return null;
    }
    let x0 = Math.floor(box.x0), x1 = Math.ceil(box.x1);
    const minX = Math.max(pane.x0, x0 - Math.ceil(10 * size));
    const maxX = Math.min(pane.x1 - 1, x1 + Math.ceil(10 * size));
    while (x0 > minX && matches(x0 - 1, y)) x0--;
    while (x1 < maxX && matches(x1, y)) x1++;
    if (x0 === minX || x1 === maxX || box.x0 - x0 < .14 * size || x1 - box.x1 < .14 * size ||
        x1 - x0 >= .69 * width(pane)) return null;
    const side = Math.floor((x0 + box.x0) / 2);
    let y0 = y, y1 = Math.ceil(box.y1);
    const minY = Math.max(0, y - Math.ceil(size * 4));
    const maxY = Math.min(pixels.height - 1, y1 + Math.ceil(size * 5));
    while (y0 > minY && matches(side, y0 - 1)) y0--;
    while (y1 < maxY && matches(side, y1)) y1++;
    if (y0 === minY || y1 === maxY || y1 - y0 < 1.28 * size ||
        !matches(side, box.y0) || !matches(side, box.y1)) return null;
    // Check the opposite padding as well, so a line on a flat background does not become a bubble.
    const far = Math.floor((box.x1 + x1) / 2);
    if (!matches(far, box.y0) || !matches(far, box.y1)) return null;
    return { x0, x1, y0, y1, color, hasText: true, flatness: 1 };
  }

  function visibleBubbleText(pixels, bubble) {
    if (!bubble.color || bubble.flatness < .71) return false;
    const area = { x0: bubble.x0 + .06 * width(bubble), x1: bubble.x1 - .06 * width(bubble),
      y0: bubble.y0 + .10 * height(bubble), y1: bubble.y1 - .10 * height(bubble) };
    return textRows(pixels, bubble.color, area).some(row => {
      if (height(row) < .15 * height(bubble) || height(row) > .64 * height(bubble)) return false;
      const columns = inkColumns(pixels, bubble.color, { ...area, ...row });
      return columns.length >= 3 && columns.at(-1).x1 - columns[0].x0 >= .22 * width(bubble);
    });
  }

  function desktopBubbles(pixels, lines, pane, chat, allowShort) {
    const paneWidth = width(pane);
    const lineInPane = ({ box, text }) => box.x0 > pane.x0 && box.x1 < pane.x1 &&
      box.y0 >= .075 * pixels.height && box.y1 < .94 * pixels.height && height(box) >= 8 && /\p{L}/u.test(text);
    const eligible = lines.filter(lineInPane).slice(0, 140);
    const raw = (chat.bubbles || []).filter(box => box.flatness >= .68);
    const list = [];
    const candidates = [...raw, ...eligible.filter(({ box }) => !raw.some(bubble => overlap(bubble, box) > .84))
      .map(line => textBubble(pixels, line, pane)).filter(Boolean)];
    for (const box of candidates.sort((a, b) => width(b) * height(b) - width(a) * height(a))) {
      if (box.y0 < .075 * pixels.height || box.y1 >= .94 * pixels.height || width(box) >= .68 * paneWidth ||
          height(box) > .22 * pixels.height || width(box) < .8 * height(box) ||
          list.some(other => overlap(box, other) > .64) ||
          chat.avatars.some(avatar => overlap(box, avatar) > .55)) continue;
      const hasOCR = eligible.some(({ box: text }) =>
        text.x0 >= box.x0 && text.x1 <= box.x1 && text.y0 >= box.y0 && text.y1 <= box.y1);
      if (!hasOCR && !visibleBubbleText(pixels, box)) continue;
      const left = box.x0 - pane.x0, right = pane.x1 - box.x1;
      if (Math.min(left, right) > .20 * paneWidth) continue;
      list.push({ ...box, hasText: hasOCR, side: left <= right ? "left" : "right" });
    }
    if (allowShort && list.length === 2) {
      const [first, second] = list.sort((a, b) => a.y0 - b.y0);
      if (first.side !== second.side && first.y1 <= second.y0 && (first.hasText || second.hasText)) return list;
    }
    const lanes = list.filter(box => list.some(other => other !== box && other.side === box.side &&
      Math.abs((box.side === "left" ? box.x0 - other.x0 : box.x1 - other.x1)) <= Math.max(6, .026 * paneWidth)));
    const sides = new Set(lanes.map(({ side }) => side));
    const flowing = list.filter(box => lanes.includes(box) ||
      (lanes.length >= 2 && !sides.has(box.side) && lanes.every(other => box.y1 <= other.y0 || box.y0 >= other.y1)));
    return flowing.some(({ hasText }) => hasText) ? flowing.sort((a, b) => a.y0 - b.y0) : [];
  }

  function desktopChat(pixels, lines, pane, scan, sidebar, tabs = null) {
    const composer = lines.some(({ box, text }) => box.x0 >= pane.x0 && box.x1 <= pane.x1 &&
      box.y0 >= .74 * pixels.height &&
      /^(?:imessage|message|(?:type|write|send) (?:a |your )?message|(?:输入|发送|写)消息|说点什么|输入内容)[\s.…]*$/iu.test(speakerKey(text)));
    const hasSidebar = sidebar.entries.length >= 2;
    const allowShort = hasSidebar && composer;
    const bubbles = desktopBubbles(pixels, lines, pane, scan, allowShort);
    // The window title and its portrait can resemble a paired row near the top of the pane.
    const first = bubbles[0]?.y0 ?? Math.min(...scan.profiles.map(({ bubble }) => bubble.y0));
    const header = Number.isFinite(first) ? desktopTitle(pixels, lines, pane, first, tabs) : null;
    const bodyTop = header?.bodyTop ?? 0;
    const pairs = scan.profiles.filter(({ bubble }) => centerY(bubble) >= bodyTop);
    const hasAvatarLane = pairs.some(({ avatar, side }) => {
      const margin = side === "left" ? avatar.x0 - pane.x0 : pane.x1 - avatar.x1;
      return margin <= Math.min(.18 * width(pane), 2.2 * length(avatar));
    });
    const paired = pairs.length >= 2 && hasAvatarLane;
    const lanes = new Set(bubbles.map(({ side }) => side));
    const hasBubbleFlow = bubbles.length >= 3 && (lanes.size === 2 || bubbles.length >= 4);
    const shortConversation = allowShort && header?.confirmed && bubbles.length === 2 && lanes.size === 2;
    const supportedFlow = hasBubbleFlow && (hasSidebar || composer || (header?.portrait && lanes.size === 2));
    const titled = scan.groupTitle || scan.titleCrop || header;
    if (!(paired && titled) && !(header && (shortConversation || supportedFlow))) return null;
    const conversation = {
      ...scan, profiles: pairs, desktopPane: pane, sidebar: sidebar.bounds,
      sidebarAvatars: sidebar.entries.map(({ avatar }) => avatar),
      sidebarNames: sidebar.entries.flatMap(({ name }) => name ? [name.box] : []),
    };
    if (tabs) {
      conversation.header = header;
      conversation.groupTitle = header.confirmed ? header.title : null;
      conversation.titleCrop = null;
    } else if (header?.portrait || (header && !scan.groupTitle)) {
      const title = scan.groupTitle || header.title;
      const { portrait } = header;
      // A dense title glyph can also match the shape of a small portrait.
      const insideTitle = portrait && portrait.x0 >= title.x0 && portrait.x1 <= title.x1 &&
        portrait.y0 >= title.y0 && portrait.y1 <= title.y1;
      conversation.header = { ...header, title, portrait: insideTitle ? undefined : portrait };
      if (header.confirmed || scan.groupTitle) conversation.groupTitle = conversation.header.title;
    }
    conversation.messages = scan.messages.filter(box => centerY(box) >= bodyTop);
    for (const bubble of bubbles) {
      if (!conversation.messages.some(box => overlap(box, bubble) > .65)) conversation.messages.push(bubble);
    }
    if (tabs) {
      conversation.workspaceTabs = tabs;
      if (header.portrait) header.portrait = workspacePortraitBounds(pixels, header.portrait);
      const input = workspaceInput(pixels, lines, pane);
      conversation.workspaceComposer = input?.field;
      conversation.composerTarget = input?.target;
      conversation.composerTargetCrop = input?.targetCrop;
      const previews = workspacePreviews(pixels, lines, sidebar);
      conversation.sidebarNames.push(...previews.names);
      conversation.sidebarPreviewCrops = previews.crops;
      conversation.sidebarPreviewAreas = previews.areas;
      conversation.chromeAvatars = workspaceAvatars(pixels, pane, header, sidebar);
      const boxes = [...conversation.associatedNames];
      let changedNames = false;
      for (const profile of pairs) {
        const previous = profile.name;
        const name = workspaceNickname(pixels, scan.tone, lines, profile, pane);
        if (!name || name === previous) continue;
        profile.name = name;
        const index = previous ? boxes.indexOf(previous.box) : -1;
        if (index >= 0) boxes[index] = name.box;
        else boxes.push(name.box);
        changedNames = true;
      }
      if (changedNames) {
        conversation.associatedNames = boxes;
        regroupDesktopSpeakers(pixels, conversation);
      }
    }
    return conversation;
  }

  function commentMarker(text) {
    return /^(?:(?:all\s+)?comments?(?:\s*[(（]?\d[\d,.]*[)）]?)?|\d[\d,.]*\s+comments?|(?:view(?: all)?\s+)?(?:all\s+)?\d[\d,.]*\s+(?:more\s+)?comments?|(?:全部|查看全部|共)?\s*\d*[\d,.]*\s*(?:条|个)?\s*评论(?:\s*[(（]?\d+[\d,.]*[)）]?)?)$/iu
      .test(speakerKey(text));
  }

  function commentAction(text) {
    const label = speakerKey(text);
    if (/^\s*(?:回\s*复\s*|reply to\s+)[^:：\n]{1,35}[:：]/iu.test(label)) return false;
    return /\b(?:reply|replies|likes?)\b|回复|点赞|展开.*评论/iu.test(label) &&
      /^(?:\d|reply|replies|like|view|show|hide|see|edited|回复|点赞|查看|展开|收起)|(?:前|ago|昨天|today)\s+(?:reply|回复)/iu.test(label);
  }

  function commentComposer(text) {
    return /^(?:add (?:a |your )?comment|write (?:a |your )?comment|leave a comment|发表评论|写下(?:你的)?评论|添加评论|说点什么)[\s.…]*$/iu.test(speakerKey(text));
  }

  function commentRow(pixels, tone, lines, avatar, pane, bottom) {
    const size = length(avatar);
    const textLeft = avatar.x1 + .04 * size;
    const textRight = Math.min(pane.x1, avatar.x1 + 1.13 * size);
    const area = { x0: textLeft, x1: pane.x1, y0: avatar.y0 - .17 * size,
      y1: Math.min(bottom, avatar.y0 + .87 * size) };
    const labels = [];
    for (const line of lines) {
      if (centerY(line.box) < area.y0 || centerY(line.box) > area.y1 || height(line.box) < .15 * size ||
          height(line.box) > 1.12 * size || (line.confidence ?? 70) < 40) continue;
      const parts = spanBoxes(line, { ...area, y0: line.box.y0, y1: line.box.y1 + 1 });
      if (!parts.length) continue;
      const start = parts[0].start, end = parts.at(-1).end;
      const box = bounds(parts.map(({ box }) => box));
      const text = line.text.slice(start, end);
      if (box.x0 <= textRight && !commentMarker(text) && !commentAction(text) && !commentComposer(text)) {
        labels.push({ line, box, text, start, end });
      }
    }
    const first = labels.sort((a, b) => centerY(a.box) - centerY(b.box) || a.box.x0 - b.box.x0)[0];
    const knownLabel = first && desktopLabel(first.text);
    const left = first?.box.x0 ?? textLeft;
    const bodyTop = first ? centerY(first.box) + .42 * Math.min(size, height(first.box)) : avatar.y0 + .66 * size;
    const nearby = lines.filter(({ box, text }) => box.x0 >= left - .26 * size && box.x0 <= textRight + .2 * size &&
      box.x1 <= pane.x1 && centerY(box) > bodyTop && box.y0 < Math.min(bottom, avatar.y0 + 3.55 * size) &&
      box !== first?.line.box && !commentMarker(text)).sort((a, b) => centerY(a.box) - centerY(b.box));
    const action = nearby.find(({ text }) => commentAction(text));
    const body = nearby.find(({ box, text }) => (!action || centerY(box) < centerY(action.box)) &&
      box.y0 <= avatar.y0 + 1.32 * size && /\p{L}/u.test(text) && !commentComposer(text));
    const authorAbove = messageTop => {
      const box = toolbarText(pixels, tone, {
        x0: textLeft, x1: Math.min(pane.x1, textLeft + 5.8 * size), y0: Math.max(0, area.y0),
        y1: Math.min(messageTop - 1, avatar.y0 + .79 * size),
      }, Math.max(4, .35 * size), .82 * size);
      return box && height(box) >= .15 * size && width(box) >= .21 * size ? { box, label: "" } : null;
    };
    // Sparse OCR can skip the author and start on the first line of a wrapped comment.
    if ((body || action) && first && /\p{L}/u.test(first.text)) {
      const name = authorAbove(first.box.y0);
      if (name && first.box.y0 - name.box.y1 >= Math.max(2, .04 * size)) {
        return { avatar, size, side: "left", name, bubble: first.box, body: first.line, bodyStart: first.start, action: !!action };
      }
    }
    if (body && knownLabel && width(first.box) <= Math.min(6.5 * size, .52 * width(pane))) {
      const box = first.box.y1 > body.box.y0
        ? { ...first.box, y1: Math.max(first.box.y0 + 1, body.box.y0) } : first.box;
      return { avatar, size, side: "left", name: { ...first, box, label: first.text.trim().replace(/^[@＠]/u, "") },
        bubble: body.box, body, action: !!action };
    }
    // Scan above the body when OCR could not read the author separately from the portrait.
    if (body && action) {
      const name = authorAbove(body.box.y0);
      if (name) return { avatar, size, side: "left", name, bubble: body.box, body, action: true };
    }

    const sameRow = knownLabel && action && lines.find(({ box, text }) =>
      box.x0 >= first.box.x1 && box.x0 - first.box.x1 <= .71 * size && box.x1 <= pane.x1 &&
      Math.abs(centerY(box) - centerY(first.box)) <= .36 * height(first.box) &&
      /\p{L}/u.test(text) && !commentAction(text));
    if (sameRow) {
      return { avatar, size, side: "left", name: { ...first, label: first.text.trim().replace(/^[@＠]/u, "") },
        bubble: sameRow.box, body: sameRow, action: true };
    }

    // On an inline comment, an account handle occupies the first token on the author's row.
    const handle = first?.text.match(/^\s*(@?[a-z0-9_.]{2,30})(?=\s+\S)/iu);
    if (!handle || !action) return null;
    const start = first.start + handle[0].indexOf(handle[1]);
    const end = start + handle[1].length;
    const name = boxForRange(first.line, start, end);
    const inlineBody = boxForRange(first.line, end, first.end);
    if (!name || !inlineBody || inlineBody.x1 <= name.x1 || inlineBody.x0 < name.x1 - 1) return null;
    return { avatar, size, side: "left", name: { box: name, label: handle[1].replace(/^@/u, ""),
      line: first.line, start, end }, bubble: inlineBody, body: first.line, bodyStart: end, action: true };
  }

  function desktopComments(pixels, lines, pane, cropped = false) {
    const inPane = ({ box }) => box.x0 >= pane.x0 + 2 && box.x1 <= pane.x1 && box.y1 < pixels.height;
    const text = lines.filter(inPane);
    const heading = text.filter(({ text, box }) => commentMarker(text) && box.y0 <= .46 * pixels.height)
      .sort((a, b) => a.box.y0 - b.box.y0)[0];
    const composer = text.find(({ text, box }) => commentComposer(text) && box.y0 >= .48 * pixels.height);
    const requireActions = cropped || !heading;
    if ((!heading && !composer) || (requireActions && text.filter(({ text }) => commentAction(text)).length < 2)) return null;
    const tone = dominantTone(pixels, pane);
    if (!tone) return null;
    const shortest = Math.min(width(pane), pixels.height);
    const top = Math.max(0, Math.floor(heading?.box.y1 ?? .06 * pixels.height));
    const bottom = composer?.box.y0 ?? pixels.height;
    const avatars = portraitShapes(pixels, tone, top, Math.max(10, shortest * .025), shortest * .23, pane, false);
    const comments = avatars.filter(box => box.x0 < pane.x0 + .43 * width(pane) && box.y1 <= bottom)
      .map(avatar => commentRow(pixels, tone, text, avatar, pane, bottom)).filter(Boolean);
    const lanes = comments.map(row => comments.filter(other => other === row || closeLane(row.avatar, other.avatar)));
    const primary = lanes.sort((a, b) => b.length - a.length)[0] || [];
    if (primary.length < 2 || (requireActions && primary.filter(row => row.action).length < 2)) return null;
    const profiles = comments.filter(row => primary.includes(row) || primary.some(parent => {
      const indentation = row.avatar.x0 - parent.avatar.x0;
      return indentation >= .58 * parent.size && indentation <= 2.5 * parent.size &&
        row.size >= .52 * parent.size && row.size <= 1.2 * parent.size &&
        row.avatar.y0 > parent.avatar.y0 && row.avatar.y0 - parent.avatar.y0 <= 5.7 * parent.size;
    }));
    const speakerIds = new Map();
    groupSpeakers(pixels, profiles, { groups: [], ids: speakerIds });
    const quoteSenders = [];
    const quoteBodies = [];
    for (const { body, bodyStart = 0 } of profiles) {
      const target = body.text.slice(bodyStart).match(/^\s*(?:回\s*复\s*|reply to\s+)([@＠]?[^:：!?。！？，,\n]{1,29})\s*[:：]/iu);
      if (!target) continue;
      const label = target[1].trim();
      const start = bodyStart + target[0].indexOf(target[1]);
      const end = start + label.length;
      const box = quoteNameBounds(pixels, tone, body, start, end, bodyStart + target[0].length - 1);
      if (!box || !desktopLabel(label)) continue;
      quoteSenders.push({ box, label: label.replace(/^[@＠]/u, "") });
      quoteBodies.push({ line: body, start: bodyStart + target[0].length });
    }
    matchQuoteSpeakers(profiles, quoteSenders, speakerIds);
    return {
      desktopPane: pane, commentPane: pane, avatars: profiles.map(({ avatar }) => avatar), messages: profiles.map(({ bubble }) => bubble),
      associatedNames: [...profiles.map(({ name }) => name.box), ...quoteSenders.map(({ box }) => box)],
      profiles, quoteSenders, quoteBodies, speakerIds, graphics: [], tone,
    };
  }

  function coloredInk(pixels, box, background) {
    let accent = 0, ink = 0;
    for (let y = Math.ceil(box.y0); y < box.y1; y += 2) {
      for (let x = Math.ceil(box.x0); x < box.x1; x += 2) {
        const i = pixelIndex(pixels, x, y);
        if (distance(pixels.data, i, background) <= 72) continue;
        ink++;
        const rgb = pixels.data.subarray(i, i + 3);
        if (Math.max(...rgb) - Math.min(...rgb) >= 41) accent++;
      }
    }
    return ink > 5 ? accent / ink : 0;
  }

  function regroupDesktopSpeakers(pixels, chat) {
    const { speakerIds: previous, profiles, avatars } = chat;
    const ids = new Map();
    groupSpeakers(pixels, profiles, { groups: [], ids });
    const previousGroups = new Map();
    for (const { avatar } of profiles) {
      const speaker = previous.get(avatar);
      if (!previousGroups.has(speaker)) previousGroups.set(speaker, []);
      previousGroups.get(speaker).push(avatar);
    }
    for (const box of avatars) {
      const sources = previousGroups.get(previous.get(box));
      if (!sources) continue;
      const source = sources.find(avatar => overlap(avatar, box) > .9);
      if (source) {
        ids.set(box, ids.get(source));
        continue;
      }
      // Recovered portraits inherit an identity only when the original group still agrees.
      const speaker = ids.get(sources[0]);
      if (sources.every(avatar => ids.get(avatar) === speaker)) ids.set(box, speaker);
    }
    chat.speakerIds = ids;
  }

  function inlineDesktopSenders(pixels, lines, chat) {
    let namedProfiles = false;
    const quoteStarts = new Set(chat.quoteBodies.map(({ line }) => line));
    for (const bubble of chat.messages) {
      if (!bubble.color) continue;
      const inside = lines.filter(({ box }) => box.x0 >= bubble.x0 && box.x1 <= bubble.x1 &&
        box.y0 >= bubble.y0 && box.y1 <= bubble.y1).sort((a, b) => a.box.y0 - b.box.y0);
      const [first, next] = inside;
      if (!next || quoteStarts.has(first) || !desktopLabel(first.text) || (first.confidence ?? 70) < 53 ||
          first.box.y0 - bubble.y0 > .94 * height(first.box) || next.box.y0 <= first.box.y1 ||
          first.box.x0 - bubble.x0 > 1.58 * height(first.box) ||
          coloredInk(pixels, first.box, bubble.color) < .61 || coloredInk(pixels, next.box, bubble.color) > .40 ||
          chat.associatedNames.some(box => overlap(box, first.box) > .55)) continue;
      const profile = chat.profiles.find(profile => overlap(profile.bubble, bubble) >= .8);
      if (profile && !profile.name) {
        profile.name = { box: first.box, label: first.text, line: first, start: 0, end: first.text.length };
        namedProfiles = true;
      }
      chat.associatedNames.push(first.box);
    }
    if (namedProfiles) regroupDesktopSpeakers(pixels, chat);
  }

  function embeddedDesktopQuotes(pixels, lines, chat) {
    const quoted = new Map(chat.quoteBodies.map(({ line, start }) => [line, start]));
    for (const bubble of chat.messages) {
      if (!bubble.color || height(bubble) < 29 || width(bubble) < 42) continue;
      const scope = { x0: Math.ceil(bubble.x0) + 2, x1: Math.floor(bubble.x0 + .27 * width(bubble)) };
      const top = Math.ceil(bubble.y0) + 2;
      const bottom = Math.floor(bubble.y0 + .90 * height(bubble));
      if (scope.x1 <= scope.x0 || bottom <= top) continue;
      const rails = components(pixels, bubble.color, top, bottom, 45, 0, scope)
        .filter(box => width(box) <= .18 * height(box) && height(box) >= 15 && box.fill >= .72 && box.y1 < bottom);
      for (const rail of rails) {
        const inside = lines.filter(({ box }) => centerY(box) >= rail.y0 && centerY(box) <= rail.y1 &&
          box.x0 >= rail.x1 && box.x0 - rail.x1 < Math.max(22, 1.18 * height(box)) && box.x1 <= bubble.x1)
          .sort((a, b) => a.box.y0 - b.box.y0);
        const first = inside[0];
        if (!first || quoted.has(first) || inside.length < 2 ||
            !lines.some(({ box }) => box.y0 >= rail.y1 && box.y1 <= bubble.y1 &&
              box.x0 >= bubble.x0 && box.x1 <= bubble.x1)) continue;
        const short = first.text.match(/^\s*([^:：]{1,31}?)\s*[:：]/u);
        const raw = short ? short[1] : first.text;
        const label = raw.trim();
        if (!desktopLabel(label) || (first.confidence ?? 70) < 48 || label.length > 36) continue;
        const start = short ? short[0].indexOf(raw) : 0;
        const box = short ? quoteNameBounds(pixels, bubble.color, first, start, start + raw.length, short[0].length - 1) : first.box;
        if (!box) continue;
        chat.quoteSenders.push({ box, label });
        chat.associatedNames.push(box);
        quoted.set(first, short ? short[0].length : first.text.length);
        for (const line of inside.slice(1)) if (!quoted.has(line)) quoted.set(line, 0);
      }
    }
    chat.quoteBodies = [...quoted].map(([line, start]) => ({ line, start }));
  }

  function findRegions(pixels, lines, model, colorCrops = []) {
    const whole = { x0: 0, x1: pixels.width };
    const panes = desktopPanes(pixels);
    let base;
    let best = null;
    let comments = null;
    let bestEvidence = 0;
    for (const [index, pane] of panes.entries()) {
      const foundComments = desktopComments(pixels, lines, pane);
      if (foundComments) {
        if (!comments || foundComments.profiles.length > comments.profiles.length) comments = foundComments;
        continue;
      }
      const crops = colorCrops.filter(box => box.x0 >= pane.x0 && box.x1 <= pane.x1);
      const scan = regionsInPane(pixels, lines, model, crops, pane);
      if (pane.x0 === 0 && pane.x1 === whole.x1) base = scan;
      const previous = panes[index - 1];
      const beside = previous && pane.x0 - previous.x1 <= Math.max(5, .012 * pixels.width);
      const tabs = workspaceTabs(pixels, lines, pane);
      const sidebar = desktopConversationList(pixels, lines, beside ? previous : null, scan.profiles, !!tabs);
      const found = desktopChat(pixels, lines, pane, scan, sidebar, tabs);
      if (!found) continue;
      const drawer = panes[index + 1];
      if (drawer?.x0 === pane.x1) {
        const members = lines.find(({ box, text }) => box.x0 >= drawer.x0 && box.x1 <= drawer.x1 &&
          box.y0 < .33 * pixels.height &&
          /^(?:(?:(?:group|channel) )?(?:members|participants)|群成员(?:列表)?|成员列表)(?:[\s(（]*\d+[)）]?)?$/iu.test(speakerKey(text)));
        if (members) {
          const list = desktopConversationList(pixels, lines, { ...drawer, y0: members.box.y1 }, found.profiles);
          found.sidebarAvatars.push(...list.entries.map(({ avatar }) => avatar));
          found.sidebarNames.push(...list.entries.flatMap(({ name }) => name ? [name.box] : []));
        }
      }
      const evidence = Math.min(6, found.messages.length) + Math.min(6, 2 * found.profiles.length) +
        (found.sidebar ? 5 : 0) + (found.header?.portrait ? 2 : 0);
      if (evidence > bestEvidence) {
        best = found;
        bestEvidence = evidence;
      }
    }
    if (best) {
      embeddedDesktopQuotes(pixels, lines, best);
      inlineDesktopSenders(pixels, lines, best);
      matchQuoteSpeakers(best.profiles, best.quoteSenders, best.speakerIds);
      return best;
    }
    if (!panes.length) comments = desktopComments(pixels, lines, whole, true);
    return comments || base || regionsInPane(pixels, lines, model, colorCrops, whole);
  }

  const chat = { findRegions, pairInputs, matchQuoteSpeakers, titleBounds, additionalPortraits, desktopLabel, memberStatus, messageSenderLayout,
    messageCaptionCrops, captionNames, stickerRegions, videoRegions, previewSender, composerRecipient };
  if (typeof module !== "undefined") module.exports = chat;
  else window.ChatLayout = chat;
})();
