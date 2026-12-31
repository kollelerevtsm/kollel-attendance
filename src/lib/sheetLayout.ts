/**
 * Fixed layout of the printed tick sheet, in inches from the sheet's top-left corner.
 * The printout and the photo reader both use these numbers, so a box drawn on paper
 * is found again in the photo.
 */
export const SHEET = {
  width: 7.5,
  height: 9.9,
  /** Solid black squares in the four corners, used to line up a photo. */
  marker: 0.32,
  /** QR code saying which sheet this is. */
  qr: { x: 0.55, y: 0.45, size: 1.2 },
  /** Table: column header row, then one row per night. */
  headY: 2.35,
  rowsY: 2.65,
  rowH: 0.3,
  maxRows: 21,
  left: 0.45,
  right: 7.05,
  /** Tick column: the left-most column of the table. */
  tickW: 0.75,
  box: 0.24,
} as const;

/** Where the corner markers' centres are. Order: top-left, top-right, bottom-left, bottom-right. */
export function markerCentres(): [number, number][] {
  const h = SHEET.marker / 2;
  return [
    [h, h],
    [SHEET.width - h, h],
    [h, SHEET.height - h],
    [SHEET.width - h, SHEET.height - h],
  ];
}

/** The tick box of a row: top-left corner and size, in inches. */
export function boxRect(row: number): { x: number; y: number; size: number } {
  const size = SHEET.box;
  return {
    x: SHEET.left + (SHEET.tickW - size) / 2,
    y: SHEET.rowsY + row * SHEET.rowH + (SHEET.rowH - size) / 2,
    size,
  };
}

/** What the QR code holds: a short prefix and the sheet's id. */
export const QR_PREFIX = "TSM1:";
export const qrText = (id: string) => `${QR_PREFIX}${id}`;
export const parseQr = (text: string): string | null => {
  const m = text.trim().match(/^TSM1:([0-9a-f-]{36})$/i);
  return m ? m[1].toLowerCase() : null;
};

/** Statuses that are already paid, so their row gets no box. */
export const NO_BOX = new Set(["paid", "test"]);

/** The note put on a night that was paid because it was ticked on a sheet. */
export const SHEET_NOTE = "✓ אויפן בויגן";
