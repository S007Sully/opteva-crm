import Link from "next/link";
import type { Focus, FocusItem } from "@/lib/digest";

function Group({ title, items, total, tone }: { title: string; items: FocusItem[]; total: number; tone: string }) {
  if (!total) return null;
  return (
    <div className="focus-group">
      <h3><span className={`pill ${tone}`}>{total}</span> {title}</h3>
      {items.map((i, k) => (
        <div className="focus-item" key={k}>
          {i.contactId ? <Link href={`/contacts/${i.contactId}`}><strong>{i.label}</strong></Link> : <strong>{i.label}</strong>}
          <span className="small muted">{i.detail}</span>
        </div>
      ))}
      {total > items.length && <span className="small muted">and {total - items.length} more</span>}
    </div>
  );
}

export function TodaysFocus({ f }: { f: Focus }) {
  const none = !(f.overdueTotal || f.todayTotal || f.staleTotal || f.unansweredTotal || f.freshTotal);
  return (
    <div className="card ai">
      <h2>Today’s focus</h2>
      {none ? <div className="empty"><strong>You are all caught up.</strong>No overdue tasks, stalled deals or waiting replies.</div> : (
        <div className="focus">
          <Group title="Waiting on a reply from us" items={f.unanswered} total={f.unansweredTotal} tone="overdue" />
          <Group title="Overdue tasks" items={f.overdue} total={f.overdueTotal} tone="overdue" />
          <Group title="New leads nobody has contacted" items={f.fresh} total={f.freshTotal} tone="today" />
          <Group title="Due today" items={f.today} total={f.todayTotal} tone="active" />
          <Group title="Deals with no movement in 7 days" items={f.stale} total={f.staleTotal} tone="today" />
        </div>
      )}
    </div>
  );
}
