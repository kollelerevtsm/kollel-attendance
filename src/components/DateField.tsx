"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { HDate, gematriya } from "@hebcal/core";
import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import { parshaOfWeek, yiddishDate } from "@/lib/hebrew";

/**
 * A date box with its own calendar that switches between the Yiddish (Hebrew) calendar and the
 * English one. Each week shows its parsha. The form gets the date as YYYY-MM-DD under `name`.
 */

type Mode = "yid" | "en";
const MODE_KEY = "datefield-mode";
const WEEKDAYS_YID = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש״ק"];
const WEEKDAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const pad = (n: number) => String(n).padStart(2, "0");
const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dateOf = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (iso: string, n: number) => { const d = dateOf(iso); d.setDate(d.getDate() + n); return isoOf(d); };
const todayIso = () => isoOf(new Date());

/** The first and last day (ISO) of the month that `anchor` is in, in the chosen calendar, and its title. */
function monthOf(anchor: string, mode: Mode) {
  if (mode === "en") {
    const d = dateOf(anchor);
    const first = new Date(d.getFullYear(), d.getMonth(), 1);
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    return { first: isoOf(first), last: isoOf(last), title: first.toLocaleDateString("en-US", { month: "long", year: "numeric" }) };
  }
  const hd = new HDate(dateOf(anchor));
  const first = new HDate(1, hd.getMonth(), hd.getFullYear());
  const last = new HDate(first.daysInMonth(), hd.getMonth(), hd.getFullYear());
  const parts = first.renderGematriya(true).split(" ");
  return { first: isoOf(first.greg()), last: isoOf(last.greg()), title: parts.slice(1).join(" ") };
}

export function DateField({
  name, defaultValue, required, id, className = "", ariaLabel, onChange,
}: {
  name: string;
  defaultValue?: string | null;
  required?: boolean;
  id?: string;
  className?: string;
  ariaLabel?: string;
  onChange?: (iso: string) => void;
}) {
  const [value, setValue] = useState<string>(defaultValue ?? "");
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("yid");
  const [anchor, setAnchor] = useState<string>(defaultValue || todayIso());
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const m = localStorage.getItem(MODE_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (m === "en" || m === "yid") setMode(m);
    } catch { /* storage not available: keep the Yiddish calendar */ }
  }, []);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open]);

  const switchMode = (m: Mode) => {
    setMode(m);
    try { localStorage.setItem(MODE_KEY, m); } catch { /* fine */ }
  };
  const pick = (iso: string) => { setValue(iso); setOpen(false); onChange?.(iso); };

  const month = useMemo(() => monthOf(anchor, mode), [anchor, mode]);
  const weeks = useMemo(() => {
    const start = addDays(month.first, -dateOf(month.first).getDay()); // back to Sunday
    const out: string[][] = [];
    for (let w = start; w <= month.last; w = addDays(w, 7)) out.push(Array.from({ length: 7 }, (_, i) => addDays(w, i)));
    return out;
  }, [month]);
  const today = todayIso();

  return (
    <div ref={box} className={`relative ${className}`}>
      <input type="hidden" name={name} value={value} />
      {/* A real (invisible) input so the browser can still require a date. */}
      {required && <input tabIndex={-1} aria-hidden className="pointer-events-none absolute inset-0 opacity-0" value={value} required onChange={() => {}} />}
      <button
        type="button"
        id={id}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => { setAnchor(value || todayIso()); setOpen(!open); }}
        className={`input flex min-h-10 items-center gap-2 text-left ${value && !required ? "!pr-8" : ""}`}
      >
        <CalendarDays size={18} className="shrink-0 text-brand-700" aria-hidden />
        {value ? (
          <span className="min-w-0 flex-1 truncate">
            <span dir="rtl" className="font-bold">{yiddishDate(value, { year: true })}</span>
            <span className="ml-2 text-sm text-gray-500">{dateOf(value).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</span>
          </span>
        ) : (
          <span className="flex-1 text-gray-400">Pick a date</span>
        )}
      </button>
      {value && !required && (
        <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-gray-400 hover:text-gray-700" onClick={() => pick("")} aria-label="Clear date">
          <X size={14} />
        </button>
      )}

      {open && (
        <div role="dialog" aria-label="Choose a date" className="absolute left-0 z-40 mt-2 w-[22rem] max-w-[92vw] rounded-xl border border-line bg-white p-3 shadow-xl">
          <div className="mb-2 flex rounded-lg bg-brand-50 p-1 text-sm font-bold">
            {(["yid", "en"] as Mode[]).map((m) => (
              <button key={m} type="button" onClick={() => switchMode(m)}
                className={`flex-1 rounded-md px-2 py-1.5 ${mode === m ? "bg-white text-brand-800 shadow-sm" : "text-brand-700"}`}>
                {m === "yid" ? <span dir="rtl">אידישע לוח</span> : "English calendar"}
              </button>
            ))}
          </div>

          {/* In the Yiddish calendar the earlier month is on the right, as the page reads. */}
          <div className="mb-2 flex items-center justify-between" dir={mode === "yid" ? "rtl" : "ltr"}>
            <button type="button" className="rounded-md p-2 hover:bg-brand-50" aria-label="Previous month" onClick={() => setAnchor(addDays(month.first, -1))}>
              {mode === "yid" ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}
            </button>
            <p className="text-base font-bold">{month.title}</p>
            <button type="button" className="rounded-md p-2 hover:bg-brand-50" aria-label="Next month" onClick={() => setAnchor(addDays(month.last, 1))}>
              {mode === "yid" ? <ChevronLeft size={18} /> : <ChevronRight size={18} />}
            </button>
          </div>

          <table className="w-full table-fixed text-center text-sm" dir={mode === "yid" ? "rtl" : "ltr"}>
            <thead>
              <tr>
                {(mode === "yid" ? WEEKDAYS_YID : WEEKDAYS_EN).map((d) => <th key={d} className="py-1 text-xs font-bold text-gray-500">{d}</th>)}
              </tr>
            </thead>
            <tbody>
              {weeks.map((week) => (
                <WeekRow key={week[0]} week={week} mode={mode} month={month} value={value} today={today} onPick={pick} />
              ))}
            </tbody>
          </table>
          <div className="mt-2 flex justify-between border-t border-line pt-2 text-sm">
            <button type="button" className="font-bold text-brand-700 hover:underline" onClick={() => pick(today)}>Today</button>
            <button type="button" className="text-gray-500 hover:underline" onClick={() => setOpen(false)}>Close</button>
          </div>
        </div>
      )}
    </div>
  );
}

function WeekRow({ week, mode, month, value, today, onPick }: {
  week: string[]; mode: Mode; month: { first: string; last: string }; value: string; today: string; onPick: (iso: string) => void;
}) {
  const parsha = parshaOfWeek(week[0]).replace(/^פרשת /, "");
  return (
    <>
      <tr>
        <td colSpan={7} className="pt-1.5 text-[11px] font-bold text-brand-700" style={{ textAlign: mode === "yid" ? "right" : "left" }}><span dir="rtl">{parsha}</span></td>
      </tr>
      <tr>
        {week.map((d) => {
          const inMonth = d >= month.first && d <= month.last;
          const hd = new HDate(dateOf(d));
          const main = mode === "yid" ? gematriya(hd.getDate()) : String(dateOf(d).getDate());
          const small = mode === "yid" ? String(dateOf(d).getDate()) : gematriya(hd.getDate());
          const selected = d === value;
          return (
            <td key={d} className="p-0.5">
              <button
                type="button"
                onClick={() => onPick(d)}
                aria-label={`${yiddishDate(d, { year: true })} (${d})`}
                aria-pressed={selected}
                className={`flex h-10 w-full flex-col items-center justify-center rounded-md leading-none ${
                  selected ? "bg-brand-700 text-white" : d === today ? "ring-2 ring-gold-400" : "hover:bg-brand-50"
                } ${inMonth ? "" : "opacity-35"}`}
              >
                <span className={`font-bold ${mode === "yid" ? "text-[15px]" : "text-sm"}`} dir={mode === "yid" ? "rtl" : "ltr"}>{main}</span>
                <span className={`text-[10px] ${selected ? "text-white/80" : "text-gray-500"}`}>{small}</span>
              </button>
            </td>
          );
        })}
      </tr>
    </>
  );
}
