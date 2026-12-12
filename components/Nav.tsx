"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { IconBolt, IconCalendar, IconBoard, IconChart, IconChat, IconCheck, IconGear, IconHome, IconPen, IconSpark, IconUsers } from "./Icons";

// Five things you do every day. Everything else lives under More.
const main = [
  { href: "/", label: "Today", icon: <IconHome /> },
  { href: "/inbox", label: "Inbox", icon: <IconChat /> },
  { href: "/contacts", label: "Contacts", icon: <IconUsers /> },
  { href: "/pipeline", label: "Pipeline", icon: <IconBoard /> },
  { href: "/tasks", label: "Tasks", icon: <IconCheck /> },
];
const more = [
  { href: "/calendar", label: "Calendar", icon: <IconCalendar /> },
  { href: "/studio", label: "Studio", icon: <IconPen /> },
  { href: "/agents", label: "Agents", icon: <IconBolt /> },
  { href: "/assistant", label: "Assistant", icon: <IconSpark /> },
  { href: "/reports", label: "Reports", icon: <IconChart /> },
  { href: "/settings", label: "Settings", icon: <IconGear /> },
];

export function Nav({ badges = {} }: { badges?: Record<string, number> }) {
  const path = usePathname();
  const on = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  const link = (i: (typeof main)[number]) => <Link key={i.href} href={i.href} aria-current={on(i.href) ? "page" : undefined}>{i.icon}{i.label}{!!badges[i.href] && <b className="nav-badge" aria-label={`${badges[i.href]} waiting`}>{badges[i.href]}</b>}</Link>;
  const moreCount = more.reduce((n, i) => n + (badges[i.href] ?? 0), 0);
  const inMore = more.some((i) => on(i.href));
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [path]);
  // On a computer the list stays open while you are on one of its pages. On a phone it is a pop-up, so it only opens when tapped.
  return (
    <nav className="nav" aria-label="Main">
      {main.map(link)}
      <div className="nav-more">
        <button type="button" className={`nav-more-btn ${inMore ? "here" : ""}`} aria-expanded={open || inMore} aria-controls="nav-more-list" onClick={() => setOpen((o) => !o)}>
          <span className="dots" aria-hidden="true">⋯</span>More{!!moreCount && <b className="nav-badge" aria-label={`${moreCount} waiting`}>{moreCount}</b>}
        </button>
        <div id="nav-more-list" className={`nav-more-list ${open ? "open" : ""} ${inMore ? "pinned" : ""}`}>{more.map(link)}</div>
      </div>
    </nav>
  );
}
