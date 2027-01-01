import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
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
