import { useState } from "react";
import { Eye, EyeOff, Lock } from "lucide-react";
import { supabase } from "../lib/supabase";
import { Button, Field, IconButton, Input, Notice, cx } from "../components/ui";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <div className="flex min-h-dvh flex-col bg-garnet lg:grid lg:grid-cols-[1.15fr_1fr]">
      <div className="relative flex min-h-64 flex-1 flex-col items-center justify-center overflow-hidden px-6 py-10 text-center safe-top lg:min-h-dvh">
        <Rosette className="absolute left-1/2 top-1/2 size-[540px] -translate-x-1/2 -translate-y-1/2 text-champagne/20 lg:size-[820px]" />
        <div className="relative">
          <h1 className="-mr-[0.24em] font-serif text-[56px] font-medium leading-none tracking-[0.24em] text-champagne lg:text-[88px]">SUTRA</h1>
          <p className="mt-4 text-[15px] text-white/75 lg:mt-6 lg:text-lg">925 silver jewellery, handmade in Jaipur</p>
        </div>
      </div>

      <div className="rounded-t-3xl bg-ivory px-6 pb-8 pt-8 animate-rise lg:flex lg:items-center lg:justify-center lg:rounded-none lg:p-12">
        <form className="mx-auto w-full max-w-sm" onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
          setBusy(false);
          if (error) setError(error.message === "Invalid login credentials" ? "Wrong email or password." : error.message);
        }}>
          <h2 className="text-2xl font-semibold tracking-tight lg:text-[28px]">Sign in</h2>
          <p className="mt-1 text-sm text-muted">Your wholesale command center</p>
          <div className="mt-6 space-y-4">
            <Field label="Email">
              <Input type="email" autoComplete="username" className="h-12 lg:h-12" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </Field>
            <div className="relative">
              <Field label="Password">
                <Input type={show ? "text" : "password"} autoComplete="current-password" className="h-12 pr-12 lg:h-12" value={password} onChange={(e) => setPassword(e.target.value)} required />
              </Field>
              <IconButton label={show ? "Hide password" : "Show password"} onClick={() => setShow(!show)} className="absolute bottom-1 right-1">
                {show ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
              </IconButton>
            </div>
            {error && <div role="alert"><Notice tone="bad">{error}</Notice></div>}
            <Button variant="primary" size="lg" className="w-full" loading={busy} type="submit">Sign in</Button>
          </div>
          <p className="mt-6 flex items-start justify-center gap-1.5 text-[13px] text-muted safe-bottom"><Lock className="mt-0.5 size-3.5 shrink-0" />Private app. Only the owner's account can sign in.</p>
        </form>
      </div>
    </div>
  );
}

/** Fine line drawing of a round pendant: rings of petals and set stones. */
function Rosette({ className }: { className?: string }) {
  const ring = (n: number, draw: (i: number) => React.ReactNode) =>
    Array.from({ length: n }, (_, i) => <g key={i} transform={`rotate(${(360 * i) / n} 200 200)`}>{draw(i)}</g>);
  return (
    <svg viewBox="0 0 400 400" fill="none" stroke="currentColor" strokeWidth="0.8" className={cx("pointer-events-none", className)} aria-hidden="true">
      {[116, 120, 168, 187, 191].map((r) => <circle key={r} cx="200" cy="200" r={r} />)}
      {ring(24, () => <><path d="M200 34c15 15 15 31 0 46c-15-15-15-31 0-46Z" /><path d="M200 45c7 8 7 17 0 25c-7-8-7-17 0-25Z" /></>)}
      {ring(24, () => <g transform="rotate(7.5 200 200)"><circle cx="200" cy="42" r="3" /><path d="M200 50c4 8 4 18 0 30c-4-12-4-22 0-30Z" /></g>)}
      {ring(72, () => <circle cx="200" cy="22.5" r="2.4" />)}
      {ring(48, () => <circle cx="200" cy="6" r="3" />)}
    </svg>
  );
}
