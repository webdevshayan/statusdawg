'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { errorMessageFromResponse, GENERIC_ERROR_MESSAGE } from '@/lib/http/errorMessage';

/** Shared client form for /login and /register (posts to the auth API). */
export default function AuthForm({ mode }: { mode: 'login' | 'register' }) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/auth/${mode}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      if (!res.ok) {
        // Safe parse: works for JSON envelopes, empty bodies and HTML pages.
        setError(await errorMessageFromResponse(res));
        return;
      }
      router.push('/dashboard');
    } catch {
      // fetch itself throws on network failure — surface it, never crash.
      setError(GENERIC_ERROR_MESSAGE);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mx-auto mt-16 max-w-sm space-y-4">
      <h1 className="text-2xl font-bold">{mode === 'login' ? 'Log in' : 'Create account'}</h1>
      {error && <p className="rounded bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      <input
        type="email"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="you@example.com"
        className="w-full rounded border border-slate-300 p-2"
      />
      <input
        type="password"
        required
        minLength={mode === 'register' ? 8 : 1}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        placeholder={mode === 'register' ? 'Password (min 8 chars)' : 'Password'}
        className="w-full rounded border border-slate-300 p-2"
      />
      <button
        type="submit"
        disabled={busy}
        className="w-full rounded bg-slate-900 p-2 font-semibold text-white disabled:opacity-50"
      >
        {busy ? 'Working…' : mode === 'login' ? 'Log in' : 'Create account'}
      </button>
    </form>
  );
}
