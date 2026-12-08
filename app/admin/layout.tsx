import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'BFit Admin', robots: { index: false, follow: false } };

export default function AdminRoot({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
