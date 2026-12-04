"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { IconBoard, IconChart, IconChat, IconCheck, IconGear, IconHome, IconPen, IconSpark, IconUsers } from "./Icons";

// Five things you do every day. Everything else lives under More.
const main = [
  { href: "/", label: "Today", icon: <IconHome /> },
  { href: "/inbox", label: "Inbox", icon: <IconChat /> },
  { href: "/contacts", label: "Contacts", icon: <IconUsers /> },
  { href: "/pipeline", label: "Pipeline", icon: <IconBoard /> },
  { href: "/tasks", label: "Tasks", icon: <IconCheck /> },
];
const more = [
  { href: "/studio", label: "Studio", icon: <IconPen /> },
  { href: "/assistant", label: "Assistant", icon: <IconSpark /> },
  { href: "/reports", label: "Reports", icon: <IconChart /> },
  { href: "/settings", label: "Settings", icon: <IconGear /> },
];

export function Nav() {
  const path = usePathname();
  const on = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  const link = (i: (typeof main)[number]) => <Link key={i.href} href={i.href} aria-current={on(i.href) ? "page" : undefined}>{i.icon}{i.label}</Link>;
  const inMore = more.some((i) => on(i.href));
  return (
    <nav className="nav" aria-label="Main">
      {main.map(link)}
      {/* Keyed so it opens by itself on a More page and closes again when you leave. */}
      <details className="nav-more" key={inMore ? "open" : "closed"} open={inMore}>
        <summary>More</summary>
        {more.map(link)}
      </details>
    </nav>
  );
}
