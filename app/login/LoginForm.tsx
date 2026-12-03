"use client";
import { useActionState } from "react";
import { signIn } from "./actions";

export function LoginForm() {
  const [state, action, pending] = useActionState(signIn, null as null | { error?: string; sent?: boolean });
  return (
    <form action={action} className="card">
      <div>
        <h2>Sign in</h2>
        <p className="muted" style={{ margin: "4px 0 0" }}>Use the email your team invited you with.</p>
      </div>
      {state?.error && <div className="notice err" role="alert">{state.error}</div>}
      {state?.sent && <div className="notice">Check your inbox for a sign-in link.</div>}
      <div className="field"><label htmlFor="email">Email</label><input id="email" name="email" type="email" required className="input" autoComplete="email" /></div>
      <div className="field"><label htmlFor="password">Password</label><input id="password" name="password" type="password" className="input" autoComplete="current-password" placeholder="Leave blank to get an email link" /></div>
      <button className="btn btn-primary" disabled={pending} style={{ justifyContent: "center" }}>{pending ? "Signing in…" : "Sign in"}</button>
    </form>
  );
}
