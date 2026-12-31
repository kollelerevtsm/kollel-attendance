"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BrushCleaning, CalendarDays, ClipboardCheck, GraduationCap, LayoutDashboard, Settings, ShieldCheck, Users, Wallet, type LucideIcon, ScanLine } from "lucide-react";

type Role = "admin" | "principal" | "payroll" | "student";
interface Item { href: string; label: string; icon: LucideIcon; roles: Role[] }

const STAFF: Role[] = ["admin", "principal", "payroll"];
const GROUPS: { label?: string; items: Item[] }[] = [
  { items: [{ href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, roles: STAFF }] },
  {
    label: "Daily",
    items: [
      { href: "/attendance", label: "Attendance", icon: ClipboardCheck, roles: STAFF },
      { href: "/calendar", label: "Calendar", icon: CalendarDays, roles: STAFF },
      { href: "/tests", label: "Test sheet", icon: GraduationCap, roles: STAFF },
      { href: "/sheets/scan", label: "Scan sheets", icon: ScanLine, roles: ["admin", "principal"] },
    ],
  },
  {
    label: "People",
    items: [
      { href: "/students", label: "Students", icon: Users, roles: STAFF },
      { href: "/workers", label: "Workers", icon: BrushCleaning, roles: STAFF },
      { href: "/staff", label: "Staff logins", icon: ShieldCheck, roles: ["admin"] },
    ],
  },
  { label: "Money", items: [{ href: "/payroll", label: "Payroll", icon: Wallet, roles: STAFF }] },
  { label: "Setup", items: [{ href: "/settings", label: "Settings", icon: Settings, roles: ["admin", "principal"] }] },
];

export function SideNav({ role }: { role: Role }) {
  const path = usePathname();
  return (
    <nav className="flex flex-col gap-6 px-3" aria-label="Main">
      {GROUPS.map((g, i) => {
        const items = g.items.filter((it) => it.roles.includes(role));
        if (!items.length) return null;
        return (
          <div key={i}>
            {g.label && <p className="mb-1.5 px-3 text-[13px] text-white/55">{g.label}</p>}
            <ul className="space-y-0.5">
              {items.map((it) => {
                const active = path === it.href || path.startsWith(it.href + "/");
                const Icon = it.icon;
                return (
                  <li key={it.href}>
                    <Link
                      href={it.href}
                      aria-current={active ? "page" : undefined}
                      className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-[16px] ${
                        active ? "bg-white font-bold text-leather-900" : "text-white/85 hover:bg-white/10 hover:text-white"
                      }`}
                    >
                      <Icon size={20} strokeWidth={2} className={active ? "text-brand-700" : "text-gold-300"} aria-hidden />
                      {it.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}
