import type { SupabaseClient } from "@supabase/supabase-js";
import type { Settings } from "./rules";

export interface RateChange { effective_from: string; base_rate: number; test_rate: number }

/** The rates for a night: the latest change on or before it, otherwise the rates in Settings. */
export function ratesOn(night: string, settings: Pick<Settings, "base_rate" | "test_rate">, history: RateChange[]) {
  let best: RateChange | null = null;
  for (const r of history) if (r.effective_from <= night && (!best || r.effective_from > best.effective_from)) best = r;
  return best ? { base_rate: Number(best.base_rate), test_rate: Number(best.test_rate) } : { base_rate: Number(settings.base_rate), test_rate: Number(settings.test_rate) };
}

/** All rate changes, oldest first. Empty if the table doesn't exist yet. */
export async function loadRateHistory(supabase: SupabaseClient): Promise<RateChange[]> {
  const { data, error } = await supabase.from("pay_rates").select("effective_from,base_rate,test_rate").order("effective_from");
  if (error) return [];
  return (data ?? []).map((r) => ({ effective_from: r.effective_from, base_rate: Number(r.base_rate), test_rate: Number(r.test_rate) }));
}
