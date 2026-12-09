import React from 'react';
import type { Metadata } from 'next';
import { CivicDirectoryPageClient } from '@/components/verticals/civic/CivicDirectoryPageClient';

export const metadata: Metadata = {
  title: 'Public, Govt & Schools Directory | DD oodle',
  description:
    'Access verified hospitals, emergency helplines, police & fire stations, government offices, schools & colleges, utilities, banks, transport stands, and document checklists in your hub.',
  openGraph: {
    title: 'Public, Govt & Schools Directory | DD oodle',
    description:
      'Access verified hospitals, emergency helplines, police & fire stations, government offices, schools & colleges, utilities, banks, transport stands, and document checklists in your hub.',
    type: 'website',
    url: '/civic',
    siteName: 'DD oodle',
    images: [
      {
        url: '/icons/icon-512x512.png',
        width: 512,
        height: 512,
        alt: 'DD oodle Public, Govt & Schools Directory',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Public, Govt & Schools Directory | DD oodle',
    description:
      'Access verified hospitals, emergency helplines, police & fire stations, government offices, schools & colleges, utilities, banks, transport stands, and document checklists in your hub.',
    images: ['/icons/icon-512x512.png'],
  },
};

export default function CivicDirectoryPage() {
  return <CivicDirectoryPageClient />;
}
