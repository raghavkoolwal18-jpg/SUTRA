// Which domains can take mail: deno run -A dev/mailserver-test.ts (DNS answers are faked here).
import { cannotTakeMail, freeVerifyEmail } from "../supabase/functions/_shared/verify.ts";
const zone: Record<string, unknown[]> = {
  "good.example/MX": [{ type: 15, data: "10 mx.good.example." }], "mx.good.example/A": [{ type: 1, data: "192.0.2.1" }],
  "dead.example/MX": [{ type: 15, data: "10 gone.dead.example." }],
  "half.example/MX": [{ type: 15, data: "10 gone.half.example." }, { type: 15, data: "20 mx6.half.example." }], "mx6.half.example/AAAA": [{ type: 28, data: "2001:db8::1" }],
  "null.example/MX": [{ type: 15, data: "0 ." }],
};
globalThis.fetch = ((u: string | URL | Request) => {
  const q = new URL(String(u)).searchParams;
  const name = q.get("name")!;
  if (name.includes("slow.example") && q.get("type") !== "MX") return Promise.resolve(new Response("", { status: 503 }));
  const Answer = name === "slow.example" ? [{ type: 15, data: "10 mx.slow.example." }] : zone[`${name}/${q.get("type")}`];
  return Promise.resolve(Response.json({ Status: 0, Answer }));
}) as typeof fetch;
let failed = 0;
for (const [domain, dead] of [["good", false], ["half", false], ["slow", false], ["dead", true], ["null", true], ["none", true]] as const) {
  const got = await cannotTakeMail(`a@${domain}.example`);
  const verdict = await freeVerifyEmail(`a@${domain}.example`);
  const ok = got === dead && verdict === (dead ? "invalid" : "ok");
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${domain}: ${dead ? "skipped" : "can be emailed"}`);
}
if (failed) Deno.exit(1);
console.log("All mail server checks passed");
