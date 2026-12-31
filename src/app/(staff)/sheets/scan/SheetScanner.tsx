"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Camera, ImagePlus, Loader2 } from "lucide-react";
import { readSheetId, readTicks, toGray } from "@/lib/sheetReader";
import { applySheet, lookupSheet, undoSheet, type NightResult } from "../actions";

type Item =
  | { key: number; file: string; state: "working" }
  | { key: number; file: string; state: "error"; error: string }
  | { key: number; file: string; state: "done"; sheet: string; student: string; studentId: string; period: string; periodLabel: string; page: number; results: NightResult[]; undone: boolean };

/** Load a photo, scaled down so reading is quick but the QR code stays sharp. */
async function loadPhoto(file: File) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const { data } = ctx.getImageData(0, 0, w, h);
  return { rgba: data, g: toGray(data, w, h) };
}

export function SheetScanner() {
  const [items, setItems] = useState<Item[]>([]);
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const next = useRef(0);

  const set = (key: number, item: Item) => setItems((list) => list.map((x) => (x.key === key ? item : x)));

  async function handle(files: FileList | null) {
    if (!files?.length) return;
    const batch = [...files].map((f) => ({ key: next.current++, file: f.name, f }));
    setItems((list) => [...batch.map(({ key, file }) => ({ key, file, state: "working" as const })), ...list]);
    for (const { key, file, f } of batch) {
      try {
        // Let the screen show the spinner before the heavy work.
        await new Promise((r) => setTimeout(r, 30));
        const { rgba, g } = await loadPhoto(f);
        const id = readSheetId(g, rgba);
        if (!id) { set(key, { key, file, state: "error", error: "Couldn't read the QR code. Take it again: whole page, flat, sharp, good light." }); continue; }
        const info = await lookupSheet(id);
        if (!info.ok) { set(key, { key, file, state: "error", error: info.error }); continue; }
        const read = readTicks(g, info.boxes.map((b) => b.row));
        if (!read.ok) { set(key, { key, file, state: "error", error: read.error }); continue; }
        const nights = info.boxes.filter((b) => read.ticked.includes(b.row)).map((b) => b.night);
        const saved = await applySheet(id, nights);
        if (!saved.ok) { set(key, { key, file, state: "error", error: saved.error }); continue; }
        set(key, { key, file, state: "done", sheet: id, student: info.student, studentId: info.studentId, period: info.period, periodLabel: info.periodLabel, page: info.page, results: saved.results, undone: false });
      } catch (e) {
        set(key, { key, file, state: "error", error: `Couldn't open this photo (${e instanceof Error ? e.message : "unknown error"}).` });
      }
    }
  }

  async function undo(item: Extract<Item, { state: "done" }>) {
    const nights = item.results.filter((r) => r.result !== "already").map((r) => r.night);
    const r = await undoSheet(item.sheet, nights);
    if (!r.ok) { alert(r.error); return; }
    set(item.key, { ...item, undone: true });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" onClick={() => camera.current?.click()}><Camera className="size-4" /> Take a photo</button>
        <button type="button" className="btn-secondary" onClick={() => gallery.current?.click()}><ImagePlus className="size-4" /> Choose photos</button>
        <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { handle(e.target.files); e.target.value = ""; }} />
        <input ref={gallery} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { handle(e.target.files); e.target.value = ""; }} />
      </div>

      {items.length === 0 && <p className="rounded-lg border border-dashed border-line p-6 text-center text-sm text-gray-500">No sheets scanned yet.</p>}

      <ul className="space-y-3">
        {items.map((it) => (
          <li key={it.key} className="rounded-lg border border-line bg-white p-4 shadow-sm">
            {it.state === "working" && <p className="flex items-center gap-2 text-sm text-gray-600"><Loader2 className="size-4 animate-spin" /> Reading {it.file}…</p>}
            {it.state === "error" && (
              <div className="text-sm">
                <p className="font-semibold text-red-700">Take it again</p>
                <p className="text-gray-700">{it.error}</p>
              </div>
            )}
            {it.state === "done" && (() => {
              const paid = it.results.filter((r) => r.result !== "already");
              const skipped = it.results.filter((r) => r.result === "already");
              return (
                <div className="space-y-2 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <Link href={`/students/${it.studentId}?period=${it.period}`} className="text-base font-semibold text-brand-700 hover:underline" dir="rtl">{it.student}</Link>
                    <span className="text-gray-500" dir="rtl">{it.periodLabel}{it.page > 1 ? ` · בלאט ${it.page}` : ""}</span>
                  </div>
                  {it.undone ? (
                    <p className="text-gray-600">Undone. Those nights are back to how they were.</p>
                  ) : paid.length ? (
                    <>
                      <p className="font-semibold text-green-800">Read OK. Paid {paid.length} {paid.length === 1 ? "night" : "nights"}:</p>
                      <ul className="list-inside list-disc" dir="rtl">{paid.map((r) => <li key={r.night}>{r.label}{r.result === "topup" ? <span className="text-gray-600" dir="ltr"> (that payroll was already paid, so it goes on the next payroll)</span> : null}</li>)}</ul>
                    </>
                  ) : (
                    <p className="font-semibold text-green-800">Read OK. No boxes ticked{skipped.length ? " that still needed paying" : ""}.</p>
                  )}
                  {skipped.length > 0 && !it.undone && (
                    <p className="text-gray-600" dir="rtl">
                      {skipped.map((r) => `${r.label}: already paid`).join(" · ")}
                    </p>
                  )}
                  {paid.length > 0 && !it.undone && (
                    <button type="button" className="btn-secondary" onClick={() => undo(it)}>Undo, it read wrong</button>
                  )}
                </div>
              );
            })()}
          </li>
        ))}
      </ul>
    </div>
  );
}
