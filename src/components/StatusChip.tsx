import { STATUS_LABEL, type NightStatus } from "@/lib/rules";

const STYLE: Record<NightStatus, string> = {
  paid: "bg-brand-50 text-brand-800 ring-brand-100",
  test: "bg-amber-50 text-amber-900 ring-amber-200",
  short: "bg-orange-50 text-orange-900 ring-orange-200",
  absent: "bg-gray-50 text-gray-600 ring-gray-200",
  missing_in: "bg-red-50 text-red-800 ring-red-200",
  missing_out: "bg-red-50 text-red-800 ring-red-200",
};

export function StatusChip({ status, amount }: { status: NightStatus; amount?: number }) {
  return (
    <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-[13px] font-bold ring-1 ring-inset ${STYLE[status]}`}>
      {STATUS_LABEL[status]}
      {amount !== undefined && amount > 0 && ` $${amount}`}
    </span>
  );
}

export const NEEDS_ATTENTION: NightStatus[] = ["missing_in", "missing_out"];
