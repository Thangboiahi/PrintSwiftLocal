'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Ambulance,
  Clock,
  Flame,
  HeartPulse,
  Landmark,
  MapPin,
  Phone,
  PhoneCall,
  RefreshCw,
  Search,
  ShieldAlert,
  WifiOff,
  X,
} from 'lucide-react';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { ExploreListSkeleton } from '@/components/shared/Skeletons';
import { LocalityTreeSelect } from '@/components/ui/LocalityTreeSelect';
import { CivicMapCard } from '@/components/verticals/civic/CivicMapCard';
import { CivicSummaryModal } from '@/components/verticals/civic/CivicSummaryModal';
import {
  formatLocalityBreadcrumb,
  matchesLocalityFilter,
  matchesLocalityKeyword,
} from '@/lib/geography/localityTree';
import { useSavedInterests } from '@/lib/hooks/useSavedInterests';
import { CIVIC_DEPARTMENT_PIN_THEME } from '@/lib/map/category-pin-icons';
import {
  formatOfflineSyncTime,
  loadCivicEmergencyCache,
  saveCivicEmergencyCache,
  type OfflineCivicRecord,
} from '@/lib/offline/pwa-store';
import { useAppStore } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import type { Listing } from '@/lib/types';
import {
  CANONICAL_CIVIC_DEPARTMENT_KEYS,
  normalizeCivicDepartmentKey,
  resolveCanonicalCivicDepartmentKey,
  type CanonicalCivicDepartmentKey,
  type CivicDepartmentType,
  type ListingCivicProfile,
} from '@/lib/verticals/types';

type CivicFilterKey = 'all' | CanonicalCivicDepartmentKey;

interface CivicDirectoryEntry {
  listing: Listing;
  profile: ListingCivicProfile | null;
}

const EMERGENCY_QUICK_DIALS = [
  { label: '112 Emergency', dial: '112', icon: PhoneCall, urgent: true },
  { label: '100 Police', dial: '100', icon: ShieldAlert, urgent: false },
  { label: '101 Fire', dial: '101', icon: Flame, urgent: false },
  { label: '108 Ambulance', dial: '108', icon: Ambulance, urgent: false },
] as const;

const QUERY_CATEGORY_ALIASES: Record<string, CanonicalCivicDepartmentKey> = {
  emergency_medical: 'emergency_medical',
  hospitals_emergency: 'emergency_medical',
  police_fire: 'police_fire',
  government_office: 'government_office',
  government_offices: 'government_office',
  education_public: 'education_public',
  public_education: 'education_public',
  schools_colleges: 'education_public',
  utility_power_water: 'utility_power_water',
  power_water_utilities: 'utility_power_water',
  public_transport_hub: 'public_transport_hub',
  public_transport: 'public_transport_hub',
  public_transport_stands: 'public_transport_hub',
  bank_post: 'bank_post',
  banks_post_offices: 'bank_post',
  religious_worship: 'religious_worship',
  churches_places_of_worship: 'religious_worship',
  church: 'religious_worship',
  worship: 'religious_worship',
  community_hall: 'community_hall',
  community_halls_grounds: 'community_hall',
  community_religious: 'community_hall',
  community: 'community_hall',
  community_institutions: 'community_hall',
};

function resolveEntryDepartmentKey(
  entry: CivicDirectoryEntry
): CanonicalCivicDepartmentKey {
  return resolveCanonicalCivicDepartmentKey(
    entry.profile?.department_type ??
      entry.listing.vertical_summary?.department_type,
    (entry.listing.vertical_summary || null) as Record<string, unknown> | null,
    entry.listing.subcategory,
    entry.listing.title
  );
}

function mapCivicRowToListing(
  row: Record<string, unknown>,
  profile: ListingCivicProfile
): Listing {
  const lat = Number(row.lat ?? 24.333);
  const lng = Number(row.lng ?? 93.679);
  const primaryHelpline = profile.helplines?.[0];
  const existingSummary =
    row.vertical_summary &&
    typeof row.vertical_summary === 'object' &&
    !Array.isArray(row.vertical_summary)
      ? (row.vertical_summary as Record<string, unknown>)
      : {};
  const subcategory = String(
    row.subcategory || profile.department_type || 'Civic'
  );
  const canonicalKey = resolveCanonicalCivicDepartmentKey(
    profile.department_type,
    existingSummary,
    subcategory,
    typeof row.title === 'string' ? row.title : null
  );
  const resolvedPhone = String(
    row.contact_phone || row.phone || primaryHelpline?.phone || ''
  );

  return {
    id: String(row.id || ''),
    hub_id: typeof row.hub_id === 'string' ? row.hub_id : profile.hub_id,
    title: String(row.title || 'Public Service'),
    category: 'public_place',
    category_id:
      typeof row.category_id === 'string' ? row.category_id : undefined,
    listing_vertical: 'public_civic',
    is_civic_record: true,
    subcategory,
    status: 'published',
    locality: String(row.locality || 'Central'),
    locality_id:
      typeof row.locality_id === 'string' ? row.locality_id : undefined,
    address: String(row.address || row.locality || ''),
    coordinates: {
      lat: Number.isFinite(lat) ? lat : 24.333,
      lng: Number.isFinite(lng) ? lng : 93.679,
    },
    shortDescription: String(row.short_description || row.description || ''),
    description: String(row.description || row.short_description || ''),
    verificationStatus:
      row.verified || profile.last_verified_at
        ? 'verified_demo'
        : 'pending_review',
    contactPhone: resolvedPhone,
    contactEmail: '',
    ownerId: String(row.owner_id || ''),
    ownerName: String(row.owner_name || 'Public Authority'),
    assignedStaffIds: [],
    coverImage: String(row.cover_image || ''),
    galleryImages: Array.isArray(row.gallery)
      ? (row.gallery as string[]).filter(Boolean)
      : [],
    rating: 0,
    reviewCount: 0,
    viewsCount: 0,
    mapImpressionsCount: 0,
    detailVisitsCount: 0,
    followsCount: 0,
    enquiriesCount: 0,
    directionClicksCount: 0,
    versionHistory: [],
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString()),
    vertical_summary: {
      ...existingSummary,
      department_type: profile.department_type,
      civic_department_key: canonicalKey,
      is_24x7: profile.is_24x7,
      office_hours_text: profile.office_hours_text,
      primary_phone:
        resolvedPhone ||
        (typeof existingSummary.primary_phone === 'string'
          ? existingSummary.primary_phone
          : null),
      primary_helpline_label: primaryHelpline?.label ?? null,
      primary_helpline_phone: primaryHelpline?.phone ?? null,
      helpline_count: Array.isArray(profile.helplines)
        ? profile.helplines.length
        : Number(existingSummary.helpline_count || 0),
      checklist_count: Array.isArray(profile.document_checklists)
        ? profile.document_checklists.length
        : Number(existingSummary.checklist_count || 0),
      live_civic_alert: profile.live_civic_alert,
      last_verified_at: profile.last_verified_at,
    },
  };
}

function hydrateOfflineCivicRecords(
  items: OfflineCivicRecord[],
  fallbackHubId: string
): CivicDirectoryEntry[] {
  return items.map((rec) => {
    const canonicalDept = normalizeCivicDepartmentKey(rec.department_type);
    const profile: ListingCivicProfile = {
      listing_id: rec.id,
      hub_id: rec.hub_id || fallbackHubId || 'churachandpur',
      department_type: (rec.department_type ||
        'government_office') as CivicDepartmentType,
      is_24x7: Boolean(rec.is_24x7),
      office_hours_text: rec.office_hours_text,
      helplines: (rec.helplines || []).map((h) => ({
        label: h.label,
        phone: h.phone,
        is_emergency: Boolean(h.is_emergency ?? rec.is_24x7),
      })),
      document_checklists: [],
      important_notes: null,
      live_civic_alert: rec.live_civic_alert,
      live_civic_alert_expires_at: null,
      official_website: null,
      show_nearby_print_helper: false,
      last_verified_at: null,
      last_verified_by: null,
    };

    const listing = mapCivicRowToListing(
      {
        id: rec.id,
        hub_id: profile.hub_id,
        title: rec.title,
        locality: rec.locality,
        address: rec.address,
        lat: rec.lat,
        lng: rec.lng,
        short_description: rec.short_description,
        description: rec.short_description,
        contact_phone: rec.contact_phone,
        verified: true,
        vertical_summary: {
          civic_department_key: canonicalDept,
        },
      },
      profile
    );

    return { listing, profile };
  });
}

export function CivicDirectoryPageClient() {
  const router = useRouter();
  const { activeHub, hubLocalities } = useAppConfig();
  const activeHubId = activeHub?.id || '';
  const activeHubName = activeHub?.name || 'Churachandpur';
  const activeHubSlug = activeHub?.slug || 'churachandpur';

  const { listings: storeListings } = useAppStore();
  const { isSaved, toggleSave } = useSavedInterests();

  const [entries, setEntries] = useState<CivicDirectoryEntry[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [isServingOfflineCache, setIsServingOfflineCache] =
    useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [departmentFilter, setDepartmentFilter] =
    useState<CivicFilterKey>('all');
  const [selectedLocality, setSelectedLocality] = useState<string>('all');
  const [only24x7, setOnly24x7] = useState<boolean>(false);
  const [selectedEntry, setSelectedEntry] =
    useState<CivicDirectoryEntry | null>(null);

  const loadCivicDirectory = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    const tryLoadOfflineCache = async (): Promise<boolean> => {
      const cached = await loadCivicEmergencyCache();
      if (cached && cached.items.length > 0) {
        setEntries(
          hydrateOfflineCivicRecords(cached.items, activeHubId || activeHubSlug)
        );
        setLastSyncedAt(cached.syncedAt);
        setIsServingOfflineCache(true);
        return true;
      }
      return false;
    };

    try {
      const localFallback = (): CivicDirectoryEntry[] =>
        storeListings
          .filter(
            (l) =>
              (l.listing_vertical === 'public_civic' ||
                l.is_civic_record ||
                l.category === 'public_place') &&
              (!activeHubId ||
                activeHubId.startsWith('fallback-') ||
                !l.hub_id ||
                l.hub_id === activeHubId)
          )
          .map((listing) => ({ listing, profile: null }));

      if (typeof window !== 'undefined' && window.navigator.onLine === false) {
        const hit = await tryLoadOfflineCache();
        if (!hit) {
          setEntries(localFallback());
          setIsServingOfflineCache(true);
        }
        return;
      }

      if (!isSupabaseConfigured()) {
        setEntries(localFallback());
        setIsServingOfflineCache(false);
        return;
      }

      let query = supabase
        .from('listing_civic_profiles')
        .select('*, listings!inner(*)')
        .order('is_24x7', { ascending: false });

      if (activeHubId && !activeHubId.startsWith('fallback-')) {
        query = query.eq('listings.hub_id', activeHubId);
      }

      const { data, error } = await query;

      if (error) {
        const cachedHit = await tryLoadOfflineCache();
        if (cachedHit) return;
        const fallback = localFallback();
        setEntries(fallback);
        if (fallback.length === 0) {
          setErrorMessage(error.message || 'Could not load public directory.');
        }
        return;
      }

      const mapped: CivicDirectoryEntry[] = [];
      for (const raw of (data || []) as Array<Record<string, unknown>>) {
        const listingJoin = Array.isArray(raw.listings)
          ? (raw.listings[0] as Record<string, unknown> | undefined)
          : (raw.listings as Record<string, unknown> | undefined);
        if (!listingJoin) continue;
        const lifecycle = String(listingJoin.lifecycle_status || 'active');
        if (lifecycle !== 'active') continue;

        const profile: ListingCivicProfile = {
          listing_id: String(raw.listing_id || listingJoin.id || ''),
          hub_id: String(raw.hub_id || listingJoin.hub_id || activeHubId || ''),
          department_type: String(
            raw.department_type || 'government_office'
          ) as CivicDepartmentType,
          is_24x7: Boolean(raw.is_24x7),
          office_hours_text:
            typeof raw.office_hours_text === 'string'
              ? raw.office_hours_text
              : null,
          helplines: Array.isArray(raw.helplines)
            ? (raw.helplines as ListingCivicProfile['helplines'])
            : [],
          document_checklists: Array.isArray(raw.document_checklists)
            ? (raw.document_checklists as ListingCivicProfile['document_checklists'])
            : [],
          important_notes:
            typeof raw.important_notes === 'string'
              ? raw.important_notes
              : null,
          live_civic_alert:
            typeof raw.live_civic_alert === 'string'
              ? raw.live_civic_alert
              : null,
          live_civic_alert_expires_at:
            typeof raw.live_civic_alert_expires_at === 'string'
              ? raw.live_civic_alert_expires_at
              : null,
          official_website:
            typeof raw.official_website === 'string'
              ? raw.official_website
              : null,
          show_nearby_print_helper: Boolean(raw.show_nearby_print_helper),
          last_verified_at:
            typeof raw.last_verified_at === 'string'
              ? raw.last_verified_at
              : null,
          last_verified_by:
            typeof raw.last_verified_by === 'string'
              ? raw.last_verified_by
              : null,
        };

        mapped.push({
          listing: mapCivicRowToListing(listingJoin, profile),
          profile,
        });
      }

      setEntries(mapped);
      setIsServingOfflineCache(false);

      // Persist verified emergency & public helplines to IndexedDB for offline fallback
      const offlineItems: OfflineCivicRecord[] = mapped.map(
        ({ listing, profile }) => ({
          id: listing.id,
          hub_id: listing.hub_id || activeHubId || activeHubSlug,
          title: listing.title,
          locality: listing.locality,
          address: listing.address,
          department_type: resolveCanonicalCivicDepartmentKey(
            profile?.department_type,
            (listing.vertical_summary || null) as Record<string, unknown> | null,
            listing.subcategory
          ),
          is_24x7: Boolean(profile?.is_24x7),
          office_hours_text: profile?.office_hours_text ?? null,
          contact_phone: listing.contactPhone || '',
          short_description: listing.shortDescription || '',
          helplines: (profile?.helplines || []).map((h) => ({
            label: h.label,
            phone: h.phone,
            is_emergency: Boolean(h.is_emergency ?? profile?.is_24x7),
          })),
          live_civic_alert: profile?.live_civic_alert ?? null,
          lat: listing.coordinates.lat,
          lng: listing.coordinates.lng,
        })
      );

      if (offlineItems.length > 0) {
        const syncedIso = await saveCivicEmergencyCache({
          hubId: activeHubId || activeHubSlug,
          hubName: activeHubName,
          items: offlineItems,
        });
        if (syncedIso) {
          setLastSyncedAt(syncedIso);
        }
      }
    } catch (err) {
      const cachedHit = await tryLoadOfflineCache();
      if (!cachedHit) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Failed to load public directory.'
        );
      }
    } finally {
      setIsLoading(false);
    }
  }, [activeHubId, activeHubName, activeHubSlug, storeListings]);

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void loadCivicDirectory();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [loadCivicDirectory]);

  // Hydrate ?category=, ?open247=, ?q=, ?locality= query params on mount
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      const params = new URLSearchParams(window.location.search);
      const cat = params.get('category')?.trim().toLowerCase();
      if (cat === 'all') {
        setDepartmentFilter('all');
      } else if (cat && QUERY_CATEGORY_ALIASES[cat]) {
        setDepartmentFilter(QUERY_CATEGORY_ALIASES[cat]);
      }
      const open247 = params.get('open247')?.trim().toLowerCase();
      if (open247 === '1' || open247 === 'true') {
        setOnly24x7(true);
      }
      const q = params.get('q')?.trim();
      if (q) {
        setSearchQuery(q);
      }
      const loc = params.get('locality')?.trim();
      if (loc) {
        setSelectedLocality(loc);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const departmentCounts = useMemo(() => {
    const counts = new Map<CanonicalCivicDepartmentKey, number>();
    for (const key of CANONICAL_CIVIC_DEPARTMENT_KEYS) {
      counts.set(key, 0);
    }
    for (const entry of entries) {
      const deptKey = resolveEntryDepartmentKey(entry);
      counts.set(deptKey, (counts.get(deptKey) || 0) + 1);
    }
    return counts;
  }, [entries]);

  const topHospitalQuickDial = useMemo(() => {
    let bestEntry: CivicDirectoryEntry | null = null;
    let bestPhone = '';
    let bestClean = '';
    for (const candidate of entries) {
      if (resolveEntryDepartmentKey(candidate) !== 'emergency_medical') {
        continue;
      }
      const phone =
        candidate.profile?.helplines?.[0]?.phone ||
        candidate.listing.contactPhone ||
        String(candidate.listing.vertical_summary?.primary_phone || '');
      const clean = phone.replace(/[^+\d]/g, '');
      if (clean.length < 3) continue;
      const is24 = Boolean(
        candidate.profile?.is_24x7 ??
          candidate.listing.vertical_summary?.is_24x7
      );
      if (!bestEntry || is24) {
        bestEntry = candidate;
        bestPhone = phone;
        bestClean = clean;
        if (is24) break;
      }
    }
    if (!bestEntry) return null;
    return {
      entry: bestEntry,
      phone: bestPhone,
      dialHref: `tel:${bestClean}`,
    };
  }, [entries]);

  // Pinned active live_civic_alert banners in this hub
  const activeAlerts = useMemo(
    () =>
      entries.filter((entry) => {
        const rawAlert =
          entry.profile?.live_civic_alert ??
          entry.listing.vertical_summary?.live_civic_alert;
        const alertText = typeof rawAlert === 'string' ? rawAlert : '';
        return alertText.trim().length > 0;
      }),
    [entries]
  );

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entries.filter((entry) => {
      const { listing, profile } = entry;
      const deptKey = resolveEntryDepartmentKey(entry);
      const is24x7 = Boolean(
        profile?.is_24x7 ?? listing.vertical_summary?.is_24x7
      );

      if (departmentFilter !== 'all' && deptKey !== departmentFilter) {
        return false;
      }

      if (only24x7 && !is24x7) {
        return false;
      }

      if (
        selectedLocality !== 'all' &&
        !matchesLocalityFilter(
          {
            locality_id: listing.locality_id,
            locality: listing.locality,
            address: listing.address,
          },
          selectedLocality,
          hubLocalities
        )
      ) {
        return false;
      }

      if (q) {
        const inTitle = listing.title.toLowerCase().includes(q);
        const inSub = (listing.subcategory || '').toLowerCase().includes(q);
        const inLocality =
          (listing.locality || '').toLowerCase().includes(q) ||
          matchesLocalityKeyword(
            { locality_id: listing.locality_id, locality: listing.locality },
            q,
            hubLocalities
          );
        const inDesc = (listing.shortDescription || '')
          .toLowerCase()
          .includes(q);
        const inHelplines = (profile?.helplines || []).some(
          (h) =>
            h.label.toLowerCase().includes(q) ||
            h.phone.toLowerCase().includes(q)
        );
        if (!inTitle && !inSub && !inLocality && !inDesc && !inHelplines) {
          return false;
        }
      }

      return true;
    });
  }, [
    entries,
    departmentFilter,
    only24x7,
    selectedLocality,
    searchQuery,
    hubLocalities,
  ]);

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
      departmentFilter !== 'all' ||
      selectedLocality !== 'all' ||
      only24x7
  );

  const handleResetFilters = () => {
    setSearchQuery('');
    setDepartmentFilter('all');
    setSelectedLocality('all');
    setOnly24x7(false);
  };

  const handleCenterOnMap = (item: Listing) => {
    router.push(
      `/explore?hub=${encodeURIComponent(activeHubSlug)}&civic=${encodeURIComponent(item.id)}&layer=civic`
    );
  };

  return (
    <div
      data-testid="civic-directory-page"
      className="mx-auto w-full max-w-6xl px-4 sm:px-6 py-5 sm:py-6 space-y-4 bg-[var(--ps-bg)] text-[var(--ps-text)]"
    >
      {/* Header & Controls */}
      <section className="space-y-3 border-b border-[var(--ps-border)] pb-4">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-500/12 text-rose-700 dark:text-rose-300 border border-rose-500/25">
                <Phone className="w-3 h-3" aria-hidden="true" />
                <span>Public, Govt &amp; Helplines</span>
              </div>
              {lastSyncedAt && (
                <div
                  data-testid="civic-offline-sync-badge"
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                    isServingOfflineCache
                      ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30'
                      : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                  }`}
                >
                  {isServingOfflineCache ? (
                    <WifiOff className="w-3 h-3 shrink-0" aria-hidden="true" />
                  ) : (
                    <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                  )}
                  <span>
                    {isServingOfflineCache ? 'Offline Cache · ' : ''}
                    Synced {formatOfflineSyncTime(lastSyncedAt)}
                  </span>
                </div>
              )}
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--ps-text)] flex items-center gap-2">
              <Landmark
                className="w-5 h-5 text-[var(--ps-accent)] shrink-0"
                aria-hidden="true"
              />
              <span>{activeHubName} Public, Govt &amp; Schools</span>
            </h1>
            <p className="text-xs sm:text-sm text-[var(--ps-text-muted)]">
              Verified hospitals, police &amp; fire, government offices, schools &amp;
              colleges, utilities, banks, transport stands, and document
              checklists — saved offline automatically.
            </p>
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full lg:w-auto">
            <div className="relative flex-1 min-w-[200px] sm:w-64">
              <Search
                className="w-4 h-4 text-[var(--ps-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search hospital, school, DC office, helpline..."
                aria-label="Search public directory"
                data-testid="civic-directory-search"
                className="w-full h-10 pl-9 pr-9 rounded-xl bg-[var(--ps-surface)] border border-[var(--ps-border)] text-sm text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-0.5 top-1/2 -translate-y-1/2 h-9 w-9 rounded-lg inline-flex items-center justify-center text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="w-full sm:w-48 shrink-0">
              <LocalityTreeSelect
                value={selectedLocality}
                onChange={(val) => setSelectedLocality(val || 'all')}
                valueMode="display_name"
                hubId={activeHubId || null}
                hubName={activeHubName}
                includeAllOption
                allOptionValue="all"
                allOptionLabel={`All ${activeHubName}`}
                compact
                hideLabel
                showPinIcon
                testId="civic-locality-select"
                triggerClassName="h-10 min-h-[40px]"
              />
            </div>

            <button
              type="button"
              onClick={() => setOnly24x7((prev) => !prev)}
              aria-pressed={only24x7}
              data-testid="civic-24x7-toggle"
              className={`h-10 px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                only24x7
                  ? 'bg-rose-600 text-white border-rose-600 shadow-2xs'
                  : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)] border-[var(--ps-border)] hover:text-[var(--ps-text)]'
              }`}
            >
              <Clock className="w-3.5 h-3.5" aria-hidden="true" />
              <span>24×7 Only</span>
            </button>
          </div>
        </div>

        {/* Emergency Quick-Dial Strip */}
        <div
          data-testid="civic-emergency-quickdial"
          className="rounded-xl border border-rose-500/25 bg-rose-500/[0.06] dark:bg-rose-950/25 px-3 py-2 flex flex-wrap items-center gap-2"
        >
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-rose-700 dark:text-rose-300 pr-1">
            <HeartPulse className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Emergency Quick-Dial</span>
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {EMERGENCY_QUICK_DIALS.map((item) => {
              const Icon = item.icon;
              return (
                <a
                  key={item.dial}
                  href={`tel:${item.dial}`}
                  className={`h-8 px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 border transition-colors whitespace-nowrap ${
                    item.urgent
                      ? 'bg-rose-600 text-white border-rose-600 hover:bg-rose-700'
                      : 'bg-[var(--ps-surface)] text-[var(--ps-text)] border-[var(--ps-border)] hover:border-rose-500/40 hover:text-rose-600 dark:hover:text-rose-300'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </a>
              );
            })}
            {topHospitalQuickDial && (
              <a
                href={topHospitalQuickDial.dialHref}
                data-testid="civic-top-hospital-dial"
                title={`Call ${topHospitalQuickDial.entry.listing.title} (${topHospitalQuickDial.phone})`}
                className="h-8 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border border-rose-500/30 bg-[var(--ps-surface)] text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 transition-colors whitespace-nowrap max-w-[240px]"
              >
                <Phone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {topHospitalQuickDial.entry.listing.title}
                </span>
              </a>
            )}
          </div>
        </div>

        {/* All 8 Canonical Department Filter Pills */}
        <div
          role="tablist"
          aria-label="Public department filter"
          className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={departmentFilter === 'all'}
            onClick={() => setDepartmentFilter('all')}
            className={`h-9 px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              departmentFilter === 'all'
                ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)] border border-[var(--ps-border)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
            }`}
          >
            <Landmark className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>All</span>
            <span className="opacity-75 text-[11px] font-mono">
              ({entries.length})
            </span>
          </button>

          {CANONICAL_CIVIC_DEPARTMENT_KEYS.map((deptKey) => {
            const theme = CIVIC_DEPARTMENT_PIN_THEME[deptKey];
            const count = departmentCounts.get(deptKey) || 0;
            const isActive = departmentFilter === deptKey;
            if (count === 0 && !isActive && entries.length > 0) {
              return null;
            }
            const Icon = theme.icon;
            return (
              <button
                key={deptKey}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setDepartmentFilter(deptKey)}
                data-testid={`civic-dept-tab-${deptKey}`}
                className={`h-9 px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                    : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)] border border-[var(--ps-border)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                }`}
              >
                <Icon
                  className="w-3.5 h-3.5 shrink-0"
                  style={isActive ? undefined : { color: theme.colorHex }}
                  aria-hidden="true"
                />
                <span>{theme.shortLabel}</span>
                <span className="opacity-75 text-[11px] font-mono">
                  ({count})
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Pinned Live Civic Alert Banner Strip */}
      {activeAlerts.length > 0 && (
        <section
          aria-label="Live public notices"
          data-testid="civic-live-alert-strip"
          className="space-y-2"
        >
          {activeAlerts.map((entry) => {
            const rawAlert =
              entry.profile?.live_civic_alert ??
              entry.listing.vertical_summary?.live_civic_alert;
            const alertText = typeof rawAlert === 'string' ? rawAlert : '';
            return (
              <div
                key={entry.listing.id}
                className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-start gap-2 min-w-0 flex-1 text-amber-950 dark:text-amber-200">
                  <AlertTriangle
                    className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <span className="font-bold">{entry.listing.title}: </span>
                    <span>{alertText}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedEntry(entry)}
                  className="h-9 px-3.5 rounded-lg bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 transition-colors shrink-0 cursor-pointer"
                >
                  View Helplines
                </button>
              </div>
            );
          })}
        </section>
      )}

      {/* Directory Grid */}
      {isLoading ? (
        <ExploreListSkeleton
          count={6}
          className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5"
        />
      ) : errorMessage && filteredEntries.length === 0 ? (
        <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-3">
          <p className="text-sm font-semibold text-[var(--ps-text)]">
            {errorMessage}
          </p>
          <button
            type="button"
            onClick={() => void loadCivicDirectory()}
            className="h-9 px-4 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
        </div>
      ) : filteredEntries.length === 0 ? (
        <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-2">
          <p className="text-sm font-semibold text-[var(--ps-text)]">
            {hasActiveFilters
              ? `No matching public services found in ${activeHubName}.`
              : `Public services for ${activeHubName} are being added.`}
          </p>
          <p className="text-xs text-[var(--ps-text-muted)]">
            {hasActiveFilters
              ? 'Try clearing your search, locality filter, or 24×7 toggle.'
              : 'Know a helpline, hospital, school, or office that should be listed? Tell the hub team.'}
          </p>
          {!hasActiveFilters ? (
            <Link
              href="/contact"
              data-testid="civic-zero-data-cta"
              className="mt-2 inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] shadow-2xs hover:opacity-95 transition-opacity"
            >
              Suggest a public service
            </Link>
          ) : (
            <button
              type="button"
              onClick={handleResetFilters}
              className="mt-2 h-9 px-4 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
            >
              Reset Filters
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {filteredEntries.map((entry) => {
            const formattedLocality =
              formatLocalityBreadcrumb(
                entry.listing.locality_id || entry.listing.locality,
                hubLocalities
              ) || entry.listing.locality;
            return (
              <CivicMapCard
                key={entry.listing.id}
                item={{ ...entry.listing, locality: formattedLocality }}
                isSaved={isSaved('listing', entry.listing.id)}
                isHovered={false}
                isSelected={selectedEntry?.listing.id === entry.listing.id}
                isMobileLandscape={false}
                onMouseEnter={() => {}}
                onMouseLeave={() => {}}
                onOpenCivicSummary={() => setSelectedEntry(entry)}
                onCenterOnMap={() => handleCenterOnMap(entry.listing)}
                onToggleSave={() => void toggleSave('listing', entry.listing.id)}
              />
            );
          })}
        </div>
      )}

      {/* Calm Map Link & Attribution Footer */}
      {!isLoading && (
        <footer className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/60 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ps-text-muted)]">
          <span className="inline-flex items-center gap-1.5">
            <MapPin
              className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0"
              aria-hidden="true"
            />
            <span>
              Public directory maintained by {activeHubName} Hub · Includes
              OpenStreetMap (ODbL) &amp; verified local records.
            </span>
          </span>
          {entries.length > 0 && (
            <Link
              href={`/explore?hub=${encodeURIComponent(activeHubSlug)}&vertical=public_civic&layer=civic`}
              className="font-semibold text-[var(--ps-accent)] hover:underline whitespace-nowrap"
            >
              Open Public &amp; Govt on Map →
            </Link>
          )}
        </footer>
      )}

      {/* Civic Summary Modal */}
      {selectedEntry && (
        <CivicSummaryModal
          listing={selectedEntry.listing}
          initialProfile={selectedEntry.profile}
          onClose={() => setSelectedEntry(null)}
          onCenterOnMap={(item) => {
            setSelectedEntry(null);
            handleCenterOnMap(item);
          }}
        />
      )}
    </div>
  );
}

export default CivicDirectoryPageClient;
