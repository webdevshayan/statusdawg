'use client';

import { useRouter } from 'next/navigation';

/** Clears the session cookie (POST /api/auth/logout) then exits. */
export default function LogoutButton() {
  const router = useRouter();

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
  }

  return (
    <button onClick={logout} className="rounded border border-slate-300 px-3 py-1.5 text-sm">
      Log out
    </button>
  );
}
