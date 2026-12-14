'use client';

import React, { useMemo } from 'react';
import {
  AlertTriangle,
  Bookmark,
  Clock,
  Crosshair,
  FileCheck2,
  MapPin,
  Phone,
  ShieldCheck,
} from 'lucide-react';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { DynamicLucideIcon } from '@/components/ui/DynamicLucideIcon';
import { useSavedInterests } from '@/lib/hooks/useSavedInterests';
import { splitSamplePrefix } from '@/lib/utils/display-title';
import { ShareButton } from '@/components/ui/ShareButton';
import type { NestedCategoryNode } from '@/lib/config/types';
import type { Listing } from '@/lib/types';
import {
  resolveCanonicalCivicDepartmentKey,
  type CanonicalCivicDepartmentKey,
} from '@/lib/verticals/types';
import {
  getCanonicalCivicDepartmentVisual,
  resolveListingBadgeIcon,
} from '@/lib/map/category-pin-icons';
import { DDoodleLogo } from '@/components/ui/DDoodleLogo';
import { resolveListingLogoDisplay } from '@/lib/listings/official-branding';
import { CardLocalityWithDistance } from '@/components/verticals/CardDistanceContext';

export interface CivicMapCardProps {
  item: Listing;
  categoryNode?: NestedCategoryNode | null;
  isSaved: boolean;
  isHovered: boolean;
  isSelected: boolean;
  isMobileLandscape: boolean;
  showOutsideViewportBadge?: boolean;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onOpenCivicSummary: () => void;
  onCenterOnMap: () => void;
  onToggleSave: () => void;
}

const DEPARTMENT_META: Record<
  CanonicalCivicDepartmentKey,
  {
    badgeTone: string;
    iconTone: string;
  }
> = {
  emergency_medical: {
    badgeTone:
      'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/60',
    iconTone:
      'bg-rose-600/12 text-rose-700 border-rose-500/25 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30',
  },
  police_fire: {
    badgeTone:
      'bg-indigo-50 text-indigo-700 border-indigo-200/80 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800/60',
    iconTone:
      'bg-indigo-600/12 text-indigo-700 border-indigo-500/25 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30',
  },
  government_office: {
    badgeTone:
      'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700',
    iconTone:
      'bg-slate-700/12 text-slate-700 border-slate-500/25 dark:bg-slate-400/15 dark:text-slate-200 dark:border-slate-500/30',
  },
  education_public: {
    badgeTone:
      'bg-teal-50 text-teal-800 border-teal-200/80 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-800/60',
    iconTone:
      'bg-teal-600/12 text-teal-700 border-teal-500/25 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/30',
  },
  utility_power_water: {
    badgeTone:
      'bg-amber-50 text-amber-800 border-amber-200/80 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60',
    iconTone:
      'bg-amber-600/12 text-amber-700 border-amber-500/25 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  },
  bank_post: {
    badgeTone:
      'bg-violet-50 text-violet-800 border-violet-200/80 dark:bg-violet-950/40 dark:text-violet-300 dark:border-violet-800/60',
    iconTone:
      'bg-violet-600/12 text-violet-700 border-violet-500/25 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/30',
  },
  public_transport_hub: {
    badgeTone:
      'bg-orange-50 text-orange-800 border-orange-200/80 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-800/60',
    iconTone:
      'bg-orange-600/12 text-orange-700 border-orange-500/25 dark:bg-orange-500/15 dark:text-orange-300 dark:border-orange-500/30',
  },
  religious_worship: {
    badgeTone:
      'bg-indigo-50 text-indigo-700 border-indigo-200/80 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800/60',
    iconTone:
      'bg-indigo-600/12 text-indigo-700 border-indigo-500/25 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30',
  },
  community_hall: {
    badgeTone:
      'bg-teal-50 text-teal-800 border-teal-200/80 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-800/60',
    iconTone:
      'bg-teal-600/12 text-teal-700 border-teal-500/25 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/30',
  },
};

function sanitizeDialHref(phone: string): string {
  const cleaned = phone.replace(/[^+\d]/g, '');
  return cleaned ? `tel:${cleaned}` : '#';
}

const DUMMY_PHONE_PATTERNS = [
  /^\+?91\s*98620\s*00000$/i,
  /^\+?91\s*90000\s*00000$/i,
  /^\+?91\s*90000\s*99999$/i,
  /^\+?91\s*9000[1-5]\s*\d{5}$/i, // synthetic seed numbers
  /^[0+\s-]+$/,
  /^(\+?91)?\s*0{5,}/,
];

export function isRealDialablePhone(phone: string | null | undefined): boolean {
  if (!phone || typeof phone !== 'string') return false;
  const trimmed = phone.trim();
  if (!trimmed || /^(n\/a|na|none|null|nil|-+|—+|0+)$/i.test(trimmed)) {
    return false;
  }
  for (const pat of DUMMY_PHONE_PATTERNS) {
    if (pat.test(trimmed)) return false;
  }
  const digitsOnly = trimmed.replace(/\D/g, '');
  if (digitsOnly.length < 5) return false;
  if (/^(\d)\1+$/.test(digitsOnly)) return false;
  return true;
}

export function extractPrimaryCallablePhone(item: Listing): string | null {
  const summary = item.vertical_summary || {};
  const summaryPhone =
    typeof summary.primary_phone === 'string' ? summary.primary_phone.trim() : '';
  if (isRealDialablePhone(summaryPhone)) return summaryPhone;

  const contactPhone =
    typeof item.contactPhone === 'string' ? item.contactPhone.trim() : '';
  if (isRealDialablePhone(contactPhone)) return contactPhone;

  return null;
}

export function CivicMapCard({
  item,
  categoryNode,
  isSaved,
  isHovered,
  isSelected,
  isMobileLandscape,
  showOutsideViewportBadge = false,
  onMouseEnter,
  onMouseLeave,
  onOpenCivicSummary,
  onCenterOnMap,
  onToggleSave,
}: CivicMapCardProps) {
  const { categoriesFlat } = useAppConfig();
  const summary = item.vertical_summary || {};
  const deptKey = resolveCanonicalCivicDepartmentKey(
    summary.department_type,
    summary as Record<string, unknown>,
    item.subcategory || item.publicPlaceDetails?.placeType || null,
    item.title
  );
  const deptVisual = getCanonicalCivicDepartmentVisual(
    summary.department_type,
    summary as Record<string, unknown>,
    item.subcategory || item.publicPlaceDetails?.placeType || null,
    item.title
  );

  const resolvedCategoryNode = useMemo(() => {
    if (categoryNode) return categoryNode;
    if (!item.category_id || !categoriesFlat?.length) return null;
    return (
      categoriesFlat.find(
        (c) => c.id === item.category_id && !c.is_system_root && c.slug !== 'public_govt_services'
      ) || null
    );
  }, [categoryNode, item.category_id, categoriesFlat]);

  const badgeResolved = useMemo(
    () => resolveListingBadgeIcon(item, categoriesFlat),
    [item, categoriesFlat]
  );

  const innermostLabel =
    resolvedCategoryNode?.display_name ||
    (badgeResolved.isLeafCategory && badgeResolved.label
      ? badgeResolved.label
      : deptVisual.label);
  const innermostIconKey =
    (resolvedCategoryNode &&
      (resolvedCategoryNode.icon_key || resolvedCategoryNode.icon)) ||
    badgeResolved.iconKey ||
    deptVisual.iconKey;

  const deptTones = DEPARTMENT_META[deptKey];
  const dept = {
    label: innermostLabel,
    icon: deptVisual.icon,
    badgeTone: deptTones.badgeTone,
    iconTone: deptTones.iconTone,
  };
  const DeptIcon = dept.icon;
  const deptType = deptKey;

  const is24x7 = Boolean(summary.is_24x7);
  const hasActiveAlert = Boolean(summary.has_active_alert);
  const helplineCount = Number(summary.helpline_count || 0);
  const checklistCount = Number(summary.checklist_count || 0);
  const primaryPhone = extractPrimaryCallablePhone(item);

  const { isSaved: isUnifiedSaved, toggleSave: toggleUnifiedSave } =
    useSavedInterests();
  const effectiveSaved = isSaved || isUnifiedSaved('listing', item.id);

  return (
    <div
      data-testid={`civic-map-card-${item.id}`}
      data-listing-id={item.id}
      data-listing-vertical="public_civic"
      data-selected={isSelected ? 'true' : 'false'}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onClick={onOpenCivicSummary}
      className={`group relative w-full min-w-0 max-w-[440px] mx-auto rounded-xl border transition-all duration-150 ease-out cursor-pointer ${
        isMobileLandscape ? 'p-2.5 gap-2' : 'p-2.5 sm:p-3 gap-2'
      } flex flex-col justify-between bg-slate-50/90 dark:bg-slate-900/95 ${
        isSelected
          ? 'border-slate-700 dark:border-teal-400 ring-1 ring-slate-700/30 dark:ring-teal-400/30 shadow-sm'
          : isHovered
            ? 'border-slate-500/70 dark:border-slate-600 shadow-sm'
            : 'border-slate-200/90 dark:border-slate-800 hover:border-slate-400/80 dark:hover:border-slate-700 shadow-2xs'
      }`}
    >
      {/* Top Row: Civic Emblem + Official Badges + Quick Map/Save Icons */}
      <div className="flex items-start gap-2.5">
        {(() => {
          const logoDisplay = resolveListingLogoDisplay(item);
          if (logoDisplay.useOfficialDDoodleLogo) {
            return (
              <div
                role="img"
                aria-label={`${item.title} — Official DD oodle`}
                data-testid="ddoodle-official-logo"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)]"
              >
                <DDoodleLogo variant="icon" size={26} />
              </div>
            );
          }
          if (logoDisplay.isOfficial && logoDisplay.customLogoUrl) {
            return (
              <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={logoDisplay.customLogoUrl}
                  alt={item.title}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              </div>
            );
          }
          return (
            <div
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${dept.iconTone}`}
            >
              {resolvedCategoryNode && innermostIconKey ? (
                <DynamicLucideIcon
                  name={innermostIconKey}
                  className="h-5 w-5"
                  aria-hidden={true}
                />
              ) : (
                <DeptIcon className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
          );
        })()}

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1 min-w-0">
              <span className="inline-flex items-center gap-1 rounded border border-slate-300/80 bg-slate-200/70 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                <ShieldCheck className="h-2.5 w-2.5 text-teal-700 dark:text-teal-400 shrink-0" />
                {deptType === 'education_public'
                  ? 'School / Institution'
                  : 'Official Public Info'}
              </span>

              {is24x7 ? (
                <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                  Open 24×7
                </span>
              ) : (
                <span className="inline-flex items-center gap-0.5 rounded bg-slate-200/50 px-1.5 py-0.5 text-[9px] font-semibold text-slate-600 dark:bg-slate-800/80 dark:text-slate-300">
                  <Clock className="h-2.5 w-2.5 shrink-0" />
                  Office Hours
                </span>
              )}

              {hasActiveAlert && (
                <span
                  title="Active Civic Notice"
                  className="inline-flex items-center gap-1 rounded border border-amber-300/80 bg-amber-50 px-1.5 py-0.5 text-[9px] font-bold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse" />
                  Alert
                </span>
              )}

              {showOutsideViewportBadge && (
                <span className="rounded border border-amber-500/20 bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-medium text-amber-700 dark:text-amber-300">
                  Outside View
                </span>
              )}
            </div>

          </div>

          {(() => {
            const clean = splitSamplePrefix(item.title);
            return (
              <div className="mt-1 flex items-center gap-1.5 min-w-0">
                <h3 className="line-clamp-1 text-xs sm:text-sm font-bold tracking-tight text-slate-900 dark:text-slate-50 group-hover:text-teal-700 dark:group-hover:text-teal-300 transition-colors min-w-0">
                  {clean.title}
                </h3>
                {clean.isSample && (
                  <span className="shrink-0 rounded border border-slate-300/70 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Sample
                  </span>
                )}
              </div>
            );
          })()}

          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600 dark:text-slate-400">
            <span className="inline-flex items-center gap-1 min-w-0">
              <MapPin className="h-3 w-3 shrink-0 text-slate-400" />
              <CardLocalityWithDistance locality={item.locality} />
            </span>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span className="truncate text-[10px] font-semibold text-slate-500 dark:text-slate-400">
              {dept.label}
            </span>
          </div>
        </div>
      </div>

      {/* Lightweight Metadata Strip (Helplines & Document Checklists count — zero price/cart clutter) */}
      {(helplineCount > 0 || checklistCount > 0 || hasActiveAlert) && (
        <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-600 dark:text-slate-400">
          {helplineCount > 0 && (
            <span className="inline-flex items-center gap-1 font-semibold">
              <Phone className="h-3 w-3 text-teal-700 dark:text-teal-400" />
              {helplineCount} {helplineCount === 1 ? 'Helpline' : 'Helplines'}
            </span>
          )}
          {checklistCount > 0 && (
            <span className="inline-flex items-center gap-1 font-semibold">
              <FileCheck2 className="h-3 w-3 text-slate-500 dark:text-slate-400" />
              {checklistCount}{' '}
              {checklistCount === 1 ? 'Doc Checklist' : 'Doc Checklists'}
            </span>
          )}
          {hasActiveAlert && (
            <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-300">
              <AlertTriangle className="h-3 w-3 shrink-0" />
              Live Notice Inside
            </span>
          )}
        </div>
      )}

      {/* v26b: ONE action row — Call · Share · Bookmark · Focus */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex items-center justify-between gap-1.5 pt-2.5 border-t border-slate-200/80 dark:border-slate-800"
      >
        <div className="flex items-center gap-1.5">
          <ShareButton
            compact
            title={splitSamplePrefix(item.title).title}
            text={`${splitSamplePrefix(item.title).title} (${item.locality}) — Public Helpline on DD oodle`}
            url={`/explore?civic=${encodeURIComponent(item.id)}`}
            verticalBadge="Civic & Emergency"
            categoryLabel={dept.label}
            locality={item.locality}
            priceLabel={is24x7 ? '24×7 Helpline' : 'Official Office'}
            isVerified={true}
            label={`Share ${splitSamplePrefix(item.title).title}`}
            testId={`share-civic-${item.id}`}
          />

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleSave();
              void toggleUnifiedSave('listing', item.id);
            }}
            aria-label={effectiveSaved ? 'Remove from saved' : 'Save public service'}
            title={effectiveSaved ? 'Saved' : 'Save'}
            className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border transition-colors cursor-pointer ${
              effectiveSaved
                ? 'border-teal-600 bg-teal-500/10 text-teal-600 dark:text-teal-300'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Bookmark
              className={`h-3.5 w-3.5 ${effectiveSaved ? 'fill-current' : ''}`}
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onCenterOnMap();
            }}
            aria-label={`Locate ${item.title} on map`}
            title="Locate on Map"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
          >
            <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        {primaryPhone && sanitizeDialHref(primaryPhone) !== '#' ? (
          <a
            href={sanitizeDialHref(primaryPhone)}
            onClick={(e) => e.stopPropagation()}
            aria-label={`Call ${item.title} at ${primaryPhone}`}
            data-testid={`civic-quick-call-${item.id}`}
            className={`inline-flex h-8 sm:h-9 flex-1 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold shadow-2xs transition whitespace-nowrap ${
              deptType === 'emergency_medical' || deptType === 'police_fire'
                ? 'bg-rose-600 text-white hover:bg-rose-700'
                : 'bg-slate-800 text-white hover:bg-slate-900 dark:bg-teal-700 dark:hover:bg-teal-600'
            }`}
          >
            <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Call</span>
          </a>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenCivicSummary();
            }}
            data-testid={`civic-view-info-${item.id}`}
            className="inline-flex h-8 sm:h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-slate-800 px-3 text-xs font-semibold text-white shadow-2xs transition hover:bg-slate-900 dark:bg-teal-700 dark:hover:bg-teal-600 cursor-pointer whitespace-nowrap"
          >
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">View Info &amp; Map</span>
          </button>
        )}
      </div>
    </div>
  );
}

export default CivicMapCard;

