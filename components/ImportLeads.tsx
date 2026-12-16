"use client";
import { useActionState } from "react";
import { importLeads, type ImportState } from "@/lib/leads";

export function ImportLeads() {
  const [state, action, pending] = useActionState<ImportState, FormData>(importLeads, null);
  return (
    <form action={action} className="card" style={{ marginBottom: 14 }}>
      <h2>Import leads</h2>
      <p className="muted small" style={{ marginTop: 0 }}>Upload a CSV from Apollo, Clay or a sheet. New leads are created in GHL and here. People already in the CRM (same email) are tagged, never overwritten. Up to 300 per import.</p>
      {state?.error && <div className="notice err" role="alert">{state.error}</div>}
      {state?.ok && <div className="notice" role="status">{state.ok}</div>}
      <div className="form-grid">
        <div className="field"><label htmlFor="list">List name</label><input id="list" name="list" className="input" placeholder="Agencies Dec" required /></div>
        <div className="field"><label htmlFor="icp">ICP</label>
          <select id="icp" name="icp" className="select" defaultValue="auto">
            <option value="auto">Auto (agency words in company or title)</option><option value="agency">Agency</option><option value="smb">SMB</option>
          </select></div>
        <div className="field"><label htmlFor="file">CSV file</label><input id="file" name="file" type="file" accept=".csv,text/csv" className="input" /></div>
        <div className="field" style={{ gridColumn: "1 / -1" }}><label htmlFor="paste">Or paste rows (first row = headers)</label><textarea id="paste" name="paste" className="textarea" style={{ minHeight: 70 }} placeholder="First Name,Last Name,Email,Company&#10;Jo,Lee,jo@brightagency.com,Bright Agency" /></div>
      </div>
      <div className="row" style={{ marginTop: 12 }}><button className="btn btn-primary" disabled={pending}>{pending ? "Importing…" : "Import"}</button></div>
    </form>
  );
}
