import { Wordmark } from "@/components/Wordmark";
import { brand } from "@/lib/brand";
import { LoginForm } from "./LoginForm";

export default function LoginPage() {
  return (
    <div className="auth">
      <section className="auth-brand">
        <Wordmark />
        <h1>Every lead, deal and conversation.<span>One place.</span></h1>
        <div className="foot">{brand.domain}</div>
      </section>
      <section className="auth-form"><LoginForm /></section>
    </div>
  );
}
