/**
 * Reads a photo of a printed tick sheet without AI: find the four black corner squares,
 * line the page up with them, and check how dark each tick box is.
 */
import jsQR from "jsqr";
import { SHEET, boxRect, markerCentres, parseQr } from "./sheetLayout";

export interface Gray { w: number; h: number; px: Uint8Array }
type Pt = [number, number];
export type Homography = number[]; // 3x3, row-major, h[8] = 1

/** RGBA pixels to grayscale. */
export function toGray(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): Gray {
  const px = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < px.length; i++, j += 4) px[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  return { w, h, px };
}

/** Dark (1) / light (0), comparing each pixel with its neighbourhood, so shadows don't matter. */
export function binarize(g: Gray): Uint8Array {
  const { w, h, px } = g;
  const integ = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += px[y * w + x];
      integ[(y + 1) * (w + 1) + x + 1] = integ[y * (w + 1) + x + 1] + row;
    }
  }
  const r = Math.max(8, Math.round(Math.min(w, h) / 14));
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const sum = integ[y1 * (w + 1) + x1] - integ[y0 * (w + 1) + x1] - integ[y1 * (w + 1) + x0] + integ[y0 * (w + 1) + x0];
      const mean = sum / ((x1 - x0) * (y1 - y0));
      out[y * w + x] = px[y * w + x] < mean * 0.78 ? 1 : 0;
    }
  }
  return out;
}

interface Blob { cx: number; cy: number; size: number }

/** Solid, roughly square dark blobs: candidates for the corner markers. */
export function solidSquares(bin: Uint8Array, w: number, h: number): Blob[] {
  const seen = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  const out: Blob[] = [];
  const minSide = Math.min(w, h) / 90, maxSide = Math.min(w, h) / 6;
  for (let start = 0; start < bin.length; start++) {
    if (!bin[start] || seen[start]) continue;
    let sp = 0, area = 0, sx = 0, sy = 0;
    let x0 = w, y0 = h, x1 = 0, y1 = 0;
    stack[sp++] = start; seen[start] = 1;
    while (sp) {
      const i = stack[--sp];
      const x = i % w, y = (i - x) / w;
      area++; sx += x; sy += y;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && bin[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; stack[sp++] = i - 1; }
      if (x < w - 1 && bin[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; stack[sp++] = i + 1; }
      if (y > 0 && bin[i - w] && !seen[i - w]) { seen[i - w] = 1; stack[sp++] = i - w; }
      if (y < h - 1 && bin[i + w] && !seen[i + w]) { seen[i + w] = 1; stack[sp++] = i + w; }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (bw < minSide || bh < minSide || bw > maxSide || bh > maxSide) continue;
    const aspect = bw / bh;
    if (aspect < 0.55 || aspect > 1.8) continue;
    // A tilted square fills about half its box at 45°, so allow down to 0.45.
    if (area / (bw * bh) < 0.45) continue;
    out.push({ cx: sx / area, cy: sy / area, size: Math.sqrt(area) });
  }
  return out;
}

/** Pick the four corner markers: the outermost solid squares of similar size. */
export function findMarkers(blobs: Blob[]): Pt[] | null {
  if (blobs.length < 4) return null;
  // Only blobs about as big as the biggest few are markers (tick boxes and QR parts are smaller).
  const sizes = blobs.map((b) => b.size).sort((a, b) => b - a);
  const big = sizes[Math.min(3, sizes.length - 1)];
  const cand = blobs.filter((b) => b.size > big * 0.6);
  if (cand.length < 4) return null;
  const pick = (score: (b: Blob) => number) => cand.reduce((a, b) => (score(b) > score(a) ? b : a));
  const tl = pick((b) => -(b.cx + b.cy));
  const tr = pick((b) => b.cx - b.cy);
  const bl = pick((b) => b.cy - b.cx);
  const br = pick((b) => b.cx + b.cy);
  const four = [tl, tr, bl, br];
  if (new Set(four).size < 4) return null;
  const s = four.map((b) => b.size);
  if (Math.max(...s) > Math.min(...s) * 2.2) return null;
  return four.map((b) => [b.cx, b.cy] as Pt);
}

/** Solve the 8 unknowns mapping 4 sheet points (inches) to 4 photo points (pixels). */
export function homography(src: Pt[], dst: Pt[]): Homography | null {
  const A: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-12) return null;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k];
    }
  }
  return [...A.map((row, i) => row[8] / row[i]), 1];
}

export function apply(H: Homography, x: number, y: number): Pt {
  const d = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / d, (H[3] * x + H[4] * y + H[5]) / d];
}

/** How much of a box's inside is dark (0–1). The edge of the box itself is left out. */
export function boxDarkness(bin: Uint8Array, w: number, h: number, H: Homography, row: number): number {
  const b = boxRect(row);
  const inset = b.size * 0.2;
  const n = 14;
  let dark = 0, total = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const x = b.x + inset + ((b.size - 2 * inset) * (i + 0.5)) / n;
      const y = b.y + inset + ((b.size - 2 * inset) * (j + 0.5)) / n;
      const [u, v] = apply(H, x, y);
      const ix = Math.round(u), iy = Math.round(v);
      if (ix < 0 || iy < 0 || ix >= w || iy >= h) continue;
      total++;
      dark += bin[iy * w + ix];
    }
  }
  return total ? dark / total : 0;
}

/** A box counts as ticked when this much of its inside is dark. */
export const TICK_LEVEL = 0.12;

/** Cut out the QR code's area, straightened, and read it. */
function readQrAt(g: Gray, H: Homography): string | null {
  const q = SHEET.qr, pad = 0.18, side = q.size + 2 * pad, out = 260;
  const rgba = new Uint8ClampedArray(out * out * 4);
  for (let j = 0; j < out; j++) for (let i = 0; i < out; i++) {
    const [u, v] = apply(H, q.x - pad + (side * (i + 0.5)) / out, q.y - pad + (side * (j + 0.5)) / out);
    const x = Math.round(u), y = Math.round(v);
    const val = x >= 0 && y >= 0 && x < g.w && y < g.h ? g.px[y * g.w + x] : 255;
    const k = (j * out + i) * 4;
    rgba[k] = rgba[k + 1] = rgba[k + 2] = val; rgba[k + 3] = 255;
  }
  const code = jsQR(rgba, out, out);
  return code ? parseQr(code.data) : null;
}

/** Find which sheet a photo is of. Tries the straightened QR area first, then the whole photo. */
export function readSheetId(g: Gray, rgba?: Uint8ClampedArray): string | null {
  const lined = lineUp(g);
  if (lined.ok) { const id = readQrAt(g, lined.H); if (id) return id; }
  if (!rgba) return null;
  const code = jsQR(rgba, g.w, g.h);
  return code ? parseQr(code.data) : null;
}

type LineUp = { ok: true; H: Homography; bin: Uint8Array } | { ok: false; error: string };

/** Find the corner squares and work out how the sheet sits in the photo. */
export function lineUp(g: Gray): LineUp {
  const bin = binarize(g);
  const markers = findMarkers(solidSquares(bin, g.w, g.h));
  if (!markers) return { ok: false, error: "Couldn't find the 4 black corner squares. Get the whole page in the photo, flat and in good light." };
  const H = homography(markerCentres(), markers);
  if (!H) return { ok: false, error: "The page is too tilted. Take it again from straight above." };
  // Sanity check: the page shape in the photo should be a reasonable 4-sided shape.
  const [tl, tr, bl, br] = markers;
  const top = Math.hypot(tr[0] - tl[0], tr[1] - tl[1]), bottom = Math.hypot(br[0] - bl[0], br[1] - bl[1]);
  const leftSide = Math.hypot(bl[0] - tl[0], bl[1] - tl[1]), rightSide = Math.hypot(br[0] - tr[0], br[1] - tr[1]);
  const ratio = ((leftSide + rightSide) / (top + bottom)) / (SHEET.height / SHEET.width);
  if (ratio < 0.7 || ratio > 1.4) return { ok: false, error: "The page looks cut off or very tilted. Take it again from straight above." };
  return { ok: true, H, bin };
}

export type ReadResult =
  | { ok: true; ticked: number[]; darkness: number[] }
  | { ok: false; error: string };

/** Read which of the given rows have their box ticked. */
export function readTicks(g: Gray, rows: number[]): ReadResult {
  const l = lineUp(g);
  if (!l.ok) return l;
  const { H, bin } = l;
  const darkness = rows.map((r) => boxDarkness(bin, g.w, g.h, H, r));
  return { ok: true, ticked: rows.filter((_, i) => darkness[i] >= TICK_LEVEL), darkness };
}
