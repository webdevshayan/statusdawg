'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { errorMessageFromResponse, GENERIC_ERROR_MESSAGE } from '@/lib/http/errorMessage';

/** Add a monitored component (POST /api/pages/{id}/components). */
export default function ComponentCreateForm({ pageId }: { pageId: string }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [checkUrl, setCheckUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/pages/${pageId}/components`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, check_url: checkUrl }),
      });
      if (!res.ok) {
        // Safe parse: works for JSON envelopes, empty bodies and HTML pages.
        setError(await errorMessageFromResponse(res));
        return;
      }
      setName('');
      setCheckUrl('');
      router.refresh();
    } catch {
      // fetch itself throws on network failure — surface it, never crash.
      setError(GENERIC_ERROR_MESSAGE);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-4 border-t border-slate-100 pt-4">
      <p className="text-sm font-medium text-slate-600">Add component</p>
      {error && <p className="mt-2 rounded bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      <div className="mt-2 flex flex-wrap gap-3">
        <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80}
          placeholder="Component name (e.g. API)" className="rounded border border-slate-300 p-2 text-sm" />
        <input value={checkUrl} onChange={(e) => setCheckUrl(e.target.value)} required type="url"
          placeholder="https://api.example.com/health" className="w-72 rounded border border-slate-300 p-2 text-sm" />
        <button type="submit" disabled={busy} className="rounded bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {busy ? 'Adding…' : 'Add component'}
        </button>
      </div>
    </form>
  );
}
