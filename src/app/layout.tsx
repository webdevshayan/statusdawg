import type { Metadata } from 'next';
import { siteUrl } from '@/lib/site';
import './globals.css';

export const metadata: Metadata = {
  // Base for every absolute metadata URL Next generates (QA HIGH-SEO);
  // per-page canonicals are set on the landing and status pages.
  metadataBase: new URL(siteUrl()),
  title: 'StatusDawg — free status pages with AI incident summaries',
  description:
    'Free status pages: uptime checks, AI-written incident summaries, subscriber alerts.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">{children}</body>
    </html>
  );
}
