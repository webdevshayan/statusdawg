'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

/** Delete a status page (DELETE /api/pages/{id}) with confirm step. */
export default function PageActions({ pageId }: { pageId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  async function remove() {
    setBusy(true);
    try {
      const res = await fetch(`/api/pages/${pageId}`, { method: 'DELETE' });
      if (res.ok) router.refresh();
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  if (!confirming) {
    return (
      <button onClick={() => setConfirming(true)} className="text-sm text-red-600">
        Delete page
      </button>
    );
  }
  return (
    <span className="flex items-center gap-2 text-sm">
      <button onClick={remove} disabled={busy} className="rounded bg-red-600 px-3 py-1 text-white disabled:opacity-50">
        {busy ? 'Deleting…' : 'Confirm delete'}
      </button>
      <button onClick={() => setConfirming(false)} className="text-slate-500">Cancel</button>
    </span>
  );
}
