/** Worker time tracking: pair scanner punches into shifts and work out pay. Pure functions, no database. */

import { localParts } from "./rules";

export interface Punch { id: string; at: string; source?: string | null }
export interface Shift {
  date: string;        // local date of the clock-in
  inAt: string;
  outAt: string | null; // null = no clock-out (yet)
  inId: string;
  outId: string | null;
  minutes: number;     // 0 when there is no clock-out
  rate: number;
  pay: number;
  open: boolean;       // still on the clock (clocked in less than maxHours ago)
}
export interface Rate { effective_from: string; hourly_rate: number }

/** Two scans this close together are one double-tap. */
export const DOUBLE_TAP_MINUTES = 2;
/** A clock-in with no clock-out within this many hours is treated as a missed clock-out. */
export const MAX_SHIFT_HOURS = 16;

/** The hourly rate in effect on a date (the latest rate starting on or before it). */
export function rateOn(rates: Rate[], date: string): number {
  let best: Rate | null = null;
  for (const r of rates) if (r.effective_from <= date && (!best || r.effective_from > best.effective_from)) best = r;
  return best ? Number(best.hourly_rate) : 0;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * In, out, in, out… Each clock-in is paired with the next scan within MAX_SHIFT_HOURS.
 * A clock-in with nothing after it in time is a missed clock-out (or still working, if recent).
 */
export function pairPunches(punches: Punch[], rates: Rate[], timezone: string, now: Date = new Date()): Shift[] {
  const sorted = [...punches].sort((a, b) => a.at.localeCompare(b.at));
  const clean: Punch[] = [];
  for (const p of sorted) {
    const last = clean.at(-1);
    if (last && new Date(p.at).getTime() - new Date(last.at).getTime() < DOUBLE_TAP_MINUTES * 60_000) continue;
    clean.push(p);
  }
  const shifts: Shift[] = [];
  const make = (inP: Punch, outP: Punch | null): Shift => {
    const date = localParts(new Date(inP.at), timezone).date;
    const rate = rateOn(rates, date);
    const minutes = outP ? Math.floor((new Date(outP.at).getTime() - new Date(inP.at).getTime()) / 60_000) : 0;
    const open = !outP && now.getTime() - new Date(inP.at).getTime() < MAX_SHIFT_HOURS * 3_600_000;
    return { date, inAt: inP.at, outAt: outP?.at ?? null, inId: inP.id, outId: outP?.id ?? null, minutes, rate, pay: round2((minutes / 60) * rate), open };
  };
  let open: Punch | null = null;
  for (const p of clean) {
    if (!open) { open = p; continue; }
    if (new Date(p.at).getTime() - new Date(open.at).getTime() > MAX_SHIFT_HOURS * 3_600_000) {
      shifts.push(make(open, null)); // missed clock-out; this scan starts a new shift
      open = p;
    } else {
      shifts.push(make(open, p));
      open = null;
    }
  }
  if (open) shifts.push(make(open, null));
  return shifts;
}

export function summarize(shifts: Shift[]) {
  const minutes = shifts.reduce((s, x) => s + x.minutes, 0);
  return {
    minutes,
    hours: round2(minutes / 60),
    pay: round2(shifts.reduce((s, x) => s + x.pay, 0)),
    missingOut: shifts.filter((s) => !s.outAt && !s.open).length,
  };
}

export const hoursLabel = (minutes: number) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
