import Link from 'next/link';

/** Marketing landing page. */
export default function LandingPage() {
  return (
    <main className="mx-auto max-w-4xl px-4 py-20">
      <h1 className="text-4xl font-bold">Free status pages your users can trust</h1>
      <p className="mt-4 text-lg text-slate-600">
        StatusDawg monitors your services, opens incidents with hysteresis (no
        crying wolf), and writes honest incident summaries from check data
        only — no invented root causes.
      </p>
      <ul className="mt-6 list-disc pl-6 text-slate-600">
        <li>Checks run continuously against any http(s) URL.</li>
        <li>AI summaries built strictly from check facts, guarded and verified.</li>
        <li>Email alerts to verified subscribers on incident open and resolve.</li>
      </ul>
      <div className="mt-8 flex gap-4">
        <Link href="/register" className="rounded bg-slate-900 px-5 py-2.5 font-semibold text-white">
          Create your status page
        </Link>
        <Link href="/login" className="rounded border border-slate-300 px-5 py-2.5 font-semibold">
          Log in
        </Link>
      </div>
    </main>
  );
}
