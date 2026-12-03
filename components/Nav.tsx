"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { IconBoard, IconChart, IconChat, IconCheck, IconGear, IconHome, IconPen, IconSpark, IconUsers } from "./Icons";

const items = [
  { href: "/", label: "Dashboard", icon: <IconHome /> },
  { href: "/contacts", label: "Contacts", icon: <IconUsers /> },
  { href: "/pipeline", label: "Pipeline", icon: <IconBoard /> },
  { href: "/tasks", label: "Tasks", icon: <IconCheck /> },
  { href: "/inbox", label: "Inbox", icon: <IconChat /> },
  { href: "/reports", label: "Reports", icon: <IconChart /> },
  { href: "/studio", label: "Studio", icon: <IconPen /> },
  { href: "/assistant", label: "Assistant", icon: <IconSpark /> },
  { href: "/settings", label: "Settings", icon: <IconGear /> },
];

export function Nav() {
  const path = usePathname();
  return (
    <nav className="nav" aria-label="Main">
      {items.map((i) => {
        const on = i.href === "/" ? path === "/" : path.startsWith(i.href);
        return <Link key={i.href} href={i.href} aria-current={on ? "page" : undefined}>{i.icon}{i.label}</Link>;
      })}
    </nav>
  );
}
