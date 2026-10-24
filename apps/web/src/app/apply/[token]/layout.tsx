import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'Vakansiyalar — anketa',
  robots: { index: false, follow: false },
};

export default function ApplyLayout({ children }: { children: ReactNode }) {
  return children;
}
