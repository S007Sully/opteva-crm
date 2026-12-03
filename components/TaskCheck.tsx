"use client";
import { useTransition } from "react";
import { toggleTask } from "@/lib/actions";

export function TaskCheck({ id, done, disabled }: { id: string; done: boolean; disabled?: boolean }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" className={`check ${done ? "on" : ""}`} disabled={disabled || pending}
      aria-label={done ? "Mark as not done" : "Mark as done"} aria-pressed={done}
      onClick={() => start(() => toggleTask(id, !done))} />
  );
}
