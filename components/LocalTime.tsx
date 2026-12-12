"use client";
import { useEffect, useState } from "react";

/** A time shown in the viewer's own time zone. The server does not know it, so it is filled in after the page loads. */
export function LocalTime({ iso, opts }: { iso: string; opts?: Intl.DateTimeFormatOptions }) {
  const [text, setText] = useState("");
  useEffect(() => { setText(new Date(iso).toLocaleString("en-US", opts ?? { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })); }, [iso, opts]);
  return <time dateTime={iso} suppressHydrationWarning>{text || " "}</time>;
}
