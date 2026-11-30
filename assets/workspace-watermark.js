(() => {
  const mod = (value, size) => ((value % size) + size) % size;
  const circularDistance = (a, b, size) => mod(a - b + Math.floor(size / 2), size) - Math.floor(size / 2);
  const directions = [[1, 0], [0, 1], [1, 1], [1, -1]];

  function faintInk({ width, height, data }) {
    const light = new Uint8Array(width * height);
    for (let i = 0; i < light.length; i++) {
      const at = i * 4;
      const r = data[at], g = data[at + 1], b = data[at + 2];
      if (Math.max(r, g, b) - Math.min(r, g, b) <= 13) light[i] = (r + 2 * g + b) >> 2;
    }
    const radius = Math.max(3, Math.round(.0055 * Math.min(width, height)));
    const diagonal = Math.max(2, Math.round(.72 * radius));
    const offsets = [-radius, radius, -radius * width, radius * width,
      -diagonal * width - diagonal, -diagonal * width + diagonal,
      diagonal * width - diagonal, diagonal * width + diagonal];
    const ink = new Uint8Array(light.length);
    for (let y = radius; y < height - radius; y++) {
      for (let x = radius; x < width - radius; x++) {
        const at = y * width + x;
        if (light[at] < 222 || light[at] > 249) continue;
        let low = 255, high = 0;
        for (const offset of offsets) {
          const tone = light[at + offset];
          low = Math.min(low, tone);
          high = Math.max(high, tone);
        }
        const difference = high - light[at];
        if (low >= 221 && high >= 242 && high - low <= 22 && difference >= 2 && difference <= 24) {
          ink[at] = difference;
        }
      }
    }
    return { light, ink, radius };
  }

  function repeatedTile(width, height, pane, { light, ink, radius }) {
    const stride = Math.max(2, Math.ceil(Math.max(width, height) / 850));
    const points = [];
    for (let y = radius; y < height - radius; y += stride) {
      for (let x = Math.max(radius, Math.ceil(pane.x0)); x < Math.min(width - radius, pane.x1); x += stride) {
        const at = y * width + x;
        if (ink[at] >= 7) points.push([x, y, ink[at]]);
      }
    }
    const minimum = Math.max(40, Math.round(.055 * points.length));
    if (points.length < 2 * minimum) return null;

    function similarity(dx, dy) {
      let support = 0, total = 0;
      for (const point of points) {
        const x = point[0] + dx, y = point[1] + dy;
        if (x < radius || x >= width - radius || y < radius || y >= height - radius) continue;
        const at = y * width + x;
        if (light[at] < 222 || light[at] > 249) continue;
        support++;
        const depth = ink[at];
        if (depth >= 3) total += Math.min(depth, point[2]) / Math.max(depth, point[2]);
      }
      return support >= minimum ? total / support : 0;
    }

    const heights = [];
    for (let y = Math.max(66, Math.round(.085 * height)); y <= .68 * height; y++) {
      const score = similarity(0, y);
      if (score >= .56) heights.push({ y, score });
    }
    const peaks = [];
    for (const peak of heights.sort((a, b) => b.score - a.score)) {
      if (peaks.some(y => Math.abs(y - peak.y) < radius)) continue;
      if (peak.score - Math.max(similarity(0, peak.y - radius), similarity(0, peak.y + radius)) < .075) continue;
      peaks.push(peak.y);
      if (peaks.length === 4) break;
    }

    // Feishu staggers alternate columns by half the distance between repeated rows.
    const tiles = [];
    for (const y of peaks) {
      const offset = Math.round(y / 2);
      const diagonalScore = x => (similarity(x, offset) + similarity(x, -offset)) / 2;
      let x = 0, score = 0;
      for (let test = Math.max(52, Math.round(.52 * y)); test <= Math.min(.60 * width, 1.55 * y); test++) {
        const value = diagonalScore(test);
        if (value > score) {
          score = value;
          x = test;
        }
      }
      if (score >= .59 && score - Math.max(diagonalScore(x - radius), diagonalScore(x + radius)) >= .075) {
        tiles.push({ x, y, offset, score });
      }
    }
    // A shift of two tiles can match more often when one copy crosses a message.
    return tiles.sort((a, b) => b.score - a.score).find(tile => !tiles.some(smaller => {
      const multiple = Math.round(tile.y / smaller.y);
      return multiple >= 2 && Math.abs(tile.y - multiple * smaller.y) <= 2 &&
        Math.abs(tile.x - multiple * smaller.x) <= 2;
    })) || null;
  }

  function phase(tile, x, y) {
    return mod(y - Math.floor(x / tile.x) * tile.offset, tile.y) * tile.x + mod(x, tile.x);
  }

  function diagonalBands(points, tile) {
    const radius = Math.max(4, Math.round(.026 * tile.y));
    let best;
    for (let angle = 16; angle <= 40; angle++) {
      const slope = angle / 100;
      const histogram = new Uint16Array(tile.y);
      for (const [x, y] of points) histogram[mod(y + Math.round(slope * x), tile.y)]++;
      const totals = Array.from(histogram, (_, y) => {
        let count = 0;
        for (let dy = -radius; dy <= radius; dy++) count += histogram[mod(y + dy, tile.y)];
        return count;
      });
      const first = totals.indexOf(Math.max(...totals));
      let second = null;
      for (let y = 0; y < totals.length; y++) {
        if (Math.abs(circularDistance(y, first, tile.y)) <= 2 * radius) continue;
        if (second === null || totals[y] > totals[second]) second = y;
      }
      const rows = [first];
      if (second !== null && totals[second] >= .16 * points.length) rows.push(second);
      const support = rows.reduce((sum, y) => sum + totals[y], 0);
      if (best && support <= best.support) continue;
      best = { slope, rows, support };
    }
    if (!best || best.support < .82 * points.length) return null;
    const bands = best.rows.map(y => {
      let x0 = tile.x, x1 = 0;
      for (const [x, row] of points) {
        if (Math.abs(circularDistance(row + Math.round(best.slope * x), y, tile.y)) > radius + 2) continue;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x + 1);
      }
      return { y, x0: Math.max(0, x0 - radius), x1: Math.min(tile.x, x1 + radius) };
    }).filter(({ x0, x1 }) => x1 - x0 >= .29 * tile.x);
    return bands.length ? { bands, slope: best.slope, radius: Math.round(1.5 * radius) } : null;
  }

  function findPattern(pixels, pane = { x0: 0, x1: pixels.width }) {
    const { width, height } = pixels;
    const evidence = faintInk(pixels);
    const tile = repeatedTile(width, height, pane, evidence);
    if (!tile) return null;
    const size = tile.x * tile.y;
    const samples = new Uint16Array(size), votes = new Uint16Array(size), strength = new Uint32Array(size);
    const { light, ink, radius } = evidence;
    for (let y = radius; y < height - radius; y++) {
      for (let x = radius; x < width - radius; x++) {
        const at = y * width + x;
        if (light[at] < 219 || light[at] > 252) continue;
        const cell = phase(tile, x, y);
        samples[cell]++;
        if (ink[at] >= 3) {
          votes[cell]++;
          strength[cell] += ink[at];
        }
      }
    }

    const points = [];
    for (let cell = 0; cell < size; cell++) {
      if (votes[cell] >= 3 && votes[cell] >= .43 * samples[cell] && strength[cell] >= 4.3 * votes[cell]) {
        points.push([cell % tile.x, Math.floor(cell / tile.x)]);
      }
    }
    if (points.length < Math.max(45, .0015 * size) || points.length > .13 * size) return null;
    const lines = diagonalBands(points, tile);
    if (!lines) return null;
    const strokes = new Uint8Array(size);
    const spread = Math.max(1, Math.min(4, Math.round(.0055 * tile.y)));
    for (const [x, y] of points) {
      const row = y + Math.round(lines.slope * x);
      if (!lines.bands.some(band => x >= band.x0 && x < band.x1 &&
          Math.abs(circularDistance(row, band.y, tile.y)) <= lines.radius)) continue;
      for (let dy = -spread; dy <= spread; dy++) {
        for (let dx = -spread; dx <= spread; dx++) strokes[phase(tile, x + dx, y + dy)] = 1;
      }
    }
    return { width, height, tile, ...lines, strokes };
  }

  function repair(pixels, pattern) {
    const { width, height, data } = pixels;
    const { tile, bands, radius, strokes, slope } = pattern;
    const scaleX = width / pattern.width, scaleY = height / pattern.height;
    const source = data.slice();
    const mask = new Uint8Array(width * height);
    const columns = Array.from({ length: width }, (_, x) => {
      const sample = Math.floor(x / scaleX);
      const col = sample % tile.x;
      return { col, offset: mod(Math.floor(sample / tile.x) * tile.offset, tile.y),
        tilt: Math.round(slope * col), bands: bands.filter(band => col >= band.x0 && col < band.x1) };
    });
    for (let y = 0; y < height; y++) {
      const row = Math.floor(y / scaleY);
      for (let x = 0; x < width; x++) {
        const { col, offset } = columns[x];
        mask[y * width + x] = strokes[mod(row - offset, tile.y) * tile.x + col];
      }
    }

    function difference(a, b) {
      const i = a * 4, j = b * 4;
      return Math.max(Math.abs(source[i] - source[j]), Math.abs(source[i + 1] - source[j + 1]),
        Math.abs(source[i + 2] - source[j + 2]), Math.abs(source[i + 3] - source[j + 3]));
    }

    function write(pixel, a, b, weight = .5) {
      for (let c = 0; c < 3; c++) data[pixel * 4 + c] = weight * source[a * 4 + c] + (1 - weight) * source[b * 4 + c];
    }

    const reach = Math.max(4, Math.round(.026 * tile.y * Math.max(scaleX, scaleY)));
    const outside = Math.round((radius + .009 * tile.y) * scaleY);
    const extra = Math.max(1, Math.round(2 * scaleY));
    function neighbor(x, y, dx, dy) {
      for (let step = 1; step <= reach; step++) {
        const xx = x + dx * step, yy = y + dy * step;
        if (xx < 0 || xx >= width || yy < 0 || yy >= height) return null;
        const pixel = yy * width + xx;
        if (!mask[pixel]) return { pixel, step };
      }
      return null;
    }

    for (let y = 0; y < height; y++) {
      const row = Math.floor(y / scaleY);
      for (let x = 0; x < width; x++) {
        const pixel = y * width + x;
        const { tilt, offset, bands: here } = columns[x];
        if (source[pixel * 4 + 3] !== 255) continue;
        let filled = false;
        for (const band of here) {
          const distance = circularDistance(row - offset + tilt, band.y, tile.y);
          if (Math.abs(distance) > radius) continue;
          // Across a flat surface, also clear the compression halo surrounding the strokes.
          const center = y - Math.round(distance * scaleY);
          const top = center - outside, bottom = center + outside;
          if (top < 0 || bottom >= height) continue;
          const a = top * width + x, b = bottom * width + x;
          if (difference(a, b) > 2 || difference(a, a + extra * width) > 2 ||
              difference(b, b - extra * width) > 2 || Math.min(difference(pixel, a), difference(pixel, b)) > 27) continue;
          write(pixel, a, b);
          filled = true;
          break;
        }
        if (filled || !mask[pixel]) continue;

        // At message edges use neighbors from the same surface to retain the original lettering.
        let pair = null, pairScore = Infinity;
        let nearest = null, nearestScore = Infinity;
        for (const [dx, dy] of directions) {
          const a = neighbor(x, y, dx, dy), b = neighbor(x, y, -dx, -dy);
          for (const side of [a, b]) {
            if (!side) continue;
            const delta = difference(pixel, side.pixel);
            const score = side.step + .4 * delta;
            if (delta <= 22 && score < nearestScore) {
              nearest = side.pixel;
              nearestScore = score;
            }
          }
          if (!a || !b) continue;
          const contrast = difference(a.pixel, b.pixel);
          const delta = Math.min(difference(pixel, a.pixel), difference(pixel, b.pixel));
          const score = 2 * contrast + a.step + b.step + .22 * delta;
          if (contrast <= 10 && delta <= 27 && score < pairScore) {
            pair = { a, b };
            pairScore = score;
          }
        }
        if (pair) write(pixel, pair.a.pixel, pair.b.pixel, pair.b.step / (pair.a.step + pair.b.step));
        else if (nearest !== null) write(pixel, nearest, nearest);
      }
    }
  }

  const watermark = { findPattern, repair };
  if (typeof module !== "undefined") module.exports = watermark;
  else window.WorkspaceWatermark = watermark;
})();
