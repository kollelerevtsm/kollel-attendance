import { describe, expect, it } from "vitest";
import QRCode from "qrcode";
import { SHEET, boxRect, markerCentres, qrText } from "./sheetLayout";
import { apply, homography, readSheetId, readTicks, toGray, type Gray } from "./sheetReader";

/** Draw a fake photo of a sheet: tilted, in perspective, with uneven light and noise. */
function photo(ticks: number[], opts: { rot: number; persp: number; shade: number }): { g: Gray; rgba: Uint8ClampedArray } {
  const w = 1800, h = 2400, dpi = 170;
  // Sheet → photo mapping: scale, rotate, shift, a little perspective.
  const c = Math.cos(opts.rot), s = Math.sin(opts.rot);
  const corners = markerCentres().map(([x, y]) => {
    const px = (x - SHEET.width / 2) * dpi, py = (y - SHEET.height / 2) * dpi;
    const k = 1 + opts.persp * (y / SHEET.height - 0.5);
    return [w / 2 + (px * c - py * s) * k, h / 2 + (px * s + py * c)] as [number, number];
  });
  const toPhoto = homography(markerCentres(), corners)!;
  const toSheet = homography(corners, markerCentres())!;
  const qr = QRCode.create(qrText("1b4e28ba-2fa1-11d2-883f-0016d3cca427"), { errorCorrectionLevel: "M" });
  const n = qr.modules.size;
  const ink = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x > SHEET.width || y > SHEET.height) return false;
    const m = SHEET.marker;
    if ((x < m || x > SHEET.width - m) && (y < m || y > SHEET.height - m)) return true;
    const q = SHEET.qr;
    if (x >= q.x && x < q.x + q.size && y >= q.y && y < q.y + q.size) {
      const i = Math.floor(((x - q.x) / q.size) * n), j = Math.floor(((y - q.y) / q.size) * n);
      return !!qr.modules.get(j, i);
    }
    for (let r = 0; r < SHEET.maxRows; r++) {
      const b = boxRect(r), t = 0.02;
      const inBox = x >= b.x && x <= b.x + b.size && y >= b.y && y <= b.y + b.size;
      if (!inBox) continue;
      if (x < b.x + t || x > b.x + b.size - t || y < b.y + t || y > b.y + b.size - t) return true;
      // A pen tick: a thick diagonal line.
      if (ticks.includes(r)) { const u = (x - b.x) / b.size, v = (y - b.y) / b.size; if (Math.abs(u + v - 1.1) < 0.12 || (u < 0.45 && Math.abs(v - u - 0.2) < 0.1)) return true; }
    }
    // Some "text" lines across each row.
    const row = Math.floor((y - SHEET.rowsY) / SHEET.rowH);
    if (row >= 0 && row < SHEET.maxRows && x > 1.4 && x < 6.8 && Math.abs(((y - SHEET.rowsY) % SHEET.rowH) - 0.15) < 0.03 && Math.floor(x * 10) % 3 !== 0) return true;
    return false;
  };
  const rgba = new Uint8ClampedArray(w * h * 4);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [sx, sy] = apply(toSheet, x, y);
    const onPaper = sx > -0.5 && sy > -0.5 && sx < SHEET.width + 0.5 && sy < SHEET.height + 0.5;
    const light = 230 - opts.shade * (x / w) * 120;
    let v = onPaper ? (ink(sx, sy) ? 40 : light) : 90;
    v += (rnd() - 0.5) * 30;
    const i = (y * w + x) * 4; rgba[i] = rgba[i + 1] = rgba[i + 2] = Math.max(0, Math.min(255, v)); rgba[i + 3] = 255;
  }
  void toPhoto;
  return { g: toGray(rgba, w, h), rgba };
}

describe("tick sheet reader", () => {
  const rows = Array.from({ length: 12 }, (_, i) => i);
  for (const [name, opts] of [
    ["straight", { rot: 0, persp: 0, shade: 0 }],
    ["tilted with a shadow", { rot: 0.12, persp: 0.12, shade: 0.8 }],
    ["upside-ish tilt", { rot: -0.2, persp: -0.1, shade: 0.4 }],
  ] as const) {
    it(`reads ticks: ${name}`, () => {
      const { g, rgba } = photo([1, 4, 5, 10], opts);
      const r = readTicks(g, rows);
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.ticked).toEqual([1, 4, 5, 10]);
      expect(readSheetId(g, rgba)).toBe("1b4e28ba-2fa1-11d2-883f-0016d3cca427");
    });
  }
  it("says so when there's no sheet", () => {
    const px = new Uint8Array(400 * 400).fill(200);
    expect(readTicks({ w: 400, h: 400, px }, rows).ok).toBe(false);
  });
});
