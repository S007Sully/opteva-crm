import { brand } from "@/lib/brand";

export function Wordmark({ className = "" }: { className?: string }) {
  return <span className={`wordmark ${className}`}>{brand.name}<span className="dot">.</span></span>;
}
