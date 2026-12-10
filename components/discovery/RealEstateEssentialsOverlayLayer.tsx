'use client';

import React, { useMemo } from 'react';
import { Marker } from '@vis.gl/react-google-maps';
import type { Listing } from '@/lib/types';

/**
 * v40r: Real Estate "Schools & Clinics" toolbox overlay — draws small classic
 * markers (no AdvancedMarkerElement / mapId) for nearby schools and healthcare
 * listings on top of property results.
 */
const SCHOOL_RE = /(school|college|academy|institute|university|education)/i;
const HEALTH_RE = /(hospital|clinic|pharmacy|medical|health|dental|nursing|chc|phc)/i;

type EssentialKind = 'school' | 'health';

function classify(listing: Listing): EssentialKind | null {
  const s = (listing.vertical_summary || {}) as Record<string, unknown>;
  const dept = String(s.department_type || '').toLowerCase();
  const text = `${listing.category || ''} ${listing.subcategory || ''} ${listing.title || ''}`;
  if (dept.includes('education') || dept === 'school' || SCHOOL_RE.test(text)) return 'school';
  if (dept.includes('medical') || dept === 'hospital' || HEALTH_RE.test(text)) return 'health';
  return null;
}

function buildIcon(kind: EssentialKind): string {
  const fill = kind === 'school' ? '#2563eb' : '#e11d48';
  const glyph =
    kind === 'school'
      ? '<path d="M12 6 4 10l8 4 8-4-8-4Zm-5 6v3c0 1.5 2.2 2.8 5 2.8s5-1.3 5-2.8v-3l-5 2.5L7 12Z" fill="#fff"/>'
      : '<path d="M10.5 6h3v4.5H18v3h-4.5V18h-3v-4.5H6v-3h4.5V6Z" fill="#fff"/>';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="${fill}" stroke="#fff" stroke-width="2"/>${glyph}</svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

export interface RealEstateEssentialsOverlayLayerProps {
  listings: Listing[];
  enabled: boolean;
  onSelectListing?: (listingId: string) => void;
}

export function RealEstateEssentialsOverlayLayer({
  listings,
  enabled,
  onSelectListing,
}: RealEstateEssentialsOverlayLayerProps) {
  const entries = useMemo(() => {
    if (!enabled) return [];
    const out: Array<{ listing: Listing; kind: EssentialKind }> = [];
    for (const listing of listings) {
      if (listing.listing_vertical === 'real_estate') continue;
      const c = listing.coordinates;
      if (!c || !Number.isFinite(c.lat) || !Number.isFinite(c.lng)) continue;
      const kind = classify(listing);
      if (kind) out.push({ listing, kind });
      if (out.length >= 120) break;
    }
    return out;
  }, [listings, enabled]);

  if (entries.length === 0) return null;

  return (
    <>
      {entries.map(({ listing, kind }) => {
        const url = buildIcon(kind);
        const icon =
          typeof google !== 'undefined' && google.maps?.Size && google.maps?.Point
            ? {
                url,
                scaledSize: new google.maps.Size(26, 26),
                anchor: new google.maps.Point(13, 13),
              }
            : url;
        return (
          <Marker
            key={`re-essential-${listing.id}`}
            position={listing.coordinates}
            zIndex={380}
            icon={icon}
            title={`${kind === 'school' ? 'School' : 'Healthcare'}: ${listing.title}`}
            onClick={onSelectListing ? () => onSelectListing(listing.id) : undefined}
          />
        );
      })}
    </>
  );
}

export default RealEstateEssentialsOverlayLayer;
