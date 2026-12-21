'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  Bookmark,
  ChevronDown,
  Clock,
  FileCheck2,
  Info,
  Landmark,
  MapPin,
  MessageCircle,
  Phone,
  Printer,
  RefreshCw,
  Search,
  ShieldCheck,
  WifiOff,
  X,
} from 'lucide-react';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { ExploreListSkeleton } from '@/components/shared/Skeletons';
import { DDoodleLogo } from '@/components/ui/DDoodleLogo';
import { DynamicLucideIcon } from '@/components/ui/DynamicLucideIcon';
import { LocalityTreeSelect } from '@/components/ui/LocalityTreeSelect';
import { ShareButton } from '@/components/ui/ShareButton';
import {
  extractPrimaryCallablePhone,
  isRealDialablePhone,
} from '@/components/verticals/civic/CivicMapCard';
import { CivicSummaryModal } from '@/components/verticals/civic/CivicSummaryModal';
import {
  collectCategorySubtree,
  DEFAULT_CIVIC_QUICK_DIALS,
  normalizeCivicQuickDials,
  type CivicQuickDialItem,
  type NestedCategoryNode,
} from '@/lib/config/types';
import {
  formatLocalityBreadcrumb,
  matchesLocalityFilter,
  matchesLocalityKeyword,
} from '@/lib/geography/localityTree';
import { useSavedInterests } from '@/lib/hooks/useSavedInterests';
import { resolveListingLogoDisplay } from '@/lib/listings/official-branding';
import {
  CIVIC_DEPARTMENT_PIN_THEME,
  getCanonicalCivicDepartmentVisual,
  resolveListingBadgeIcon,
} from '@/lib/map/category-pin-icons';
import {
  formatOfflineSyncTime,
  loadCivicEmergencyCache,
  saveCivicEmergencyCache,
  type OfflineCivicRecord,
} from '@/lib/offline/pwa-store';
import { useAppStore } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import type { Listing } from '@/lib/types';
import { splitSamplePrefix } from '@/lib/utils/display-title';
import { buildWhatsAppUrl } from '@/lib/utils/whatsapp';
import {
  CANONICAL_CIVIC_DEPARTMENT_KEYS,
  normalizeCivicDepartmentKey,
  resolveCanonicalCivicDepartmentKey,
  type CanonicalCivicDepartmentKey,
  type CivicDepartmentType,
  type ListingCivicProfile,
} from '@/lib/verticals/types';

interface CivicDirectoryEntry {
  listing: Listing;
  profile: ListingCivicProfile | null;
}

function sanitizeTelHref(phone: string): string {
  const cleaned = phone.replace(/[^+\d]/g, '');
  return cleaned ? `tel:${cleaned}` : '#';
}

interface CivicInteractiveCardProps {
  entry: CivicDirectoryEntry;
  formattedLocality: string;
  categoryNode: NestedCategoryNode | null;
  categoriesFlat: NestedCategoryNode[];
  activeHubName: string;
  isSaved: boolean;
  isSelected: boolean;
  onOpenSummary: () => void;
  onToggleSave: () => void;
}

function CivicInteractiveCard({
  entry,
  formattedLocality,
  categoryNode,
  categoriesFlat,
  activeHubName,
  isSaved,
  isSelected,
  onOpenSummary,
  onToggleSave,
}: CivicInteractiveCardProps) {
  const { listing, profile } = entry;
  const [expandedPanel, setExpandedPanel] = useState<'none' | 'helplines' | 'checklists'>('none');

  const summary = listing.vertical_summary || {};
  const deptKey = resolveCanonicalCivicDepartmentKey(
    profile?.department_type ?? summary.department_type,
    summary as Record<string, unknown>,
    listing.subcategory || listing.publicPlaceDetails?.placeType || null,
    listing.title
  );
  const deptVisual = getCanonicalCivicDepartmentVisual(
    profile?.department_type ?? summary.department_type,
    summary as Record<string, unknown>,
    listing.subcategory || listing.publicPlaceDetails?.placeType || null,
    listing.title
  );
  const badgeResolved = useMemo(
    () => resolveListingBadgeIcon(listing, categoriesFlat),
    [listing, categoriesFlat]
  );

  const innermostLabel =
    categoryNode?.display_name ||
    (badgeResolved.isLeafCategory && badgeResolved.label
      ? badgeResolved.label
      : deptVisual.label);
  const innermostIconKey =
    (categoryNode && (categoryNode.icon_key || categoryNode.icon)) ||
    badgeResolved.iconKey ||
    deptVisual.iconKey;
  const DeptIcon = deptVisual.icon;

  const is24x7 = Boolean(profile?.is_24x7 ?? summary.is_24x7);
  const rawAlert = profile?.live_civic_alert ?? summary.live_civic_alert;
  const rawAlertExp = profile?.live_civic_alert_expires_at ?? null;
  const isAlertExpired =
    typeof rawAlertExp === 'string' &&
    !Number.isNaN(Date.parse(rawAlertExp)) &&
    Date.parse(rawAlertExp) <= Date.now();
  const liveAlertText =
    !isAlertExpired && typeof rawAlert === 'string' ? rawAlert.trim() : '';

  const dialableHelplines = useMemo(() => {
    const raw = Array.isArray(profile?.helplines) ? profile.helplines : [];
    return raw.filter((h) => Boolean(h && h.phone && isRealDialablePhone(h.phone)));
  }, [profile]);

  const checklists = useMemo(() => {
    return Array.isArray(profile?.document_checklists)
      ? profile.document_checklists.filter((c) => Boolean(c && c.service_title))
      : [];
  }, [profile]);

  const helplineCount = dialableHelplines.length || Number(summary.helpline_count || 0);
  const checklistCount = checklists.length || Number(summary.checklist_count || 0);

  const primaryPhone = useMemo(() => {
    if (dialableHelplines[0]?.phone) return dialableHelplines[0].phone;
    return extractPrimaryCallablePhone(listing);
  }, [dialableHelplines, listing]);

  const cleanTitle = splitSamplePrefix(listing.title);
  const logoDisplay = resolveListingLogoDisplay(listing);
  const isEmergencyDept = deptKey === 'emergency_medical' || deptKey === 'police_fire';

  const togglePanel = (panel: 'helplines' | 'checklists', e: React.MouseEvent) => {
    e.stopPropagation();
    if (panel === 'helplines' && dialableHelplines.length === 0) {
      onOpenSummary();
      return;
    }
    if (panel === 'checklists' && checklists.length === 0) {
      onOpenSummary();
      return;
    }
    setExpandedPanel((prev) => (prev === panel ? 'none' : panel));
  };

  return (
    <article
      data-testid={`civic-map-card-${listing.id}`}
      data-listing-id={listing.id}
      data-listing-vertical="public_civic"
      data-selected={isSelected ? 'true' : 'false'}
      onClick={onOpenSummary}
      className={`group relative w-full min-w-0 rounded-2xl border bg-[var(--ps-surface)] transition-all duration-150 cursor-pointer flex flex-col justify-between overflow-hidden ${
        isSelected
          ? 'border-[var(--ps-accent)] ring-1 ring-[var(--ps-accent)]/30 shadow-sm'
          : 'border-[var(--ps-border)] hover:border-[var(--ps-accent)]/55 shadow-2xs'
      }`}
    >
      {/* Optional Slim 1-Line Live Civic Alert Strip */}
      {liveAlertText && (
        <div
          data-testid={`civic-card-alert-${listing.id}`}
          className="px-3 py-1.5 bg-amber-500/12 border-b border-amber-500/25 flex items-center gap-1.5 text-[11px] font-semibold text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle
            className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0"
            aria-hidden="true"
          />
          <span className="truncate">{liveAlertText}</span>
        </div>
      )}

      <div className="p-3 space-y-2.5 flex-1">
        {/* Top Row: Compact Emblem + Title with Inline Verified Shield + 24x7 Dot */}
        <div className="flex items-start gap-2.5 min-w-0">
          {logoDisplay.useOfficialDDoodleLogo ? (
            <div
              role="img"
              aria-label={`${cleanTitle.title} — Official DD oodle`}
              data-testid="ddoodle-official-logo"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]"
            >
              <DDoodleLogo variant="icon" size={24} />
            </div>
          ) : logoDisplay.isOfficial && logoDisplay.customLogoUrl ? (
            <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={logoDisplay.customLogoUrl}
                alt={cleanTitle.title}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            </div>
          ) : (
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
                isEmergencyDept
                  ? 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-accent)]'
              }`}
            >
              {categoryNode && innermostIconKey ? (
                <DynamicLucideIcon
                  name={innermostIconKey}
                  className="h-4.5 w-4.5"
                  aria-hidden={true}
                />
              ) : (
                <DeptIcon className="h-4.5 w-4.5" aria-hidden="true" />
              )}
            </div>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <h3 className="truncate text-sm font-bold tracking-tight text-[var(--ps-text)] group-hover:text-[var(--ps-accent)] transition-colors">
                {cleanTitle.title}
              </h3>
              <span
                title="Verified Public Service"
                aria-label="Verified Public Service"
                className="inline-flex shrink-0 text-[var(--ps-accent)]"
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              {is24x7 && (
                <span className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  <span>24×7</span>
                </span>
              )}
            </div>

            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[var(--ps-text-muted)] min-w-0">
              <MapPin className="h-3 w-3 shrink-0 opacity-75" aria-hidden="true" />
              <span className="truncate">{formattedLocality || activeHubName}</span>
              <span className="opacity-45 shrink-0">·</span>
              <span className="truncate font-medium">{innermostLabel}</span>
            </div>

            {!is24x7 && profile?.office_hours_text && (
              <p className="mt-1 flex items-center gap-1 text-[10px] text-[var(--ps-text-muted)] truncate">
                <Clock className="h-3 w-3 shrink-0 opacity-75" aria-hidden="true" />
                <span className="truncate">{profile.office_hours_text}</span>
              </p>
            )}
          </div>
        </div>

        {/* Interactive Inline Chips: Helplines (N) & Doc Checklist (N) */}
        {(helplineCount > 0 || checklistCount > 0) && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex flex-wrap items-center gap-1.5"
          >
            {helplineCount > 0 && (
              <button
                type="button"
                aria-expanded={expandedPanel === 'helplines'}
                onClick={(e) => togglePanel('helplines', e)}
                data-testid={`civic-chip-helplines-${listing.id}`}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                  expandedPanel === 'helplines'
                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]/60'
                }`}
              >
                <Phone className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>Helplines ({helplineCount})</span>
                <ChevronDown
                  className={`h-3 w-3 shrink-0 transition-transform duration-200 ${
                    expandedPanel === 'helplines' ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>
            )}

            {checklistCount > 0 && (
              <button
                type="button"
                aria-expanded={expandedPanel === 'checklists'}
                onClick={(e) => togglePanel('checklists', e)}
                data-testid={`civic-chip-checklists-${listing.id}`}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                  expandedPanel === 'checklists'
                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]/60'
                }`}
              >
                <FileCheck2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>Doc Checklist ({checklistCount})</span>
                <ChevronDown
                  className={`h-3 w-3 shrink-0 transition-transform duration-200 ${
                    expandedPanel === 'checklists' ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>
            )}
          </div>
        )}

        {/* Inline Framer Motion Accordions */}
        <AnimatePresence initial={false}>
          {expandedPanel === 'helplines' && dialableHelplines.length > 0 && (
            <motion.div
              key="helplines-accordion"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              onClick={(e) => e.stopPropagation()}
              className="overflow-hidden"
            >
              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/75 p-2.5 space-y-1.5">
                {dialableHelplines.map((h, idx) => (
                  <div
                    key={`${listing.id}-hl-${idx}`}
                    className="flex items-center justify-between gap-2 text-xs py-1 border-b last:border-b-0 border-[var(--ps-border)]/60"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-[var(--ps-text)] truncate">
                        {h.label || 'Helpline'}
                      </p>
                      <p className="text-[11px] font-mono text-[var(--ps-text-muted)] truncate">
                        {h.phone}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {Boolean(h.whatsapp) && (
                        <a
                          href={buildWhatsAppUrl(
                            h.phone,
                            `Hello, reaching out regarding ${cleanTitle.title} via DD oodle`
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`WhatsApp ${h.label}`}
                          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 transition-colors"
                        >
                          <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        </a>
                      )}
                      <a
                        href={sanitizeTelHref(h.phone)}
                        aria-label={`Call ${h.label} at ${h.phone}`}
                        className={`inline-flex h-9 px-2.5 items-center gap-1 rounded-lg text-[11px] font-bold transition-colors ${
                          Boolean(h.is_emergency)
                            ? 'bg-rose-600 text-white hover:bg-rose-700'
                            : 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] hover:opacity-95'
                        }`}
                      >
                        <Phone className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>Call</span>
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            </motion.div>
          )}

          {expandedPanel === 'checklists' && checklists.length > 0 && (
            <motion.div
              key="checklists-accordion"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              onClick={(e) => e.stopPropagation()}
              className="overflow-hidden"
            >
              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/75 p-2.5 space-y-2.5">
                {checklists.map((cl, idx) => (
                  <div
                    key={`${listing.id}-cl-${idx}`}
                    className="space-y-1 border-b last:border-b-0 border-[var(--ps-border)]/60 pb-2 last:pb-0"
                  >
                    <p className="text-xs font-bold text-[var(--ps-text)]">
                      {cl.service_title}
                    </p>
                    {Array.isArray(cl.required_docs) && cl.required_docs.length > 0 && (
                      <ul className="space-y-0.5 pl-3.5 list-disc text-[11px] text-[var(--ps-text-muted)]">
                        {cl.required_docs.map((doc, dIdx) => (
                          <li key={dIdx}>{doc}</li>
                        ))}
                      </ul>
                    )}
                    {(cl.fee_note || cl.processing_time) && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 pt-0.5 text-[10px] font-medium text-[var(--ps-text-muted)]">
                        {cl.fee_note && <span>Fee: {cl.fee_note}</span>}
                        {cl.processing_time && <span>Time: {cl.processing_time}</span>}
                      </div>
                    )}
                  </div>
                ))}
                <Link
                  href="/marketplace?tab=print"
                  data-testid={`civic-print-crosslink-${listing.id}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-2 text-[11px] font-semibold text-[var(--ps-accent)] hover:border-[var(--ps-accent)] transition-colors"
                >
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <Printer className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      Need PDF prints or copies nearby? Open Print →
                    </span>
                  </span>
                </Link>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Compact Action Footer: Call + Info & Map + Save + Share */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="px-3 py-2 border-t border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/35 flex items-center gap-1.5"
      >
        {primaryPhone && sanitizeTelHref(primaryPhone) !== '#' && (
          <a
            href={sanitizeTelHref(primaryPhone)}
            aria-label={`Call ${cleanTitle.title} at ${primaryPhone}`}
            data-testid={`civic-quick-call-${listing.id}`}
            className={`inline-flex min-h-[44px] h-11 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-bold transition whitespace-nowrap ${
              isEmergencyDept
                ? 'bg-rose-600 text-white hover:bg-rose-700'
                : 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] hover:opacity-95'
            }`}
          >
            <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Call</span>
          </a>
        )}

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenSummary();
          }}
          data-testid={`civic-view-info-${listing.id}`}
          className={`inline-flex min-h-[44px] h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
            primaryPhone && sanitizeTelHref(primaryPhone) !== '#'
              ? 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)]'
              : 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] hover:opacity-95'
          }`}
        >
          <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">Info &amp; Map</span>
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleSave();
          }}
          aria-label={isSaved ? 'Remove from saved' : 'Save public service'}
          title={isSaved ? 'Saved' : 'Save'}
          className={`inline-flex min-h-[44px] min-w-[44px] h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
            isSaved
              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
          }`}
        >
          <Bookmark
            className={`h-4 w-4 ${isSaved ? 'fill-current' : ''}`}
            aria-hidden="true"
          />
        </button>

        <ShareButton
          compact
          title={cleanTitle.title}
          text={`${cleanTitle.title} (${formattedLocality || activeHubName}) — Public Helpline on DD oodle`}
          url={`/explore?civic=${encodeURIComponent(listing.id)}`}
          verticalBadge="Civic & Emergency"
          categoryLabel={innermostLabel}
          locality={formattedLocality || activeHubName}
          priceLabel={is24x7 ? '24×7 Helpline' : 'Official Office'}
          isVerified={true}
          label={`Share ${cleanTitle.title}`}
          testId={`share-civic-${listing.id}`}
        />
      </div>
    </article>
  );
}

const SLUG_TO_CANONICAL_DEPT: Record<string, CanonicalCivicDepartmentKey> = {
  emergency_medical: 'emergency_medical',
  hospitals_emergency: 'emergency_medical',
  emergency_hospitals: 'emergency_medical',
  police_fire: 'police_fire',
  police_fire_rescue: 'police_fire',
  government_office: 'government_office',
  government_offices: 'government_office',
  govt_civic_offices: 'government_office',
  education_public: 'education_public',
  public_education: 'education_public',
  schools_colleges: 'education_public',
  utility_power_water: 'utility_power_water',
  power_water_utilities: 'utility_power_water',
  utilities_power_water: 'utility_power_water',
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

const QUERY_ALIASES_TO_L2_SLUG: Record<string, string> = {
  emergency_medical: 'hospitals_emergency',
  hospitals_emergency: 'hospitals_emergency',
  emergency_hospitals: 'hospitals_emergency',
  police_fire: 'police_fire',
  government_office: 'government_offices',
  government_offices: 'government_offices',
  education_public: 'schools_colleges',
  public_education: 'schools_colleges',
  schools_colleges: 'schools_colleges',
  utility_power_water: 'power_water_utilities',
  power_water_utilities: 'power_water_utilities',
  public_transport_hub: 'public_transport_stands',
  public_transport: 'public_transport_stands',
  public_transport_stands: 'public_transport_stands',
  bank_post: 'banks_post_offices',
  banks_post_offices: 'banks_post_offices',
  religious_worship: 'churches_places_of_worship',
  churches_places_of_worship: 'churches_places_of_worship',
  church: 'churches',
  worship: 'churches_places_of_worship',
  community_hall: 'community_halls_grounds',
  community_halls_grounds: 'community_halls_grounds',
  community_religious: 'community_halls_grounds',
  community: 'community_halls_grounds',
  community_institutions: 'community_halls_grounds',
};

function buildFallbackCivicL2Nodes(): NestedCategoryNode[] {
  return CANONICAL_CIVIC_DEPARTMENT_KEYS.map((deptKey, idx) => {
    const theme = CIVIC_DEPARTMENT_PIN_THEME[deptKey];
    const slug = QUERY_ALIASES_TO_L2_SLUG[deptKey] || deptKey;
    return {
      id: `fallback-civic-${deptKey}`,
      entity_type: 'listing',
      root_key: 'public_civic',
      parent_id: 'fallback-civic-root',
      depth: 2,
      path_ids: ['fallback-civic-root', `fallback-civic-${deptKey}`],
      is_system_root: false,
      slug,
      display_name: theme.shortLabel,
      description: null,
      icon: theme.iconKey,
      color_hex: theme.colorHex,
      icon_key: theme.iconKey,
      accent_color: theme.colorHex,
      sort_order: (idx + 1) * 10,
      is_active: true,
      children: [],
    };
  });
}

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
  const { activeHub, hubLocalities, categoriesFlat, categoriesByEntity } =
    useAppConfig();
  const activeHubId = activeHub?.id || '';
  const activeHubName = activeHub?.name || 'Churachandpur';
  const activeHubSlug = activeHub?.slug || 'churachandpur';

  const { listings: storeListings } = useAppStore();
  const { isSaved, toggleSave } = useSavedInterests();

  const [entries, setEntries] = useState<CivicDirectoryEntry[]>([]);
  const [offlineQuickDials, setOfflineQuickDials] = useState<
    CivicQuickDialItem[] | null
  >(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [isServingOfflineCache, setIsServingOfflineCache] =
    useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedL2Id, setSelectedL2Id] = useState<string>('all');
  const [selectedL3Id, setSelectedL3Id] = useState<string>('all');
  const [selectedLocality, setSelectedLocality] = useState<string>('all');
  const [only24x7, setOnly24x7] = useState<boolean>(false);
  const [isSearchOpen, setIsSearchOpen] = useState<boolean>(false);
  const [isFiltersOpen, setIsFiltersOpen] = useState<boolean>(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedEntry, setSelectedEntry] =
    useState<CivicDirectoryEntry | null>(null);
  const hydratedQueryRef = useRef(false);

  useEffect(() => {
    if (isSearchOpen) {
      window.setTimeout(() => searchInputRef.current?.focus(), 60);
    }
  }, [isSearchOpen]);

  // Build active dynamic L2/L3 civic category hierarchy from Platform Builder
  const { l2Categories, l3ByParentId, categoryById, categoryBySlug, deprecatedCivicIds } =
    useMemo(() => {
      const flatListings = (categoriesFlat || []).filter(
        (n) => n.entity_type === 'listing'
      );
      const idMap = new Map<string, NestedCategoryNode>();
      const slugMap = new Map<string, NestedCategoryNode>();
      for (const node of flatListings) {
        idMap.set(node.id, node);
        slugMap.set(node.slug.toLowerCase(), node);
      }

      const civicRoot =
        (categoriesByEntity?.listing || []).find(
          (n) => n.root_key === 'public_civic' || n.slug === 'public_civic'
        ) ||
        flatListings.find(
          (n) => n.slug === 'public_civic' || n.root_key === 'public_civic'
        ) ||
        null;

      const legacyUmbrellaNode = flatListings.find(
        (n) => n.slug === 'public_govt_services'
      );
      const deprecatedIds = new Set<string>();
      if (civicRoot?.id) deprecatedIds.add(civicRoot.id);
      if (legacyUmbrellaNode?.id) deprecatedIds.add(legacyUmbrellaNode.id);

      const activeTreeChildren = (civicRoot?.children || []).filter(
        (c) => c.is_active !== false
      );

      let rawL2: NestedCategoryNode[] = [];
      if (activeTreeChildren.length > 0) {
        if (
          activeTreeChildren.length === 1 &&
          activeTreeChildren[0].slug === 'public_govt_services' &&
          (activeTreeChildren[0].children || []).some(
            (gc) => gc.is_active !== false
          )
        ) {
          // Legacy 3-level umbrella fallback if DB seeder has not flattened L2 yet
          rawL2 = (activeTreeChildren[0].children || []).filter(
            (gc) => gc.is_active !== false
          );
        } else {
          rawL2 = activeTreeChildren.filter(
            (c) => c.slug !== 'public_govt_services'
          );
        }
      } else {
        rawL2 = flatListings.filter(
          (n) =>
            n.is_active !== false &&
            !n.is_system_root &&
            n.slug !== 'public_govt_services' &&
            n.root_key === 'public_civic' &&
            n.depth === 2
        );
      }

      const sortedL2 =
        rawL2.length > 0
          ? [...rawL2].sort(
              (a, b) =>
                a.sort_order - b.sort_order ||
                a.display_name.localeCompare(b.display_name)
            )
          : buildFallbackCivicL2Nodes();

      const l3Map = new Map<string, NestedCategoryNode[]>();
      for (const l2 of sortedL2) {
        const directChildren = (l2.children || []).filter(
          (c) => c.is_active !== false
        );
        const kids =
          directChildren.length > 0
            ? [...directChildren].sort(
                (a, b) =>
                  a.sort_order - b.sort_order ||
                  a.display_name.localeCompare(b.display_name)
              )
            : flatListings
                .filter(
                  (n) => n.is_active !== false && n.parent_id === l2.id
                )
                .sort(
                  (a, b) =>
                    a.sort_order - b.sort_order ||
                    a.display_name.localeCompare(b.display_name)
                );
        l3Map.set(l2.id, kids);
      }

      return {
        l2Categories: sortedL2,
        l3ByParentId: l3Map,
        categoryById: idMap,
        categoryBySlug: slugMap,
        deprecatedCivicIds: deprecatedIds,
      };
    }, [categoriesByEntity, categoriesFlat]);

  const subtreeIdsByNodeId = useMemo(() => {
    const map = new Map<string, Set<string>>();
    const allNodes = [...l2Categories];
    for (const kids of l3ByParentId.values()) {
      allNodes.push(...kids);
    }
    for (const node of allNodes) {
      if (node.id.startsWith('fallback-civic-')) {
        map.set(node.id, new Set([node.id]));
        continue;
      }
      const sub = collectCategorySubtree(categoriesFlat || [], node.id, 'listing');
      map.set(node.id, new Set(sub.ids.length > 0 ? sub.ids : [node.id]));
    }
    return map;
  }, [l2Categories, l3ByParentId, categoriesFlat]);

  const doesEntryMatchCategoryNode = useCallback(
    (entry: CivicDirectoryEntry, node: NestedCategoryNode): boolean => {
      const catId = entry.listing.category_id;
      const subtreeIds = subtreeIdsByNodeId.get(node.id);
      if (catId && subtreeIds && subtreeIds.has(catId)) {
        return true;
      }

      // If listing points to a known DIFFERENT active non-deprecated civic node in the tree,
      // let subtree membership remain authoritative (prevents cross-category bleed).
      if (
        catId &&
        !deprecatedCivicIds.has(catId) &&
        categoryById.has(catId) &&
        categoryById.get(catId)?.is_active !== false
      ) {
        return false;
      }

      // Fallback for offline/unlinked entries without specific L2/L3 category_id:
      const nodeSlugLower = node.slug.toLowerCase();
      const entryDeptKey = resolveEntryDepartmentKey(entry);
      const nodeDeptKey = SLUG_TO_CANONICAL_DEPT[nodeSlugLower];
      if (node.depth <= 2 || node.id.startsWith('fallback-civic-')) {
        return nodeDeptKey ? entryDeptKey === nodeDeptKey : false;
      }

      // L3 fallback heuristic when unlinked
      const summarySlug = String(
        entry.listing.vertical_summary?.category_slug || ''
      )
        .trim()
        .toLowerCase();
      if (summarySlug && summarySlug === nodeSlugLower) return true;
      const subLower = (entry.listing.subcategory || '').trim().toLowerCase();
      return subLower === node.display_name.toLowerCase();
    },
    [subtreeIdsByNodeId, deprecatedCivicIds, categoryById]
  );

  const loadCivicDirectory = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    const tryLoadOfflineCache = async (): Promise<boolean> => {
      const cached = await loadCivicEmergencyCache();
      if (cached && cached.items.length > 0) {
        setEntries(
          hydrateOfflineCivicRecords(cached.items, activeHubId || activeHubSlug)
        );
        if (Array.isArray(cached.quickDials) && cached.quickDials.length > 0) {
          setOfflineQuickDials(normalizeCivicQuickDials(cached.quickDials));
        }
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
          quickDials: activeHub?.civic_quick_dials,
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
  }, [activeHub, activeHubId, activeHubName, activeHubSlug, storeListings]);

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

  // Hydrate ?category=, ?open247=, ?q=, ?locality= query params once taxonomy is ready
  useEffect(() => {
    if (typeof window === 'undefined' || hydratedQueryRef.current) return;
    if (l2Categories.length === 0) return;

    hydratedQueryRef.current = true;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      const params = new URLSearchParams(window.location.search);
      const rawCat = params.get('category')?.trim();
      if (rawCat) {
        const lower = rawCat.toLowerCase();
        if (lower === 'all') {
          setSelectedL2Id('all');
          setSelectedL3Id('all');
        } else {
          const directL2 = l2Categories.find(
            (n) => n.id === rawCat || n.slug.toLowerCase() === lower
          );
          if (directL2) {
            setSelectedL2Id(directL2.id);
            setSelectedL3Id('all');
          } else {
            let matchedL3Parent: NestedCategoryNode | null = null;
            let matchedL3Node: NestedCategoryNode | null = null;
            for (const l2 of l2Categories) {
              const kids = l3ByParentId.get(l2.id) || [];
              const found = kids.find(
                (k) => k.id === rawCat || k.slug.toLowerCase() === lower
              );
              if (found) {
                matchedL3Parent = l2;
                matchedL3Node = found;
                break;
              }
            }
            if (matchedL3Parent && matchedL3Node) {
              setSelectedL2Id(matchedL3Parent.id);
              setSelectedL3Id(matchedL3Node.id);
            } else {
              const aliasSlug = QUERY_ALIASES_TO_L2_SLUG[lower];
              const aliasNode = aliasSlug
                ? l2Categories.find((n) => n.slug.toLowerCase() === aliasSlug) ||
                  categoryBySlug.get(aliasSlug)
                : null;
              if (aliasNode) {
                setSelectedL2Id(aliasNode.id);
                setSelectedL3Id('all');
              }
            }
          }
        }
      }
      const open247 = params.get('open247')?.trim().toLowerCase();
      if (open247 === '1' || open247 === 'true') {
        setOnly24x7(true);
      }
      const q = params.get('q')?.trim();
      if (q) {
        setSearchQuery(q);
        setIsSearchOpen(true);
      }
      const loc = params.get('locality')?.trim();
      if (loc) {
        setSelectedLocality(loc);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [l2Categories, l3ByParentId, categoryBySlug]);

  const syncCategoryQueryParam = useCallback((slugOrNull: string | null) => {
    if (typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      if (slugOrNull && slugOrNull !== 'all') {
        url.searchParams.set('category', slugOrNull);
      } else {
        url.searchParams.delete('category');
      }
      window.history.replaceState({}, '', url.toString());
    } catch {
      // Ignore malformed URL edges
    }
  }, []);

  const activeL2Node = useMemo(
    () =>
      selectedL2Id === 'all'
        ? null
        : l2Categories.find((n) => n.id === selectedL2Id) || null,
    [selectedL2Id, l2Categories]
  );

  const activeL3Children = useMemo(
    () => (activeL2Node ? l3ByParentId.get(activeL2Node.id) || [] : []),
    [activeL2Node, l3ByParentId]
  );

  const activeL3Node = useMemo(
    () =>
      selectedL3Id === 'all'
        ? null
        : activeL3Children.find((n) => n.id === selectedL3Id) || null,
    [selectedL3Id, activeL3Children]
  );

  const l2Counts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const l2 of l2Categories) {
      counts.set(l2.id, 0);
    }
    for (const entry of entries) {
      for (const l2 of l2Categories) {
        if (doesEntryMatchCategoryNode(entry, l2)) {
          counts.set(l2.id, (counts.get(l2.id) || 0) + 1);
        }
      }
    }
    return counts;
  }, [l2Categories, entries, doesEntryMatchCategoryNode]);

  const l3Counts = useMemo(() => {
    const counts = new Map<string, number>();
    if (!activeL2Node) return counts;
    for (const l3 of activeL3Children) {
      counts.set(l3.id, 0);
    }
    for (const entry of entries) {
      for (const l3 of activeL3Children) {
        if (doesEntryMatchCategoryNode(entry, l3)) {
          counts.set(l3.id, (counts.get(l3.id) || 0) + 1);
        }
      }
    }
    return counts;
  }, [activeL2Node, activeL3Children, entries, doesEntryMatchCategoryNode]);

  // Live hub-configured quick-dials (with offline & default fallbacks)
  const resolvedQuickDials = useMemo(() => {
    const hubDials = Array.isArray(activeHub?.civic_quick_dials)
      ? activeHub.civic_quick_dials
      : null;
    const source =
      hubDials && hubDials.length > 0
        ? hubDials
        : offlineQuickDials && offlineQuickDials.length > 0
          ? offlineQuickDials
          : DEFAULT_CIVIC_QUICK_DIALS;

    const activeSorted = [...source]
      .filter((d) => d.is_active !== false)
      .sort((a, b) => a.sort_order - b.sort_order);

    // If a hub explicitly customized dials and disabled all of them, keep strip empty;
    // otherwise default if unconfigured.
    if (hubDials && hubDials.length > 0) {
      return activeSorted;
    }
    return activeSorted.length > 0 ? activeSorted : DEFAULT_CIVIC_QUICK_DIALS;
  }, [activeHub, offlineQuickDials]);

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
    const targetCategoryNode = activeL3Node || activeL2Node;

    return entries.filter((entry) => {
      const { listing, profile } = entry;
      const is24x7 = Boolean(
        profile?.is_24x7 ?? listing.vertical_summary?.is_24x7
      );

      if (
        targetCategoryNode &&
        !doesEntryMatchCategoryNode(entry, targetCategoryNode)
      ) {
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
    activeL2Node,
    activeL3Node,
    doesEntryMatchCategoryNode,
    only24x7,
    selectedLocality,
    searchQuery,
    hubLocalities,
  ]);

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
      selectedL2Id !== 'all' ||
      selectedL3Id !== 'all' ||
      selectedLocality !== 'all' ||
      only24x7
  );

  const handleResetFilters = () => {
    setSearchQuery('');
    setSelectedL2Id('all');
    setSelectedL3Id('all');
    setSelectedLocality('all');
    setOnly24x7(false);
    syncCategoryQueryParam(null);
  };

  const handleSelectL2 = (l2Id: string, slug: string | null) => {
    setSelectedL2Id(l2Id);
    setSelectedL3Id('all');
    syncCategoryQueryParam(slug);
  };

  const handleSelectL3 = (l3Id: string, slug: string | null) => {
    setSelectedL3Id(l3Id);
    syncCategoryQueryParam(slug || activeL2Node?.slug || null);
  };

  const handleCenterOnMap = (item: Listing) => {
    router.push(
      `/explore?hub=${encodeURIComponent(activeHubSlug)}&civic=${encodeURIComponent(item.id)}&layer=civic`
    );
  };

  const activeDrawerFilterCount =
    (selectedLocality !== 'all' ? 1 : 0) +
    (only24x7 ? 1 : 0) +
    (selectedL3Id !== 'all' ? 1 : 0);

  return (
    <div
      data-testid="civic-directory-page"
      className="w-full min-h-[100dvh] bg-[var(--ps-bg)] text-[var(--ps-text)] pb-24 sm:pb-14"
    >
      <h1 className="sr-only">{activeHubName} Public, Govt &amp; Schools Directory</h1>

      {/* 2 Crisp Sticky Utility Bars (~104px total) */}
      <header className="sticky top-[var(--header-visible-height,56px)] z-[35] bg-[var(--ps-bg)]/95 backdrop-blur-md border-b border-[var(--ps-border)]">
        <div className="mx-auto w-full max-w-6xl px-3 sm:px-6">
          {/* Bar 1: 1-Line Emergency Quick-Dial Rail */}
          {(resolvedQuickDials.length > 0 || topHospitalQuickDial) && (
            <div
              data-testid="civic-emergency-quickdial"
              className="flex items-center gap-1.5 overflow-x-auto no-scrollbar overscroll-contain py-1.5 border-b border-[var(--ps-border)]/70"
            >
              {resolvedQuickDials.map((item) => {
                const cleanDial = item.phone.replace(/[^+\d]/g, '');
                const href = item.is_whatsapp
                  ? buildWhatsAppUrl(
                      item.phone,
                      `Hello, reaching out via DD oodle (${activeHubName} Quick-Dial)`
                    )
                  : `tel:${cleanDial || item.phone}`;
                const isEmergency = item.variant === 'emergency';
                const variantClasses = isEmergency
                  ? 'bg-rose-600 text-white border-rose-600 hover:bg-rose-700'
                  : item.variant === 'primary'
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] border-[var(--ps-accent)] hover:opacity-95'
                    : 'bg-[var(--ps-surface)] text-[var(--ps-text)] border-[var(--ps-border)] hover:border-[var(--ps-accent)]/60';

                return (
                  <a
                    key={item.id}
                    href={href}
                    target={item.is_whatsapp ? '_blank' : undefined}
                    rel={item.is_whatsapp ? 'noopener noreferrer' : undefined}
                    data-testid={`civic-quickdial-${item.id}`}
                    className={`min-h-[36px] h-9 px-2.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 border transition-colors whitespace-nowrap shrink-0 ${variantClasses}`}
                  >
                    {isEmergency ? (
                      <span className="h-2 w-2 rounded-full bg-white/95 shrink-0" />
                    ) : (
                      <DynamicLucideIcon
                        name={item.icon || 'phone-call'}
                        className="w-3.5 h-3.5 shrink-0"
                        aria-hidden={true}
                      />
                    )}
                    <span>{item.label}</span>
                    {item.is_whatsapp && (
                      <MessageCircle
                        className="w-3 h-3 shrink-0 opacity-90"
                        aria-hidden="true"
                      />
                    )}
                  </a>
                );
              })}

              {topHospitalQuickDial && (
                <a
                  href={topHospitalQuickDial.dialHref}
                  data-testid="civic-top-hospital-dial"
                  title={`Call ${topHospitalQuickDial.entry.listing.title} (${topHospitalQuickDial.phone})`}
                  className="min-h-[36px] h-9 px-2.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-rose-500/50 hover:text-rose-600 dark:hover:text-rose-300 transition-colors whitespace-nowrap shrink-0 max-w-[220px]"
                >
                  <Phone className="w-3.5 h-3.5 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                  <span className="truncate">
                    {topHospitalQuickDial.entry.listing.title}
                  </span>
                </a>
              )}
            </div>
          )}

          {/* Bar 2: Unified Sticky Command Bar (L2 Category Pills + Search & Filter Chevron) */}
          <div className="flex items-center gap-2 py-1.5 min-w-0">
            <div
              role="tablist"
              aria-label="Public category filter"
              data-testid="civic-l2-category-bar"
              className="flex flex-1 min-w-0 items-center gap-1.5 overflow-x-auto no-scrollbar overscroll-contain py-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={selectedL2Id === 'all'}
                onClick={() => handleSelectL2('all', null)}
                data-testid="civic-l2-tab-all"
                className={`relative min-h-[38px] h-9.5 px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  selectedL2Id === 'all'
                    ? 'text-[var(--ps-accent-fg)]'
                    : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)] border border-[var(--ps-border)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                }`}
              >
                {selectedL2Id === 'all' && (
                  <motion.span
                    layoutId="civic-l2-active-pill"
                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                    className="absolute inset-0 rounded-full bg-[var(--ps-accent)] shadow-2xs"
                  />
                )}
                <Landmark className="relative z-10 w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="relative z-10">All</span>
                <span className="relative z-10 opacity-80 text-[11px] font-mono">
                  {entries.length}
                </span>
              </button>

              {l2Categories.map((l2) => {
                const count = l2Counts.get(l2.id) || 0;
                const isActive = selectedL2Id === l2.id;
                if (count === 0 && !isActive && entries.length > 0) {
                  return null;
                }
                const accent = l2.accent_color || l2.color_hex;
                return (
                  <button
                    key={l2.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => handleSelectL2(l2.id, l2.slug)}
                    data-testid={`civic-l2-tab-${l2.slug}`}
                    className={`relative min-h-[38px] h-9.5 px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      isActive
                        ? 'text-[var(--ps-accent-fg)]'
                        : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)] border border-[var(--ps-border)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="civic-l2-active-pill"
                        transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                        className="absolute inset-0 rounded-full bg-[var(--ps-accent)] shadow-2xs"
                      />
                    )}
                    <DynamicLucideIcon
                      name={l2.icon_key || l2.icon || 'landmark'}
                      className="relative z-10 w-3.5 h-3.5 shrink-0"
                      style={isActive ? undefined : { color: accent }}
                      aria-hidden={true}
                    />
                    <span className="relative z-10">{l2.display_name}</span>
                    <span className="relative z-10 opacity-80 text-[11px] font-mono">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Right Utility Duo (44px+ touch targets) */}
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setIsSearchOpen((prev) => !prev)}
                aria-label="Search public directory"
                aria-expanded={isSearchOpen}
                data-testid="civic-search-toggle-btn"
                className={`relative inline-flex min-h-[44px] min-w-[44px] h-11 w-11 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                  isSearchOpen || searchQuery.trim()
                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                <Search className="h-4 w-4" aria-hidden="true" />
                {searchQuery.trim() && !isSearchOpen && (
                  <span className="absolute top-2 right-2 h-2 w-2 rounded-full bg-[var(--ps-accent)]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setIsFiltersOpen((prev) => !prev)}
                aria-label="Toggle civic filters"
                aria-expanded={isFiltersOpen}
                data-testid="civic-filters-toggle-btn"
                className={`relative inline-flex min-h-[44px] min-w-[44px] h-11 w-11 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                  isFiltersOpen || activeDrawerFilterCount > 0
                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                <ChevronDown
                  className={`h-4 w-4 transition-transform duration-200 ${
                    isFiltersOpen ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
                {activeDrawerFilterCount > 0 && (
                  <span className="absolute -top-1 -right-1 inline-flex min-w-[18px] h-[18px] px-1 items-center justify-center rounded-full bg-[var(--ps-accent)] text-[10px] font-extrabold text-[var(--ps-accent-fg)]">
                    {activeDrawerFilterCount}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Smooth Inline Expandable Search Bar */}
          <AnimatePresence initial={false}>
            {isSearchOpen && (
              <motion.div
                key="civic-inline-search"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.18, ease: 'easeOut' }}
                className="overflow-hidden"
              >
                <div className="pb-2.5 pt-0.5">
                  <div className="relative">
                    <Search
                      className="w-4 h-4 text-[var(--ps-text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search hospital, school, DC office, helpline..."
                      aria-label="Search public directory"
                      data-testid="civic-directory-search"
                      className="w-full min-h-[44px] h-11 pl-10 pr-11 rounded-xl bg-[var(--ps-surface)] border border-[var(--ps-border)] text-sm text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        aria-label="Clear search"
                        className="absolute right-0.5 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] h-10 w-10 rounded-lg inline-flex items-center justify-center text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                      >
                        <X className="w-4 h-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Default-Collapsed Filter Tray */}
          <AnimatePresence initial={false}>
            {isFiltersOpen && (
              <motion.div
                key="civic-filter-tray"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.2, ease: 'easeOut' }}
                className="overflow-hidden"
              >
                <div
                  data-testid="civic-filter-tray"
                  className="pb-3 pt-1.5 border-t border-[var(--ps-border)]/70 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="w-full sm:w-56 shrink-0">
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
                        triggerClassName="h-11 min-h-[44px]"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => setOnly24x7((prev) => !prev)}
                      aria-pressed={only24x7}
                      data-testid="civic-24x7-toggle"
                      className={`min-h-[44px] h-11 px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                        only24x7
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                          : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)] border-[var(--ps-border)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>24×7 Only</span>
                    </button>

                    {hasActiveFilters && (
                      <button
                        type="button"
                        onClick={handleResetFilters}
                        data-testid="civic-filter-reset-btn"
                        className="min-h-[44px] h-11 px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Reset</span>
                      </button>
                    )}

                    {/* Whisper-thin offline sync status badge */}
                    <div className="ml-auto flex items-center gap-1.5">
                      {lastSyncedAt && (
                        <span
                          data-testid="civic-offline-sync-badge"
                          className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-lg border ${
                            isServingOfflineCache
                              ? 'bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-500/25'
                              : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)] border-[var(--ps-border)]'
                          }`}
                        >
                          {isServingOfflineCache ? (
                            <WifiOff className="w-3 h-3 shrink-0" aria-hidden="true" />
                          ) : (
                            <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                          )}
                          <span>
                            {isServingOfflineCache ? 'Offline cache · ' : 'Synced offline · '}
                            {formatOfflineSyncTime(lastSyncedAt)}
                          </span>
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => void loadCivicDirectory()}
                        aria-label="Refresh civic directory"
                        title="Refresh directory"
                        className="inline-flex min-h-[44px] min-w-[44px] h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                      </button>
                    </div>
                  </div>

                  {/* Dynamic L3 Sub-category Chips inside Filter Tray */}
                  {activeL2Node && activeL3Children.length > 0 && (
                    <div
                      role="tablist"
                      aria-label={`${activeL2Node.display_name} sub-categories`}
                      data-testid="civic-l3-category-bar"
                      className="flex items-center gap-1.5 overflow-x-auto no-scrollbar overscroll-contain pt-0.5"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={selectedL3Id === 'all'}
                        onClick={() => handleSelectL3('all', activeL2Node.slug)}
                        data-testid="civic-l3-tab-all"
                        className={`min-h-[36px] h-9 px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                          selectedL3Id === 'all'
                            ? 'bg-[var(--ps-text)] text-[var(--ps-bg)] shadow-2xs'
                            : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)] border border-[var(--ps-border)] hover:text-[var(--ps-text)]'
                        }`}
                      >
                        <span>All {activeL2Node.display_name}</span>
                        <span className="opacity-75 text-[10px] font-mono">
                          ({l2Counts.get(activeL2Node.id) || 0})
                        </span>
                      </button>

                      {activeL3Children.map((l3) => {
                        const count = l3Counts.get(l3.id) || 0;
                        const isActive = selectedL3Id === l3.id;
                        if (count === 0 && !isActive && entries.length > 0) {
                          return null;
                        }
                        const accent = l3.accent_color || l3.color_hex;
                        return (
                          <button
                            key={l3.id}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            onClick={() => handleSelectL3(l3.id, l3.slug)}
                            data-testid={`civic-l3-tab-${l3.slug}`}
                            className={`min-h-[36px] h-9 px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                              isActive
                                ? 'bg-[var(--ps-text)] text-[var(--ps-bg)] shadow-2xs'
                                : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)] border border-[var(--ps-border)] hover:text-[var(--ps-text)]'
                            }`}
                          >
                            <DynamicLucideIcon
                              name={l3.icon_key || l3.icon || 'tag'}
                              className="w-3 h-3 shrink-0"
                              style={isActive ? undefined : { color: accent }}
                              aria-hidden={true}
                            />
                            <span>{l3.display_name}</span>
                            <span className="opacity-75 text-[10px] font-mono">
                              ({count})
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-6xl px-3 sm:px-6 pt-3 sm:pt-4 space-y-3.5">
        {/* Compact Active Alerts Strip (if any) */}
        {activeAlerts.length > 0 && (
          <section
            aria-label="Live public notices"
            data-testid="civic-live-alert-strip"
            className="flex items-center gap-2 overflow-x-auto no-scrollbar overscroll-contain"
          >
            {activeAlerts.map((entry) => {
              const rawAlert =
                entry.profile?.live_civic_alert ??
                entry.listing.vertical_summary?.live_civic_alert;
              const alertText = typeof rawAlert === 'string' ? rawAlert : '';
              return (
                <button
                  key={entry.listing.id}
                  type="button"
                  onClick={() => setSelectedEntry(entry)}
                  className="shrink-0 max-w-full sm:max-w-md rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 flex items-center gap-2 text-left text-xs text-amber-950 dark:text-amber-200 hover:bg-amber-500/15 transition-colors cursor-pointer"
                >
                  <AlertTriangle
                    className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="truncate">
                    <strong className="font-bold">{entry.listing.title}:</strong>{' '}
                    {alertText}
                  </span>
                </button>
              );
            })}
          </section>
        )}

        {/* Directory Grid */}
        {isLoading ? (
          <ExploreListSkeleton
            count={6}
            className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3"
          />
        ) : errorMessage && filteredEntries.length === 0 ? (
          <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-3">
            <p className="text-sm font-semibold text-[var(--ps-text)]">
              {errorMessage}
            </p>
            <button
              type="button"
              onClick={() => void loadCivicDirectory()}
              className="min-h-[44px] h-11 px-4 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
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
                ? 'Try clearing your search, category filter, locality filter, or 24×7 toggle.'
                : 'Know a helpline, hospital, school, or office that should be listed? Tell the hub team.'}
            </p>
            {!hasActiveFilters ? (
              <Link
                href="/contact"
                data-testid="civic-zero-data-cta"
                className="mt-2 inline-flex min-h-[44px] h-11 items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] shadow-2xs hover:opacity-95 transition-opacity"
              >
                Suggest a public service
              </Link>
            ) : (
              <button
                type="button"
                onClick={handleResetFilters}
                className="mt-2 min-h-[44px] h-11 px-4 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                Reset Filters
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {filteredEntries.map((entry) => {
              const formattedLocality =
                formatLocalityBreadcrumb(
                  entry.listing.locality_id || entry.listing.locality,
                  hubLocalities
                ) || entry.listing.locality;
              const resolvedNode = entry.listing.category_id
                ? categoryById.get(entry.listing.category_id) || null
                : null;
              const cleanNode =
                resolvedNode &&
                !resolvedNode.is_system_root &&
                resolvedNode.slug !== 'public_govt_services'
                  ? resolvedNode
                  : null;
              return (
                <CivicInteractiveCard
                  key={entry.listing.id}
                  entry={entry}
                  formattedLocality={formattedLocality}
                  categoryNode={cleanNode}
                  categoriesFlat={categoriesFlat || []}
                  activeHubName={activeHubName}
                  isSaved={isSaved('listing', entry.listing.id)}
                  isSelected={selectedEntry?.listing.id === entry.listing.id}
                  onOpenSummary={() => setSelectedEntry(entry)}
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
      </main>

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
