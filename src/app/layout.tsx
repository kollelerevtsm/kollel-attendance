import type { Metadata } from "next";
import "@fontsource/atkinson-hyperlegible/400.css";
import "@fontsource/atkinson-hyperlegible/700.css";
import "@fontsource/david-libre/hebrew-400.css";
import "@fontsource/david-libre/hebrew-700.css";
import "@fontsource/david-libre/400.css";
import "@fontsource/david-libre/700.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "כולל ערב תורתך שעשועי – Attendance",
  description: "Attendance and payroll for Kollel Erev",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
