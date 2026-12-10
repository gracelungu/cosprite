import * as S from '../../shared/sheetops.js';

/** A white sheet with `n` filled squares (size s) in a row, the k-th dropped by offsets[k] px. */
export function fakeSheet(n = 4, { cell = 50, s = 20, offsets = [], colors } = {}) {
  const W = cell * n, H = cell;
  const img = S.makeImage(W, H);
  img.data.fill(255);
  for (let k = 0; k < n; k++) {
    const [r, g, b] = colors?.[k] || [200, 30 + k * 40, 40];
    const x0 = k * cell + (cell - s) / 2, y0 = (cell - s) / 2 + (offsets[k] || 0);
    for (let y = y0; y < y0 + s; y++) for (let x = x0; x < x0 + s; x++) {
      const i = (y * W + x) * 4; img.data[i] = r; img.data[i + 1] = g; img.data[i + 2] = b; img.data[i + 3] = 255;
    }
  }
  return img;
}
