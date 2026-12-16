import React from 'react';
import type { Metadata } from 'next';
import {
  UnifiedBookingsHub,
  type BookingsHubTab,
} from '@/components/bookings/UnifiedBookingsHub';
import type { BookingsViewMode } from '@/components/bookings/bookings-schedule-types';

export const metadata: Metadata = {
  title: 'Scheduled Bookings Hub — DD oodle',
  description:
    'Book inter-hub buses, Bolero/Sumo seats, turfs, stays, upcoming events, and tables with live hourly, week, and month schedules.',
  openGraph: {
    title: 'Scheduled Bookings Hub — DD oodle',
    description:
      'Book inter-hub buses, Bolero/Sumo seats, turfs, stays, upcoming events, and tables with live hourly, week, and month schedules.',
    type: 'website',
    url: '/bookings',
    siteName: 'DD oodle',
    images: [
      {
        url: '/icons/icon-512x512.png',
        width: 512,
        height: 512,
        alt: 'DD oodle Scheduled Bookings Hub',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Scheduled Bookings Hub — DD oodle',
    description:
      'Book inter-hub buses, Bolero/Sumo seats, turfs, stays, upcoming events, and tables with live hourly, week, and month schedules.',
    images: ['/icons/icon-512x512.png'],
  },
};

interface BookingsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function readSingleParam(
  raw: string | string[] | undefined
): string | undefined {
  if (Array.isArray(raw)) return raw[0];
  return typeof raw === 'string' ? raw : undefined;
}

export default async function BookingsPage({ searchParams }: BookingsPageProps) {
  const params = await searchParams;
  const rawTab = readSingleParam(params?.tab)?.trim().toLowerCase();
  const initialTab: BookingsHubTab =
    rawTab === 'turfs' || rawTab === 'turf' || rawTab === 'sports' || rawTab === 'turfs_venues'
      ? 'turfs'
      : rawTab === 'halls' || rawTab === 'hall' || rawTab === 'venues' || rawTab === 'venue'
        ? 'halls'
        : rawTab === 'travel' ||
            rawTab === 'bus_vehicles' ||
            rawTab === 'buses' ||
            rawTab === 'bus' ||
            rawTab === 'intercity'
          ? 'travel'
          : rawTab === 'vehicles'
            ? 'vehicles'
            : rawTab === 'my_tickets' ||
                rawTab === 'passes' ||
                rawTab === 'tickets'
              ? 'my_tickets'
              : rawTab === 'stays' || rawTab === 'events' || rawTab === 'tables'
                ? rawTab
                : 'all';

  const rawView = readSingleParam(params?.view)?.trim().toLowerCase();
  const initialView: BookingsViewMode =
    rawView === 'hourly' ||
    rawView === 'week' ||
    rawView === 'month' ||
    rawView === 'list'
      ? rawView
      : 'list';

  const initialQuery = readSingleParam(params?.q)?.trim() || '';
  const initialType = readSingleParam(params?.type)?.trim().toLowerCase() || 'all';

  return (
    <UnifiedBookingsHub
      initialTab={initialTab}
      initialView={initialView}
      initialQuery={initialQuery}
      initialType={initialType}
    />
  );
}
