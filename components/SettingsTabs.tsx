import Link from "next/link";
import { SETTINGS_TABS, settingsHref, type SettingsTab } from "@/lib/settingsView";

export function SettingsTabs({ tab }: { tab: SettingsTab }) {
  return (
    <nav className="tabs stabs" role="tablist" aria-label="Settings sections">
      {SETTINGS_TABS.map((t) => (
        <Link key={t.id} href={settingsHref(t.id)} role="tab" aria-selected={tab === t.id} className={`tab ${tab === t.id ? "selected" : ""}`}>{t.label}</Link>
      ))}
    </nav>
  );
}
