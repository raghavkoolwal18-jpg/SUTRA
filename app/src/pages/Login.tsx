import { useState } from "react";
import { supabase } from "../lib/supabase";
import { Button, Input } from "../components/ui";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <form className="w-full max-w-sm" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        setBusy(false);
        if (error) setError(error.message === "Invalid login credentials" ? "Wrong email or password." : error.message);
      }}>
        <div className="mb-8 text-center">
          <div className="font-serif text-5xl tracking-[0.3em] text-maroon">SUTRA</div>
          <div className="mt-2 text-xs uppercase tracking-[0.25em] text-muted">B2B Command Center</div>
        </div>
        <div className="space-y-3">
          <Input type="email" autoComplete="username" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <Input type="password" autoComplete="current-password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          {error && <div className="text-sm text-bad">{error}</div>}
          <Button variant="primary" size="lg" className="w-full" loading={busy} type="submit">Sign in</Button>
        </div>
        <p className="mt-6 text-center text-xs text-muted">Private app. Only the owner's account can sign in.</p>
      </form>
    </div>
  );
}
