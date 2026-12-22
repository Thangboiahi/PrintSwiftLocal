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
        url: '/api/og/share?title=Civic%20%26%20Emergency%20Directory&subtitle=Hospitals%2C%20Police%2C%20Govt%20Offices%2C%20Checklists%20%26%20Helplines&badge=Official%20Civic%20%C2%B7%20Zero%20Ads&url=/civic',
        width: 1200,
        height: 630,
        alt: 'DD oodle Public, Govt & Schools Directory',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Public, Govt & Schools Directory | DD oodle',
    description:
      'Access verified hospitals, emergency helplines, police & fire stations, government offices, schools & colleges, utilities, banks, transport stands, and document checklists in your hub.',
    images: [
      '/api/og/share?title=Civic%20%26%20Emergency%20Directory&subtitle=Hospitals%2C%20Police%2C%20Govt%20Offices%2C%20Checklists%20%26%20Helplines&badge=Official%20Civic%20%C2%B7%20Zero%20Ads&url=/civic',
    ],
  },
};

export default function CivicDirectoryPage() {
  return <CivicDirectoryPageClient />;
}
