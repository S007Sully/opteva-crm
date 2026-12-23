"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { IconArrow, IconBoard, IconChart, IconChat, IconCheck, IconGear, IconHome, IconList, IconPen, IconSpark, IconUsers } from "./Icons";

// Four things you do every day. Everything else lives under More.
const main = [
  { href: "/", label: "Today", icon: <IconHome /> },
  { href: "/inbox", label: "Inbox", icon: <IconChat /> },
  { href: "/contacts", label: "Contacts", icon: <IconUsers /> },
  { href: "/pipeline", label: "Pipeline", icon: <IconBoard /> },
];
const more = [
  { href: "/lists", label: "Lists", icon: <IconList /> },
  { href: "/tasks", label: "Tasks", icon: <IconCheck /> },
  { href: "/sequences", label: "Sequences", icon: <IconArrow /> },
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
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [path]);
  // On a computer the list stays open while you are on one of its pages. On a phone it is a pop-up, so it only opens when tapped.
  return (
    <nav className="nav" aria-label="Main">
      {main.map(link)}
      <div className="nav-more">
        <button type="button" className={`nav-more-btn ${inMore ? "here" : ""}`} aria-expanded={open || inMore} aria-controls="nav-more-list" onClick={() => setOpen((o) => !o)}>
          <span className="dots" aria-hidden="true">⋯</span>More
        </button>
        <div id="nav-more-list" className={`nav-more-list ${open ? "open" : ""} ${inMore ? "pinned" : ""}`}>{more.map(link)}</div>
      </div>
    </nav>
  );
}
