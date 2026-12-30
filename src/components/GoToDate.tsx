"use client";

import { useRouter } from "next/navigation";
import { DateField } from "./DateField";

/** A date picker (Yiddish or English calendar) that opens a page for the date picked. `href` has {date} in it. */
export function GoToDate({ href, label = "Go to a date" }: { href: string; label?: string }) {
  const router = useRouter();
  return (
    <div className="w-64" title={label}>
      <DateField name="go_to_date" ariaLabel={label} onChange={(d) => d && router.push(href.replace("{date}", d))} />
    </div>
  );
}
