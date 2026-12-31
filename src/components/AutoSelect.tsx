"use client";

/** A dropdown that opens the chosen option right away (no "Show" button). */
export function AutoSelect({ name, defaultValue, options, className = "input w-auto py-1", id }: {
  id?: string;
  name: string;
  defaultValue: string;
  options: { value: string; label: string }[];
  className?: string;
}) {
  return (
    <select id={id} className={className} name={name} defaultValue={defaultValue} onChange={(e) => e.currentTarget.form?.requestSubmit()}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}
