'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { errorMessageFromResponse, GENERIC_ERROR_MESSAGE } from '@/lib/http/errorMessage';

/** Create a status page (POST /api/pages). */
export default function PageCreateForm() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/pages', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, slug }),
      });
      if (!res.ok) {
        // Safe parse: works for JSON envelopes, empty bodies and HTML pages.
        setError(await errorMessageFromResponse(res));
        return;
      }
      setName('');
      setSlug('');
      router.refresh();
    } catch {
      // fetch itself throws on network failure — surface it, never crash.
      setError(GENERIC_ERROR_MESSAGE);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="rounded-lg border border-slate-200 bg-white p-5">
      <h2 className="font-semibold">New status page</h2>
      {error && <p className="mt-2 rounded bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      <div className="mt-3 flex flex-wrap gap-3">
        <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80}
          placeholder="Page name (e.g. Acme)" className="rounded border border-slate-300 p-2" />
        <input value={slug} onChange={(e) => setSlug(e.target.value)} required
          placeholder="slug (e.g. acme)" className="rounded border border-slate-300 p-2" />
        <button type="submit" disabled={busy} className="rounded bg-slate-900 px-4 py-2 font-semibold text-white disabled:opacity-50">
          {busy ? 'Creating…' : 'Create page'}
        </button>
      </div>
    </form>
  );
}
