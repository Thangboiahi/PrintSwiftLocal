'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BadgeCheck,
  Building2,
  CheckCircle2,
  Clock,
  Check,
  Crown,
  ExternalLink,
  Eye,
  FileText,
  Gift,
  Loader2,
  Lock,
  MapPin,
  Megaphone,
  MessageCircle,
  Phone,
  RefreshCw,
  Search,
  ShieldCheck,
  Store,
  Truck,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import { isRealHubUuid } from '@/lib/config/types';
import {
  useConfirmDialogState,
  type ConfirmDialogVariant,
} from '@/components/ui/ConfirmDialog';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import {
  ResponsiveTableScroll,
  WorkspaceTableToolbar,
} from '@/components/ui/ResponsiveTableWrapper';
import { useAuth } from '@/lib/auth';
import type { ServiceHubRecord } from '@/lib/config/types';
import {
  formatDbEnumLabel,
  formatVehicleTypeLabel,
} from '@/lib/formatters/enum-labels';
import { useAppStatus } from '@/lib/hooks/useAppStatus';
import { useModalLock } from '@/hooks/useModalLock';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { buildContextualWhatsAppUrl } from '@/lib/utils/whatsapp';
import {
  ManualSubscriptionModal,
  type ManualSubscriptionTargetUser,
} from '@/components/workspaces/superadmin/ManualSubscriptionModal';
import {
  deriveUserHats,
  formatShortExpiryDate,
  isAddonPlanMeta,
  isPendingPaymentIntentStatus,
  isSubscriptionPaymentPurpose,
  resolvePlanRequiredPartnerHat,
  summarizeUserSubscriptions,
  type RawPendingPaymentIntentRecord,
  type RawUserSubscriptionRecord,
  type SubscriptionPlanLite,
  type UserHatsSummary,
  type UserSubscriptionsSummary,
} from '@/lib/admin/user-roles-and-subs';

export type PartnerApplicationStatus =
  | 'submitted'
  | 'under_review'
  | 'changes_requested'
  | 'approved'
  | 'rejected';

export type PartnerApplicationTrack =
  | 'business_owner'
  | 'driver'
  | 'advertiser';

interface KycDocumentEntry {
  doc_type: string;
  label: string;
  storage_path: string;
  bucket_id?: string;
  uploaded_at?: string;
}

interface PartnerApplicationRecord {
  id: string;
  application_code: string;
  applicant_id: string;
  hub_id: string;
  application_type: PartnerApplicationTrack;
  status: PartnerApplicationStatus;
  full_name: string;
  phone: string;
  whatsapp_number: string | null;
  preferred_contact: 'whatsapp' | 'phone';
  locality: string | null;
  business_name: string | null;
  business_vertical: string | null;
  vehicle_type: string | null;
  vehicle_reg_no: string | null;
  organization_name: string | null;
  registration_fee_inr: number;
  fee_acknowledged: boolean;
  referral_code_used: string | null;
  kyc_documents: KycDocumentEntry[];
  applicant_notes: string | null;
  reviewer_id: string | null;
  reviewer_notes: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PartnerApplicationsPanelProps {
  /** When provided, restricts applications to this single service hub. Omit for global Super-Admin desk. */
  hubId?: string | null;
  hubs?: ServiceHubRecord[];
  /** Explicitly unlocks Superadmin-only controls like manual subscription assignment. */
  isSuperAdmin?: boolean;
  onPendingCountChange?: (count: number) => void;
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

const STATUS_OPTIONS: Array<{
  id: 'all' | PartnerApplicationStatus;
  label: string;
}> = [
  { id: 'all', label: 'All' },
  { id: 'submitted', label: 'Submitted' },
  { id: 'under_review', label: 'Under Review' },
  { id: 'changes_requested', label: 'Changes Requested' },
  { id: 'approved', label: 'Approved' },
  { id: 'rejected', label: 'Rejected' },
];

const TRACK_OPTIONS: Array<{
  id: 'all' | PartnerApplicationTrack;
  label: string;
}> = [
  { id: 'all', label: 'All Tracks' },
  { id: 'business_owner', label: 'Business' },
  { id: 'driver', label: 'Driver' },
  { id: 'advertiser', label: 'Advertiser' },
];

function getTrackMeta(track: PartnerApplicationTrack) {
  switch (track) {
    case 'driver':
      return {
        label: 'Driver / Rider',
        icon: Truck,
        pillClass:
          'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
      };
    case 'advertiser':
      return {
        label: 'Advertiser',
        icon: Megaphone,
        pillClass:
          'bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-500/25',
      };
    default:
      return {
        label: 'Business Owner',
        icon: Store,
        pillClass:
          'bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/25',
      };
  }
}

function getStatusBadge(status: PartnerApplicationStatus): {
  label: string;
  cls: string;
} {
  switch (status) {
    case 'approved':
      return {
        label: 'Approved',
        cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
      };
    case 'under_review':
      return {
        label: 'Under Review',
        cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
      };
    case 'changes_requested':
      return {
        label: 'Changes Requested',
        cls: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35',
      };
    case 'rejected':
      return {
        label: 'Rejected',
        cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
      };
    default:
      return {
        label: 'Submitted',
        cls: 'bg-[var(--ps-accent)]/12 text-[var(--ps-accent)] border-[var(--ps-accent)]/30',
      };
  }
}

const KYC_DOC_TYPE_LABELS: Record<string, string> = {
  gov_id: 'Government ID',
  aadhaar: 'Aadhaar Card',
  pan_card: 'PAN Card',
  driving_license: 'Driving License',
  vehicle_rc: 'Vehicle Registration (RC)',
  vehicle_photo: 'Vehicle Photo',
  storefront_photo: 'Storefront Photo',
  trade_license: 'Trade License',
  gst_certificate: 'GST Certificate',
  selfie: 'Applicant Photo',
  address_proof: 'Address Proof',
  document: 'Verification Document',
};

function formatKycDocLabel(label: string, docType: string): string {
  const cleanLabel = label.trim();
  const key = (cleanLabel || docType).trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (KYC_DOC_TYPE_LABELS[key]) return KYC_DOC_TYPE_LABELS[key];
  if (cleanLabel && !cleanLabel.includes('_')) return cleanLabel;
  return formatDbEnumLabel(cleanLabel || docType, 'Verification Document');
}

function normalizeKycDocs(raw: unknown): KycDocumentEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: KycDocumentEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const storagePath = String(obj.storage_path || '').trim();
    if (!storagePath) continue;
    const rawDocType = String(obj.doc_type || 'document');
    const rawLabel = String(obj.label || rawDocType || 'Verification Document');
    out.push({
      doc_type: rawDocType,
      label: formatKycDocLabel(rawLabel, rawDocType),
      storage_path: storagePath,
      bucket_id: obj.bucket_id ? String(obj.bucket_id) : 'kyc-documents',
      uploaded_at: obj.uploaded_at ? String(obj.uploaded_at) : undefined,
    });
  }
  return out;
}

export function PartnerApplicationsPanel({
  hubId = null,
  hubs = [],
  isSuperAdmin: isSuperAdminProp = false,
  onPendingCountChange,
  onNotice,
}: PartnerApplicationsPanelProps) {
  const { session, role: authRole, realRole, actual_role } = useAuth();
  const isSuperAdmin =
    isSuperAdminProp ||
    String(realRole || actual_role || authRole || '').toLowerCase() ===
      'super_admin';
  const { setStatus } = useAppStatus();
  const { confirm: confirmDialog, dialog: confirmModal } =
    useConfirmDialogState();

  const [applications, setApplications] = useState<PartnerApplicationRecord[]>(
    []
  );
  const [partnerSummaryMap, setPartnerSummaryMap] = useState<
    Record<
      string,
      {
        hats: UserHatsSummary;
        subs: UserSubscriptionsSummary;
      }
    >
  >({});
  const [assignTargetUser, setAssignTargetUser] =
    useState<ManualSubscriptionTargetUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    'all' | PartnerApplicationStatus
  >('all');
  const [trackFilter, setTrackFilter] = useState<
    'all' | PartnerApplicationTrack
  >('all');
  const [hubFilter, setHubFilter] = useState<string>('all');

  const [selectedApp, setSelectedApp] =
    useState<PartnerApplicationRecord | null>(null);
  const [reviewerNotes, setReviewerNotes] = useState('');
  const [startingPlanId, setStartingPlanId] = useState<string>('none');
  // v40-F1: optional Founding Partner enrollment on approval (Super Admin only).
  const [enrollFoundingOnApprove, setEnrollFoundingOnApprove] = useState<boolean>(false);
  const [startingPlanOptions, setStartingPlanOptions] = useState<
    Array<{ id: string; title: string; priceInr: number; durationDays: number }>
  >([]);
  const [isSubmittingReview, setIsSubmittingReview] = useState(false);

  const [previewLoadingPath, setPreviewLoadingPath] = useState<string | null>(
    null
  );
  const [activePreview, setActivePreview] = useState<{
    label: string;
    storagePath: string;
    signedUrl: string;
    expiresInSeconds: number;
    isPdf: boolean;
  } | null>(null);

  const closeDetailModal = useCallback(() => {
    if (!isSubmittingReview) {
      setSelectedApp(null);
      setActivePreview(null);
    }
  }, [isSubmittingReview]);

  useModalLock(Boolean(selectedApp), closeDetailModal);

  const hubMap = useMemo(() => {
    const map = new Map<string, ServiceHubRecord>();
    for (const h of hubs) {
      map.set(h.id, h);
    }
    return map;
  }, [hubs]);

  const hubFilterOptions: CustomSelectOption[] = useMemo(() => {
    const list: CustomSelectOption[] = [
      { value: 'all', label: 'All Service Hubs' },
    ];
    for (const h of hubs) {
      list.push({
        value: h.id,
        label: h.name,
        description: h.state,
      });
    }
    return list;
  }, [hubs]);

  const fetchApplications = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setLoadError(null);
    try {
      let query = supabase
        .from('partner_applications')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(250);

      if (isRealHubUuid(hubId)) {
        query = query.eq('hub_id', hubId);
      }

      const { data, error } = await query;
      if (error) {
        setLoadError(error.message);
        return;
      }

      const rows: PartnerApplicationRecord[] = ((data ?? []) as Record<
        string,
        unknown
      >[]).map((r) => ({
        id: String(r.id),
        application_code: String(r.application_code || ''),
        applicant_id: String(r.applicant_id || ''),
        hub_id: String(r.hub_id || ''),
        application_type: (r.application_type ||
          'business_owner') as PartnerApplicationTrack,
        status: (r.status || 'submitted') as PartnerApplicationStatus,
        full_name: String(r.full_name || ''),
        phone: String(r.phone || ''),
        whatsapp_number: r.whatsapp_number ? String(r.whatsapp_number) : null,
        preferred_contact:
          r.preferred_contact === 'phone' ? 'phone' : 'whatsapp',
        locality: r.locality ? String(r.locality) : null,
        business_name: r.business_name ? String(r.business_name) : null,
        business_vertical: r.business_vertical
          ? String(r.business_vertical)
          : null,
        vehicle_type: r.vehicle_type ? String(r.vehicle_type) : null,
        vehicle_reg_no: r.vehicle_reg_no ? String(r.vehicle_reg_no) : null,
        organization_name: r.organization_name
          ? String(r.organization_name)
          : null,
        registration_fee_inr: Number(r.registration_fee_inr ?? 0),
        fee_acknowledged: Boolean(r.fee_acknowledged),
        referral_code_used: r.referral_code_used
          ? String(r.referral_code_used)
          : null,
        kyc_documents: normalizeKycDocs(r.kyc_documents),
        applicant_notes: r.applicant_notes ? String(r.applicant_notes) : null,
        reviewer_id: r.reviewer_id ? String(r.reviewer_id) : null,
        reviewer_notes: r.reviewer_notes ? String(r.reviewer_notes) : null,
        reviewed_at: r.reviewed_at ? String(r.reviewed_at) : null,
        created_at: String(r.created_at || new Date().toISOString()),
        updated_at: String(r.updated_at || new Date().toISOString()),
      }));

      setApplications(rows);
      const pendingCount = rows.filter(
        (row) => row.status === 'submitted' || row.status === 'under_review'
      ).length;
      onPendingCountChange?.(pendingCount);

      // Load multi-hat & multi-active subscription summaries using shared helpers
      const applicantIds = Array.from(
        new Set(rows.map((r) => r.applicant_id).filter(Boolean))
      );
      if (applicantIds.length > 0 && isSuperAdmin) {
        const [
          subsSettled,
          plansSettled,
          pendingIntentsSettled,
          profilesSettled,
          driversSettled,
          listingsSettled,
          staffDelSettled,
        ] = await Promise.allSettled([
          supabase
            .from('user_subscriptions')
            .select(
              'id, user_id, plan_id, status, starts_at, created_at, ends_at, expires_at, stack_quantity, parent_subscription_id, listing_id, updated_at'
            )
            .in('user_id', applicantIds)
            .in('status', [
              'active',
              'trialing',
              'pending',
              'pending_payment',
              'expired',
            ])
            .order('updated_at', { ascending: false }),
          supabase
            .from('subscription_plans')
            .select(
              'id, title, name, slug, info, is_addon, is_active, is_default_free, plan_scope, addon_type, applicable_roles, price_inr, duration_days'
            )
            .order('price_inr', { ascending: true }),
          supabase
            .from('payment_intents')
            .select(
              'id, user_id, purpose, status, intent_code, upi_utr_ref, reference_id, amount_inr, created_at'
            )
            .in('user_id', applicantIds)
            .in('status', [
              'pending',
              'pending_manual',
              'submitted',
              'pending_verification',
              'awaiting_payment',
            ])
            .order('created_at', { ascending: false }),
          supabase
            .from('profiles')
            .select('id, role, is_super_admin')
            .in('id', applicantIds),
          supabase
            .from('drivers')
            .select('profile_id, kyc_verified, kyc_status, is_active')
            .in('profile_id', applicantIds),
          supabase
            .from('listings')
            .select('owner_id')
            .in('owner_id', applicantIds),
          supabase
            .from('staff_delegations')
            .select('staff_id, listing_id, status')
            .in('staff_id', applicantIds)
            .eq('status', 'active'),
        ]);

        const planById = new Map<string, SubscriptionPlanLite>();
        const basePlansList: Array<{
          id: string;
          title: string;
          priceInr: number;
          durationDays: number;
        }> = [];
        const rawPlans =
          plansSettled.status === 'fulfilled' &&
          !plansSettled.value.error &&
          Array.isArray(plansSettled.value.data)
            ? (plansSettled.value.data as Array<Record<string, unknown>>)
            : [];
        for (const p of rawPlans) {
          const id = String(p.id || '');
          if (!id) continue;
          const title = String(p.title || p.name || 'Active Plan').trim();
          const planScope = typeof p.plan_scope === 'string' ? p.plan_scope : null;
          const isAddonFlag = isAddonPlanMeta({
            is_addon: p.is_addon === true,
            plan_scope: planScope,
          });
          const lite: SubscriptionPlanLite = {
            id,
            slug: typeof p.slug === 'string' ? p.slug : null,
            name: typeof p.name === 'string' ? p.name : null,
            title,
            info: typeof p.info === 'string' ? p.info : null,
            price_inr: Math.max(0, Number(p.price_inr ?? 0)),
            duration_days: Math.max(1, Number(p.duration_days ?? 30)),
            is_addon: isAddonFlag,
            is_default_free: p.is_default_free === true,
            plan_scope: planScope,
            addon_type: typeof p.addon_type === 'string' ? p.addon_type : null,
            applicable_roles: Array.isArray(p.applicable_roles)
              ? (p.applicable_roles as string[]).map((v) => String(v))
              : null,
          };
          planById.set(id, lite);
          if (
            p.is_active !== false &&
            !isAddonFlag &&
            p.is_default_free !== true
          ) {
            basePlansList.push({
              id,
              title,
              priceInr: lite.price_inr ?? 0,
              durationDays: lite.duration_days ?? 30,
            });
          }
        }
        setStartingPlanOptions(basePlansList);

        const subsByUser = new Map<string, RawUserSubscriptionRecord[]>();
        const subById = new Map<string, RawUserSubscriptionRecord>();
        const rawSubs =
          subsSettled.status === 'fulfilled' &&
          !subsSettled.value.error &&
          Array.isArray(subsSettled.value.data)
            ? (subsSettled.value.data as Array<Record<string, unknown>>)
            : [];
        for (const s of rawSubs) {
          const uid = String(s.user_id || '');
          if (!uid) continue;
          const pid = s.plan_id ? String(s.plan_id) : null;
          const rec: RawUserSubscriptionRecord = {
            id: String(s.id || `${uid}-${pid || 'sub'}`),
            user_id: uid,
            plan_id: pid,
            status: typeof s.status === 'string' ? s.status : null,
            starts_at: typeof s.starts_at === 'string' ? s.starts_at : null,
            created_at: typeof s.created_at === 'string' ? s.created_at : null,
            ends_at: typeof s.ends_at === 'string' ? s.ends_at : null,
            expires_at: typeof s.expires_at === 'string' ? s.expires_at : null,
            updated_at: typeof s.updated_at === 'string' ? s.updated_at : null,
            stack_quantity:
              typeof s.stack_quantity === 'number'
                ? s.stack_quantity
                : Number(s.stack_quantity ?? 1),
            parent_subscription_id:
              typeof s.parent_subscription_id === 'string'
                ? s.parent_subscription_id
                : null,
            listing_id: typeof s.listing_id === 'string' ? s.listing_id : null,
            plan: pid ? (planById.get(pid) ?? null) : null,
          };
          const arr = subsByUser.get(uid) ?? [];
          arr.push(rec);
          subsByUser.set(uid, arr);
          if (rec.id) subById.set(rec.id, rec);
        }

        const pendingIntentsByUser = new Map<
          string,
          RawPendingPaymentIntentRecord[]
        >();
        const rawIntents =
          pendingIntentsSettled.status === 'fulfilled' &&
          !pendingIntentsSettled.value.error &&
          Array.isArray(pendingIntentsSettled.value.data)
            ? (pendingIntentsSettled.value.data as Array<
                Record<string, unknown>
              >)
            : [];
        for (const row of rawIntents) {
          const uid = String(row.user_id || '');
          const purpose =
            typeof row.purpose === 'string' ? row.purpose : null;
          const status =
            typeof row.status === 'string' ? row.status : null;
          if (
            !uid ||
            !isSubscriptionPaymentPurpose(purpose) ||
            !isPendingPaymentIntentStatus(status)
          ) {
            continue;
          }
          const refId =
            typeof row.reference_id === 'string' ? row.reference_id : null;
          const matchedSub = refId ? subById.get(refId) : undefined;
          const matchedPlan = refId
            ? (planById.get(refId) ??
              (matchedSub?.plan_id
                ? planById.get(matchedSub.plan_id)
                : undefined))
            : undefined;
          const list = pendingIntentsByUser.get(uid) ?? [];
          list.push({
            id: String(row.id || ''),
            user_id: uid,
            purpose,
            status,
            intent_code:
              typeof row.intent_code === 'string' ? row.intent_code : null,
            upi_utr_ref:
              typeof row.upi_utr_ref === 'string' ? row.upi_utr_ref : null,
            reference_id: refId,
            plan_id: matchedPlan?.id ?? matchedSub?.plan_id ?? null,
            plan_title: matchedPlan?.title || matchedPlan?.name || null,
            amount_inr:
              typeof row.amount_inr === 'number'
                ? row.amount_inr
                : row.amount_inr != null
                  ? Number(row.amount_inr)
                  : null,
            created_at:
              typeof row.created_at === 'string' ? row.created_at : null,
          });
          pendingIntentsByUser.set(uid, list);
        }

        const profileById = new Map<
          string,
          { role: string; isSuperAdminFlag: boolean }
        >();
        if (
          profilesSettled.status === 'fulfilled' &&
          !profilesSettled.value.error &&
          Array.isArray(profilesSettled.value.data)
        ) {
          for (const pr of profilesSettled.value.data as Array<
            Record<string, unknown>
          >) {
            const id = String(pr.id || '');
            if (!id) continue;
            const role = String(pr.role || 'visitor').trim().toLowerCase();
            profileById.set(id, {
              role,
              isSuperAdminFlag: Boolean(
                pr.is_super_admin === true || role === 'super_admin'
              ),
            });
          }
        }

        const verifiedDriverUsers = new Set<string>();
        if (
          driversSettled.status === 'fulfilled' &&
          !driversSettled.value.error &&
          Array.isArray(driversSettled.value.data)
        ) {
          for (const d of driversSettled.value.data as Array<
            Record<string, unknown>
          >) {
            const pid = String(d.profile_id || '');
            const verified = Boolean(
              d.kyc_verified === true ||
                String(d.kyc_status || '').toLowerCase() === 'verified'
            );
            if (pid && d.is_active !== false && verified) {
              verifiedDriverUsers.add(pid);
            }
          }
        }

        const ownedListingsByUser = new Map<string, number>();
        if (
          listingsSettled.status === 'fulfilled' &&
          !listingsSettled.value.error &&
          Array.isArray(listingsSettled.value.data)
        ) {
          for (const row of listingsSettled.value.data as Array<
            Record<string, unknown>
          >) {
            const oid = String(row.owner_id || '');
            if (!oid) continue;
            ownedListingsByUser.set(
              oid,
              (ownedListingsByUser.get(oid) ?? 0) + 1
            );
          }
        }

        const staffCountByUser = new Map<string, number>();
        if (
          staffDelSettled.status === 'fulfilled' &&
          !staffDelSettled.value.error &&
          Array.isArray(staffDelSettled.value.data)
        ) {
          const listingSetByStaff = new Map<string, Set<string>>();
          for (const row of staffDelSettled.value.data as Array<
            Record<string, unknown>
          >) {
            const sid = String(row.staff_id || '');
            const lid = String(row.listing_id || '');
            if (!sid) continue;
            const set = listingSetByStaff.get(sid) ?? new Set<string>();
            set.add(lid || String(set.size));
            listingSetByStaff.set(sid, set);
          }
          for (const [sid, set] of listingSetByStaff.entries()) {
            staffCountByUser.set(sid, set.size);
          }
        }

        const approvedTracksByUser = new Map<string, Set<string>>();
        for (const appRow of rows) {
          if (appRow.status !== 'approved' || !appRow.applicant_id) continue;
          const set =
            approvedTracksByUser.get(appRow.applicant_id) ?? new Set<string>();
          set.add(appRow.application_type);
          approvedTracksByUser.set(appRow.applicant_id, set);
        }

        const now = new Date();
        const nextSummaryMap: Record<
          string,
          { hats: UserHatsSummary; subs: UserSubscriptionsSummary }
        > = {};
        for (const uid of applicantIds) {
          const subs = summarizeUserSubscriptions(
            subsByUser.get(uid) ?? [],
            now,
            pendingIntentsByUser.get(uid) ?? []
          );
          const prof = profileById.get(uid);
          const hasActiveAdvertiserSub = subs.activeBasePlans.some(
            (p) => resolvePlanRequiredPartnerHat(p) === 'advertiser'
          );
          const hats = deriveUserHats({
            profileRole: prof?.role ?? 'visitor',
            isSuperAdminFlag: prof?.isSuperAdminFlag ?? false,
            ownedListingsCount: ownedListingsByUser.get(uid) ?? 0,
            approvedPartnerTracks: Array.from(
              approvedTracksByUser.get(uid) ?? []
            ),
            hasActiveAdvertiserSub,
            hasVerifiedDriverProfile: verifiedDriverUsers.has(uid),
            activeStaffDelegationsCount: staffCountByUser.get(uid) ?? 0,
          });
          nextSummaryMap[uid] = { hats, subs };
        }
        setPartnerSummaryMap(nextSummaryMap);
      }
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Could not load applications.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [hubId, isSuperAdmin, onPendingCountChange]);

  useEffect(() => {
    queueMicrotask(() => {
      void fetchApplications();
    });
  }, [fetchApplications]);

  const stats = useMemo(() => {
    let submitted = 0;
    let underReview = 0;
    let changesRequested = 0;
    let approved = 0;
    let rejected = 0;
    for (const app of applications) {
      if (app.status === 'submitted') submitted += 1;
      else if (app.status === 'under_review') underReview += 1;
      else if (app.status === 'changes_requested') changesRequested += 1;
      else if (app.status === 'approved') approved += 1;
      else if (app.status === 'rejected') rejected += 1;
    }
    return { submitted, underReview, changesRequested, approved, rejected };
  }, [applications]);

  const filteredApplications = useMemo(() => {
    const q = search.trim().toLowerCase();
    return applications.filter((app) => {
      if (statusFilter !== 'all' && app.status !== statusFilter) return false;
      if (trackFilter !== 'all' && app.application_type !== trackFilter)
        return false;
      if (!hubId && hubFilter !== 'all' && app.hub_id !== hubFilter)
        return false;
      if (!q) return true;
      const hubName = hubMap.get(app.hub_id)?.name || '';
      const haystack = [
        app.application_code,
        app.full_name,
        app.phone,
        app.whatsapp_number || '',
        app.locality || '',
        app.business_name || '',
        app.vehicle_reg_no || '',
        app.vehicle_type || '',
        formatVehicleTypeLabel(app.vehicle_type, ''),
        app.organization_name || '',
        app.referral_code_used || '',
        hubName,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [applications, search, statusFilter, trackFilter, hubId, hubFilter, hubMap]);

  const isPurePayoutDriverRow = useCallback(
    (app: PartnerApplicationRecord): boolean => {
      if (app.application_type !== 'driver') return false;
      const summary = partnerSummaryMap[app.applicant_id];
      if (!summary) return true;
      const hasSubscribableHat =
        summary.hats.hats.includes('owner') ||
        summary.hats.hats.includes('advertiser');
      const hasAnySub = Boolean(
        summary.subs.activeBasePlans.length > 0 ||
          summary.subs.activeAddons.length > 0 ||
          summary.subs.pendingSubscriptions.length > 0
      );
      return !hasSubscribableHat && !hasAnySub;
    },
    [partnerSummaryMap]
  );

  const openPartnerAssignModal = useCallback(
    (app: PartnerApplicationRecord) => {
      const summary = partnerSummaryMap[app.applicant_id];
      const activePlan = summary?.subs.activeBasePlans[0] ?? null;
      const inferredTrack: 'owner' | 'advertiser' | null =
        app.application_type === 'business_owner'
          ? 'owner'
          : app.application_type === 'advertiser'
            ? 'advertiser'
            : summary?.hats.hats.includes('owner')
              ? 'owner'
              : summary?.hats.hats.includes('advertiser')
                ? 'advertiser'
                : null;
      setAssignTargetUser({
        id: app.applicant_id,
        name: app.full_name,
        email: app.business_name || app.phone,
        currentPlanTitle: activePlan?.planTitle ?? null,
        currentPlanEndsAt: activePlan?.effectiveEndsAt ?? null,
        currentStatus: activePlan?.status ?? null,
        activeBaseSubscriptionId: activePlan?.id ?? null,
        activePartnerTrack: inferredTrack,
      });
    },
    [partnerSummaryMap]
  );

  const renderPartnerPlanBadges = useCallback(
    (app: PartnerApplicationRecord, showExpiryOnPrimary = false) => {
      if (isPurePayoutDriverRow(app)) {
        return (
          <span className="inline-flex items-center px-2 py-0.5 rounded-md border border-amber-500/25 bg-amber-500/[0.06] text-[10px] font-semibold text-[var(--ps-text-muted)] whitespace-nowrap">
            Payout Partner
          </span>
        );
      }

      const subs = partnerSummaryMap[app.applicant_id]?.subs;
      const activeBasePlans = subs?.activeBasePlans ?? [];
      const primaryPlan = activeBasePlans[0] ?? null;
      const extraPlansCount = Math.max(0, activeBasePlans.length - 1);
      const pendingSubs = subs?.pendingSubscriptions ?? [];

      const allPlansTooltip = activeBasePlans
        .map(
          (p) =>
            `${p.planTitle}${p.effectiveEndsAt ? ` (Exp ${formatShortExpiryDate(p.effectiveEndsAt)})` : ''}`
        )
        .join(' • ');

      const pendingTooltip = pendingSubs
        .map((p) =>
          [
            p.planTitle,
            p.paymentRefCode ? `Ref ${p.paymentRefCode}` : null,
            p.utrRef ? `UTR ${p.utrRef}` : null,
          ]
            .filter(Boolean)
            .join(' · ')
        )
        .join(' • ');

      return (
        <div className="flex flex-wrap items-center gap-1">
          <span
            title={allPlansTooltip || undefined}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-semibold whitespace-nowrap ${
              primaryPlan
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
            }`}
          >
            <Crown className="w-2.5 h-2.5 shrink-0" />
            <span>
              {primaryPlan
                ? `${primaryPlan.planTitle}${
                    showExpiryOnPrimary && primaryPlan.effectiveEndsAt
                      ? ` · Exp ${formatShortExpiryDate(primaryPlan.effectiveEndsAt)}`
                      : ''
                  }`
                : 'Free Tier'}
            </span>
          </span>

          {extraPlansCount > 0 && (
            <span
              title={allPlansTooltip}
              className="inline-flex items-center px-1.5 py-0.5 rounded-md border border-emerald-500/35 bg-emerald-500/15 text-[10px] font-bold text-emerald-800 dark:text-emerald-200 whitespace-nowrap"
            >
              +{extraPlansCount} Plan{extraPlansCount === 1 ? '' : 's'}
            </span>
          )}

          {pendingSubs.length > 0 && (
            <span
              title={pendingTooltip}
              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md border border-amber-500/40 bg-amber-500/12 text-[10px] font-bold text-amber-800 dark:text-amber-300 whitespace-nowrap"
            >
              <Clock className="w-2.5 h-2.5 shrink-0" />
              <span>
                Pending{pendingSubs.length > 1 ? ` (${pendingSubs.length})` : ''}
              </span>
            </span>
          )}
        </div>
      );
    },
    [isPurePayoutDriverRow, partnerSummaryMap]
  );

  const handleOpenDetail = (app: PartnerApplicationRecord) => {
    setSelectedApp(app);
    setReviewerNotes(app.reviewer_notes || '');
    setStartingPlanId('none');
    setActivePreview(null);
  };

  const handlePreviewKycDoc = async (
    app: PartnerApplicationRecord,
    doc: KycDocumentEntry
  ) => {
    setPreviewLoadingPath(doc.storage_path);
    setStatus('syncing', 'Opening private document preview…');
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      let token = session?.access_token;
      if (!token) {
        const { data } = await supabase.auth.getSession();
        token = data.session?.access_token;
      }
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const res = await fetch('/api/onboarding/kyc-signed-url', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          applicationId: app.id,
          storagePath: doc.storage_path,
        }),
      });

      const payload = (await res.json().catch(() => ({}))) as {
        signedUrl?: string;
        expiresInSeconds?: number;
        error?: string;
      };

      if (!res.ok || !payload.signedUrl) {
        const errText =
          payload.error || 'Could not generate private KYC preview link.';
        setStatus('error', errText);
        onNotice?.({ type: 'error', text: errText });
        return;
      }

      const isPdf = doc.storage_path.toLowerCase().endsWith('.pdf');
      setActivePreview({
        label: doc.label,
        storagePath: doc.storage_path,
        signedUrl: payload.signedUrl,
        expiresInSeconds: payload.expiresInSeconds ?? 120,
        isPdf,
      });
      setStatus('success', 'Private document preview ready (expires in 2 mins)');
    } catch {
      setStatus('error', 'Network error while opening document preview.');
      onNotice?.({
        type: 'error',
        text: 'Network error while opening document preview.',
      });
    } finally {
      setPreviewLoadingPath(null);
    }
  };

  const handleReviewAction = async (
    nextStatus: Exclude<PartnerApplicationStatus, 'submitted'>
  ) => {
    if (!selectedApp || isSubmittingReview) return;

    const cleanNotes = reviewerNotes.trim();
    if (
      (nextStatus === 'changes_requested' || nextStatus === 'rejected') &&
      cleanNotes.length < 4
    ) {
      const msg =
        nextStatus === 'changes_requested'
          ? 'Please enter specific reviewer feedback before requesting changes.'
          : 'Please enter a brief rejection reason before rejecting this application.';
      setStatus('error', msg);
      onNotice?.({ type: 'error', text: msg });
      return;
    }

    const trackMeta = getTrackMeta(selectedApp.application_type);
    const confirmConfig: Record<
      typeof nextStatus,
      {
        title: string;
        description: string;
        caution?: string;
        impactSummary: string[];
        confirmLabel: string;
        variant: ConfirmDialogVariant;
      }
    > = {
      under_review: {
        title: `Mark ${selectedApp.application_code} Under Review?`,
        description: `The applicant (${selectedApp.full_name}) will be notified that our team is actively verifying their ${trackMeta.label} documents and callback details.`,
        impactSummary: [
          `Applicant: ${selectedApp.full_name} (${trackMeta.label})`,
          'Status transitions to Under Review.',
        ],
        confirmLabel: 'Mark Under Review',
        variant: 'info',
      },
      changes_requested: {
        title: `Request Changes on ${selectedApp.application_code}?`,
        description: `The applicant will receive your feedback ("${cleanNotes}") and can re-upload corrected KYC documents right from /onboarding.`,
        caution: 'Application remains paused until the applicant resubmits.',
        impactSummary: [
          `Applicant: ${selectedApp.full_name}`,
          `Reason note: "${cleanNotes}"`,
        ],
        confirmLabel: 'Request Changes',
        variant: 'warning',
      },
      approved: {
        title: `Verify & Approve ${selectedApp.full_name}?`,
        description:
          selectedApp.application_type === 'driver'
            ? `This approves ${selectedApp.application_code} (${trackMeta.label}), activates their verified Pick N Drop driver profile, and stacks Driver access without revoking any existing Owner, Advertiser, or Admin hats.`
            : `This approves ${selectedApp.application_code} (${trackMeta.label}), stacks their operational workspace hat alongside any existing active hats (including Driver), qualifies any linked referral, and schedules automatic KYC document purge.`,
        caution:
          'Confirm all KYC documents and callback checks are complete before granting partner access.',
        impactSummary: [
          `Applicant: ${selectedApp.full_name} (${selectedApp.phone})`,
          `Track: ${trackMeta.label}`,
          selectedApp.application_type === 'driver'
            ? 'Activates Pick N Drop driver hat while preserving any existing Owner/Admin roles.'
            : 'Stacks workspace hat non-destructively & schedules automatic KYC purge.',
        ],
        confirmLabel: 'Verify & Approve',
        variant: 'warning',
      },
      rejected: {
        title: `Reject & Permanently Delete ${selectedApp.application_code}?`,
        description: `The applicant will be notified with your reason ("${cleanNotes}"), and BOTH this application record and ALL uploaded documents will be permanently deleted from Storage and the database.`,
        caution:
          'Permanent deletion — KYC uploads and application record cannot be recovered.',
        impactSummary: [
          `Applicant: ${selectedApp.full_name}`,
          `Rejection reason: "${cleanNotes}"`,
          `KYC files to purge: ${selectedApp.kyc_documents?.length || 0}`,
        ],
        confirmLabel: 'Reject & Delete Permanently',
        variant: 'danger',
      },
    };

    const cfg = confirmConfig[nextStatus];
    const ok = await confirmDialog({
      title: cfg.title,
      description: cfg.description,
      caution: cfg.caution,
      impactSummary: cfg.impactSummary,
      confirmLabel: cfg.confirmLabel,
      variant: cfg.variant,
    });
    if (!ok) return;

    setIsSubmittingReview(true);
    setStatus(
      'saving',
      nextStatus === 'rejected'
        ? 'Purging files & deleting rejected application…'
        : 'Updating application status…'
    );
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (session?.access_token) {
        headers.Authorization = `Bearer ${session.access_token}`;
      }

      const res = await fetch('/api/onboarding/review', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          applicationId: selectedApp.id,
          action: nextStatus,
          reviewerNotes: cleanNotes || undefined,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        deletedFilesCount?: number;
      };

      if (!res.ok) {
        const errMsg = payload.error || 'Failed to review application.';
        setStatus('error', errMsg);
        onNotice?.({ type: 'error', text: errMsg });
        return;
      }

      // If a starting plan was chosen on approval, assign it cleanly via the manual subscription API
      let startingPlanNote = '';
      let startingPlanFailed = false;
      if (
        nextStatus === 'approved' &&
        isSuperAdmin &&
        startingPlanId &&
        startingPlanId !== 'none' &&
        selectedApp.applicant_id
      ) {
        const chosenPlan = startingPlanOptions.find(
          (p) => p.id === startingPlanId
        );
        try {
          const assignRes = await fetch('/api/admin/subscriptions/assign', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              targetUserId: selectedApp.applicant_id,
              planId: startingPlanId,
              assignmentMode: 'partner_trial',
              durationDays: chosenPlan?.durationDays ?? 30,
              reason: `Partner onboarding starting plan (${selectedApp.application_code})`,
            }),
          });
          if (assignRes.ok) {
            startingPlanNote = chosenPlan
              ? ` Starting plan "${chosenPlan.title}" assigned.`
              : ' Starting plan assigned.';
          } else {
            const assignPayload = (await assignRes.json().catch(() => ({}))) as {
              error?: string;
            };
            startingPlanFailed = true;
            startingPlanNote = ` Starting plan was NOT assigned (${assignPayload.error || `HTTP ${assignRes.status}`}). Assign it from the Account Plan Strip.`;
          }
        } catch {
          // Approval already succeeded; admin can assign plan from the Account Plan Strip
          startingPlanFailed = true;
          startingPlanNote =
            ' Starting plan was NOT assigned (network error). Assign it from the Account Plan Strip.';
        }
      }

      let foundingNote = '';
      if (nextStatus === 'approved' && isSuperAdmin && enrollFoundingOnApprove && selectedApp.applicant_id) {
        const { data: fpData, error: fpErr } = await supabase.rpc('grant_founding_partner_status', {
          p_user_id: selectedApp.applicant_id,
          p_notes: `Enrolled on approval of ${selectedApp.application_code}`,
        });
        if (fpErr) {
          startingPlanFailed = true;
          foundingNote = ` Founding Partner enrollment failed (${fpErr.message}).`;
        } else {
          const fp = (fpData || {}) as { number?: number };
          foundingNote = ` Enrolled as Founding Partner #${fp.number ?? '?'}.`;
        }
      }

      const successMsg =
        nextStatus === 'approved'
          ? `${selectedApp.application_code} approved! Partner access unlocked.${startingPlanNote}${foundingNote}`
          : nextStatus === 'rejected'
            ? `${selectedApp.application_code} rejected & removed (${payload.deletedFilesCount ?? 0} file(s) cleared). Applicant notified.`
            : `${selectedApp.application_code} updated to ${getStatusBadge(nextStatus).label}.`;

      const outcome = startingPlanFailed ? 'error' : 'success';
      setStatus(outcome, successMsg);
      onNotice?.({ type: outcome, text: successMsg });
      setSelectedApp(null);
      setStartingPlanId('none');
      setEnrollFoundingOnApprove(false);
      setActivePreview(null);
      await fetchApplications();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to update application.';
      setStatus('error', msg);
      onNotice?.({ type: 'error', text: msg });
    } finally {
      setIsSubmittingReview(false);
    }
  };

  return (
    <div
      data-testid="partner-applications-panel"
      className="space-y-4 min-w-0 max-w-full overflow-x-clip text-[var(--ps-text)]"
    >
      {/* Header + KPI Strip */}
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-[var(--ps-accent)] shrink-0" />
              <h3 className="text-sm font-extrabold tracking-tight text-[var(--ps-text)] truncate">
                Partner, Driver &amp; Advertiser Applications
              </h3>
            </div>
            <p className="text-xs text-[var(--ps-text-muted)] mt-0.5">
              Review partner applications, view private verification documents, and contact applicants directly.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void fetchApplications()}
            disabled={isLoading}
            className="h-8 px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs font-semibold text-[var(--ps-text)] inline-flex items-center gap-1.5 hover:bg-[var(--ps-surface-alt)] disabled:opacity-60 cursor-pointer shrink-0"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {[
            {
              label: 'New Submitted',
              value: stats.submitted,
              tone: 'text-[var(--ps-accent)]',
            },
            {
              label: 'Under Review',
              value: stats.underReview,
              tone: 'text-sky-600 dark:text-sky-400',
            },
            {
              label: 'Changes Req.',
              value: stats.changesRequested,
              tone: 'text-amber-700 dark:text-amber-300',
            },
            {
              label: 'Approved',
              value: stats.approved,
              tone: 'text-emerald-600 dark:text-emerald-400',
            },
            {
              label: 'Rejected',
              value: stats.rejected,
              tone: 'text-rose-600 dark:text-rose-400',
            },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 min-w-0"
            >
              <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)] truncate">
                {stat.label}
              </p>
              <p
                className={`mt-0.5 text-lg font-extrabold tabular-nums ${stat.tone}`}
              >
                {stat.value}
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* Filters & Search Toolbar */}
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 space-y-3">
        <WorkspaceTableToolbar>
          <div className="relative w-full min-w-0 sm:flex-1 sm:min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-[var(--ps-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search code, applicant, phone, business, vehicle reg, referral…"
              data-testid="partner-apps-search-input"
              className="w-full h-9 pl-9 pr-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
            />
          </div>

          {!hubId && hubs.length > 0 && (
            <div className="w-full sm:w-52 shrink-0">
              <CustomSelectModal
                value={hubFilter}
                onChange={setHubFilter}
                options={hubFilterOptions}
                placeholder="Filter by Hub"
              />
            </div>
          )}
        </WorkspaceTableToolbar>

        {/* Scrollable Status & Track Pill Strips */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 max-w-full">
            {STATUS_OPTIONS.map((opt) => {
              const active = statusFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setStatusFilter(opt.id)}
                  className={`h-8 px-2.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] border-[var(--ps-accent)]'
                      : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)] border-[var(--ps-border)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 max-w-full">
            {TRACK_OPTIONS.map((opt) => {
              const active = trackFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTrackFilter(opt.id)}
                  className={`h-8 px-2.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-sky-600 dark:border-sky-600'
                      : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)] border-[var(--ps-border)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {loadError && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="break-words">{loadError}</span>
          </div>
        )}

        {/* Responsive Applications: Stacked Mobile Cards (< md) + Table (>= md / toggleable) */}
        <ResponsiveTableScroll
          minWidthClass="min-w-[780px]"
          mobileViewTestId="partner-apps-mobile"
          mobileHeaderLabel={`${filteredApplications.length} application${filteredApplications.length === 1 ? '' : 's'}`}
          mobileCards={
            isLoading ? (
              <div className="space-y-2.5" aria-busy="true" aria-label="Loading partner applications">
                {[1, 2, 3].map((n) => (
                  <div
                    key={n}
                    className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="dd-shimmer h-4 w-32 rounded-md" />
                      <div className="dd-shimmer h-5 w-20 rounded-full" />
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <div className="dd-shimmer h-5 w-24 rounded-md" />
                      <div className="dd-shimmer h-5 w-28 rounded-md" />
                    </div>
                    <div className="dd-shimmer h-11 w-full rounded-xl" />
                  </div>
                ))}
              </div>
            ) : filteredApplications.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-8 text-center text-xs text-[var(--ps-text-muted)]">
                No partner applications match the current filters.
              </div>
            ) : (
              filteredApplications.map((app) => {
                const trackMeta = getTrackMeta(app.application_type);
                const TrackIcon = trackMeta.icon;
                const statusMeta = getStatusBadge(app.status);
                const hubName = hubMap.get(app.hub_id)?.name || 'Hub';
                const formattedVehicle = formatVehicleTypeLabel(app.vehicle_type, 'Vehicle');
                const entitySummary =
                  app.application_type === 'business_owner'
                    ? app.business_name || 'Business'
                    : app.application_type === 'driver'
                      ? `${formattedVehicle}${app.vehicle_reg_no ? ` (${app.vehicle_reg_no})` : ''}`
                      : app.organization_name || 'Advertiser';

                return (
                  <div
                    key={app.id}
                    data-testid={`partner-app-card-${app.application_code}`}
                    className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2.5"
                  >
                    {/* Row 1: Application Code / Name + Status Badge (never clipped) */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[11px] font-extrabold text-[var(--ps-accent)]">
                            {app.application_code || app.id.slice(0, 8)}
                          </span>
                          <span className="text-[10px] text-[var(--ps-text-muted)] tabular-nums">
                            ·{' '}
                            {new Date(app.created_at).toLocaleDateString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                              year: 'numeric',
                            })}
                          </span>
                        </div>
                        <p className="mt-0.5 text-sm font-extrabold text-[var(--ps-text)] leading-snug break-words">
                          {app.full_name}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 inline-flex items-center px-2.5 py-0.5 rounded-full border text-[10px] font-bold whitespace-nowrap ${statusMeta.cls}`}
                      >
                        {statusMeta.label}
                      </span>
                    </div>

                    {/* Row 2: Metadata Chips (Track, Entity/Vehicle, Locality/Hub, Callback & KYC) */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold ${trackMeta.pillClass}`}
                      >
                        <TrackIcon className="w-3 h-3 shrink-0" />
                        {trackMeta.label}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[11px] font-semibold text-[var(--ps-text)] max-w-full">
                        <span className="truncate">{entitySummary}</span>
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[11px] text-[var(--ps-text-muted)] max-w-full">
                        <MapPin className="w-3 h-3 shrink-0 text-[var(--ps-accent)]" />
                        <span className="truncate">
                          {hubName}
                          {app.locality ? ` · ${app.locality}` : ''}
                        </span>
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[11px] font-semibold text-[var(--ps-text)]">
                        <Lock className="w-3 h-3 text-[var(--ps-accent)]" />
                        {app.kyc_documents.length} KYC file
                        {app.kyc_documents.length === 1 ? '' : 's'}
                      </span>
                      {app.referral_code_used && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-500/12 text-violet-700 dark:text-violet-300 text-[10px] font-mono font-bold">
                          <Gift className="w-3 h-3" />
                          {app.referral_code_used}
                        </span>
                      )}
                      {isSuperAdmin && renderPartnerPlanBadges(app, true)}
                    </div>

                    {/* Account Plan Strip on Approved Partner Cards */}
                    {isSuperAdmin && app.status === 'approved' && (
                      (() => {
                        const isPureDriver = isPurePayoutDriverRow(app);
                        const summary = partnerSummaryMap[app.applicant_id];
                        const activePlans = summary?.subs.activeBasePlans ?? [];
                        return (
                          <div
                            className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-[11px] ${
                              isPureDriver
                                ? 'border-amber-500/25 bg-amber-500/[0.06]'
                                : 'border-emerald-500/25 bg-emerald-500/8'
                            }`}
                          >
                            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--ps-text)] min-w-0 truncate">
                              {isPureDriver ? (
                                <Truck className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                              ) : (
                                <Crown className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                              )}
                              <span className="truncate">
                                {isPureDriver
                                  ? 'Payout Partner'
                                  : activePlans.length > 1
                                    ? `Active: ${activePlans[0].planTitle} (+${activePlans.length - 1} Plan${activePlans.length - 1 === 1 ? '' : 's'})`
                                    : activePlans.length === 1
                                      ? `Active: ${activePlans[0].planTitle}`
                                      : 'Default Free Tier'}
                              </span>
                            </span>
                            {!isPureDriver && app.applicant_id && (
                              <button
                                type="button"
                                onClick={() => openPartnerAssignModal(app)}
                                data-testid={`assign-plan-partner-mobile-${app.application_code}`}
                                className="h-7 px-2.5 rounded-lg border border-emerald-500/35 bg-[var(--ps-surface)] text-[11px] font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 cursor-pointer shrink-0 whitespace-nowrap"
                              >
                                Assign Plan
                              </button>
                            )}
                          </div>
                        );
                      })()
                    )}

                    {/* Row 3: Callback info + Primary Action pinned inside card */}
                    <div className="pt-2 border-t border-[var(--ps-border)]/70 flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 text-[11px] text-[var(--ps-text-muted)]">
                        <span className="font-mono font-semibold text-[var(--ps-text)] block truncate">
                          {app.phone}
                        </span>
                        <span className="text-[10px]">
                          {app.preferred_contact === 'whatsapp' ? 'WhatsApp' : 'Phone'} · ₹
                          {app.registration_fee_inr}
                          {app.fee_acknowledged ? ' ✓' : ''}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {isSuperAdmin &&
                          app.status !== 'approved' &&
                          app.applicant_id &&
                          !isPurePayoutDriverRow(app) && (
                            <button
                              type="button"
                              onClick={() => openPartnerAssignModal(app)}
                              data-testid={`assign-plan-partner-mobile-${app.application_code}`}
                              className="h-8 px-2.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs font-bold text-[var(--ps-text)] inline-flex items-center justify-center gap-1 hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] cursor-pointer shrink-0 whitespace-nowrap"
                            >
                              <Crown className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0" />
                              <span>Assign Plan</span>
                            </button>
                          )}
                        <button
                          type="button"
                          onClick={() => handleOpenDetail(app)}
                          data-testid={`review-partner-app-mobile-${app.application_code}`}
                          className="h-8 px-3 rounded-lg bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-95 cursor-pointer shrink-0 whitespace-nowrap"
                        >
                          <Eye className="w-3.5 h-3.5 shrink-0" />
                          <span>Inspect</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )
          }
        >
          <table className="w-full min-w-[860px] text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[var(--ps-border)] text-[10px] uppercase tracking-wider text-[var(--ps-text-muted)] bg-[var(--ps-bg)]/70">
                <th className="py-2.5 px-2.5 font-bold">Code &amp; Date</th>
                <th className="py-2.5 px-2.5 font-bold">Applicant &amp; Track</th>
                <th className="py-2.5 px-2.5 font-bold">Entity / Hub</th>
                <th className="py-2.5 px-2.5 font-bold">Callback &amp; Fee</th>
                <th className="py-2.5 px-2.5 font-bold">KYC</th>
                <th className="py-2.5 px-2.5 font-bold">Status</th>
                <th className="py-2.5 px-2.5 font-bold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--ps-border)]">
              {isLoading ? (
                [1, 2, 3, 4].map((n) => (
                  <tr key={n}>
                    <td colSpan={7} className="py-3 px-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="dd-shimmer h-4 w-24 rounded-md" />
                        <div className="dd-shimmer h-4 w-36 rounded-md" />
                        <div className="dd-shimmer h-4 w-28 rounded-md" />
                        <div className="dd-shimmer h-8 w-20 rounded-lg" />
                      </div>
                    </td>
                  </tr>
                ))
              ) : filteredApplications.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="py-10 text-center text-[var(--ps-text-muted)]"
                  >
                    No partner applications match the current filters.
                  </td>
                </tr>
              ) : (
                filteredApplications.map((app) => {
                  const trackMeta = getTrackMeta(app.application_type);
                  const TrackIcon = trackMeta.icon;
                  const statusMeta = getStatusBadge(app.status);
                  const hubName = hubMap.get(app.hub_id)?.name || 'Hub';
                  const formattedVehicle = formatVehicleTypeLabel(app.vehicle_type, 'Vehicle');
                  const entitySummary =
                    app.application_type === 'business_owner'
                      ? app.business_name || 'Business'
                      : app.application_type === 'driver'
                        ? `${formattedVehicle}${app.vehicle_reg_no ? ` (${app.vehicle_reg_no})` : ''}`
                        : app.organization_name || 'Advertiser';

                  return (
                    <tr
                      key={app.id}
                      data-testid={`partner-app-row-${app.application_code}`}
                      className="hover:bg-[var(--ps-surface-alt)]/50 transition-colors"
                    >
                      <td className="py-2.5 px-2.5 align-top whitespace-nowrap">
                        <div className="font-mono font-bold text-[var(--ps-text)]">
                          {app.application_code || app.id.slice(0, 8)}
                        </div>
                        <div className="text-[10px] text-[var(--ps-text-muted)] mt-0.5 tabular-nums">
                          {new Date(app.created_at).toLocaleDateString('en-IN', {
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                          })}
                        </div>
                      </td>

                      <td className="py-2.5 px-2.5 align-top">
                        <div className="font-bold text-[var(--ps-text)]">
                          {app.full_name}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-bold ${trackMeta.pillClass}`}
                          >
                            <TrackIcon className="w-2.5 h-2.5 shrink-0" />
                            {trackMeta.label}
                          </span>
                          {app.referral_code_used && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-violet-500/12 text-violet-700 dark:text-violet-300 text-[10px] font-mono font-bold">
                              <Gift className="w-2.5 h-2.5" />
                              {app.referral_code_used}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-2.5 px-2.5 align-top max-w-[180px]">
                        <div className="font-semibold text-[var(--ps-text)] truncate">
                          {entitySummary}
                        </div>
                        <div className="text-[11px] text-[var(--ps-text-muted)] flex items-center gap-1 mt-0.5 truncate">
                          <MapPin className="w-3 h-3 shrink-0" />
                          <span className="truncate">
                            {hubName}
                            {app.locality ? ` · ${app.locality}` : ''}
                          </span>
                        </div>
                      </td>

                      <td className="py-2.5 px-2.5 align-top whitespace-nowrap">
                        <div className="font-mono text-[11px] text-[var(--ps-text)]">
                          {app.phone}
                        </div>
                        <div className="text-[10px] text-[var(--ps-text-muted)] mt-0.5">
                          Pref:{' '}
                          <strong className="uppercase text-[var(--ps-text)]">
                            {app.preferred_contact}
                          </strong>{' '}
                          · ₹{app.registration_fee_inr}
                          {app.fee_acknowledged ? ' ✓' : ''}
                        </div>
                      </td>

                      <td className="py-2.5 px-2.5 align-top whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[11px] font-semibold">
                          <Lock className="w-3 h-3 text-[var(--ps-accent)]" />
                          {app.kyc_documents.length} file
                          {app.kyc_documents.length === 1 ? '' : 's'}
                        </span>
                      </td>

                      <td className="py-2.5 px-2.5 align-top whitespace-nowrap">
                        <div className="flex flex-col items-start gap-1">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[10px] font-bold ${statusMeta.cls}`}
                          >
                            {statusMeta.label}
                          </span>
                          {isSuperAdmin && renderPartnerPlanBadges(app, false)}
                        </div>
                      </td>

                      <td className="py-2.5 px-2.5 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5 shrink-0">
                          {isSuperAdmin &&
                            app.applicant_id &&
                            !isPurePayoutDriverRow(app) && (
                              <button
                                type="button"
                                onClick={() => openPartnerAssignModal(app)}
                                data-testid={`assign-plan-partner-${app.application_code}`}
                                className="h-8 px-2.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs font-bold text-[var(--ps-text)] inline-flex items-center gap-1 hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] cursor-pointer shrink-0 whitespace-nowrap"
                              >
                                <Crown className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0" />
                                <span>Assign Plan</span>
                              </button>
                            )}
                          <button
                            type="button"
                            onClick={() => handleOpenDetail(app)}
                            data-testid={`review-partner-app-${app.application_code}`}
                            className="h-8 px-2.5 rounded-lg bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center gap-1 hover:opacity-95 cursor-pointer shrink-0 whitespace-nowrap"
                          >
                            <Eye className="w-3.5 h-3.5 shrink-0" />
                            <span>Inspect</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </ResponsiveTableScroll>
      </div>

      {/* Application Detail & Manual Verification Modal (z-[90]) */}
      {selectedApp && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Inspect application ${selectedApp.application_code}`}
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-5"
          onClick={() => {
            if (!isSubmittingReview) {
              setSelectedApp(null);
              setActivePreview(null);
            }
          }}
        >
          <div
            className="w-full max-w-2xl max-h-[90dvh] flex flex-col overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Pinned Modal Header */}
            <div className="shrink-0 flex items-center justify-between gap-2 border-b border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-extrabold text-[var(--ps-accent)]">
                    {selectedApp.application_code}
                  </span>
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[10px] font-bold ${getStatusBadge(selectedApp.status).cls}`}
                  >
                    {getStatusBadge(selectedApp.status).label}
                  </span>
                </div>
                <h4 className="text-sm font-extrabold text-[var(--ps-text)] truncate mt-0.5">
                  {selectedApp.full_name} ·{' '}
                  {getTrackMeta(selectedApp.application_type).label}
                </h4>
              </div>
              <button
                type="button"
                onClick={closeDetailModal}
                aria-label="Close application modal"
                className="h-8 w-8 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] inline-flex items-center justify-center text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Middle Body */}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-4">
              {/* Post-Approval Account Plan Strip */}
              {isSuperAdmin && selectedApp.status === 'approved' && (
                (() => {
                  const isPureDriver = isPurePayoutDriverRow(selectedApp);
                  const summary = partnerSummaryMap[selectedApp.applicant_id];
                  const activePlans = summary?.subs.activeBasePlans ?? [];
                  return (
                    <div
                      data-testid="partner-modal-account-plan-strip"
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs ${
                        isPureDriver
                          ? 'border-amber-500/25 bg-amber-500/[0.06]'
                          : 'border-emerald-500/30 bg-emerald-500/8'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {isPureDriver ? (
                          <Truck className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                        ) : (
                          <Crown className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                            {isPureDriver ? 'Partner Track' : 'Account Plan'}
                          </p>
                          <p className="font-bold text-[var(--ps-text)] truncate">
                            {isPureDriver
                              ? 'Payout Partner (No subscription plan needed)'
                              : activePlans.length > 0
                                ? activePlans
                                    .map(
                                      (p) =>
                                        `${p.planTitle}${p.effectiveEndsAt ? ` · Exp ${formatShortExpiryDate(p.effectiveEndsAt)}` : ''}`
                                    )
                                    .join(' + ')
                                : 'Default Free Tier'}
                          </p>
                        </div>
                      </div>
                      {!isPureDriver && selectedApp.applicant_id && (
                        <button
                          type="button"
                          onClick={() => openPartnerAssignModal(selectedApp)}
                          data-testid="partner-modal-assign-plan-btn"
                          className="h-8 px-3 rounded-lg bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-95 cursor-pointer shrink-0 whitespace-nowrap"
                        >
                          <Crown className="w-3.5 h-3.5 shrink-0" />
                          <span>Assign Plan</span>
                        </button>
                      )}
                    </div>
                  );
                })()
              )}
              {/* Highlighted Preferred Callback Bar */}
              {(() => {
                const hubName =
                  hubMap.get(selectedApp.hub_id)?.name || 'DD oodle Hub';
                const trackLabel = getTrackMeta(
                  selectedApp.application_type
                ).label;
                const waTarget =
                  selectedApp.whatsapp_number || selectedApp.phone;
                const waHref = buildContextualWhatsAppUrl(waTarget, {
                  type: 'partner_callback',
                  hub: hubName,
                  applicationType: trackLabel,
                  applicationCode: selectedApp.application_code,
                  fullName: selectedApp.full_name,
                  note: reviewerNotes.trim() || undefined,
                });
                const prefersWhatsApp =
                  selectedApp.preferred_contact === 'whatsapp';

                return (
                  <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/8 p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <BadgeCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <div className="text-xs min-w-0">
                          <span className="font-bold text-[var(--ps-text)]">
                            Manual Verification Callback
                          </span>
                          <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold uppercase">
                            Prefers {prefersWhatsApp ? 'WhatsApp' : 'Phone Call'}
                          </span>
                        </div>
                      </div>
                      <span className="font-mono text-xs font-semibold text-[var(--ps-text)]">
                        {selectedApp.phone}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={waHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-testid="partner-app-whatsapp-callback-btn"
                        className={`h-8 px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-opacity hover:opacity-95 ${
                          prefersWhatsApp
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'border border-emerald-500/40 bg-[var(--ps-surface)] text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          WhatsApp Callback{' '}
                          {prefersWhatsApp ? '(Preferred)' : ''}
                        </span>
                      </a>

                      <a
                        href={`tel:${selectedApp.phone.replace(/\s+/g, '')}`}
                        data-testid="partner-app-phone-callback-btn"
                        className={`h-8 px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-opacity hover:opacity-95 ${
                          !prefersWhatsApp
                            ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                            : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                        }`}
                      >
                        <Phone className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          Call Applicant {!prefersWhatsApp ? '(Preferred)' : ''}
                        </span>
                      </a>
                    </div>
                  </div>
                );
              })()}

              {/* Structured Application Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    Hub &amp; Locality
                  </p>
                  <p className="mt-1 font-bold text-[var(--ps-text)] flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0" />
                    <span>
                      {hubMap.get(selectedApp.hub_id)?.name || 'Service Hub'}
                    </span>
                  </p>
                  <p className="text-[11px] text-[var(--ps-text-muted)] mt-0.5">
                    {selectedApp.locality || 'No locality specified'}
                  </p>
                </div>

                <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    Registration Fee Disclosure
                  </p>
                  <p className="mt-1 font-bold text-[var(--ps-text)] tabular-nums">
                    ₹{selectedApp.registration_fee_inr.toLocaleString('en-IN')}{' '}
                    {selectedApp.registration_fee_inr === 0
                      ? '(Free)'
                      : '(Payable after verification)'}
                  </p>
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-300 mt-0.5 font-semibold">
                    {selectedApp.fee_acknowledged
                      ? 'Fee & manual verification acknowledged'
                      : 'Not acknowledged'}
                  </p>
                </div>

                {selectedApp.application_type === 'business_owner' && (
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 sm:col-span-2">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Business Details
                    </p>
                    <p className="mt-1 font-bold text-[var(--ps-text)]">
                      {selectedApp.business_name || '—'}
                    </p>
                    <p className="text-[11px] text-[var(--ps-text-muted)]">
                      Vertical: {formatDbEnumLabel(selectedApp.business_vertical, 'General')}
                    </p>
                  </div>
                )}

                {selectedApp.application_type === 'driver' && (
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 sm:col-span-2">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Vehicle Details
                    </p>
                    <p className="mt-1 font-bold text-[var(--ps-text)]">
                      {formatVehicleTypeLabel(selectedApp.vehicle_type, '—')} ·{' '}
                      <span className="font-mono">
                        {selectedApp.vehicle_reg_no || 'No Reg No.'}
                      </span>
                    </p>
                  </div>
                )}

                {selectedApp.application_type === 'advertiser' && (
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 sm:col-span-2">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Organization / Publisher
                    </p>
                    <p className="mt-1 font-bold text-[var(--ps-text)]">
                      {selectedApp.organization_name || '—'}
                    </p>
                  </div>
                )}

                {selectedApp.referral_code_used && (
                  <div className="rounded-xl border border-violet-500/25 bg-violet-500/8 p-3 sm:col-span-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Gift className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0" />
                      <span className="font-semibold text-[var(--ps-text)]">
                        Referral Code Used:
                      </span>
                    </div>
                    <span className="font-mono font-extrabold text-violet-700 dark:text-violet-300">
                      {selectedApp.referral_code_used}
                    </span>
                  </div>
                )}

                {selectedApp.applicant_notes && (
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 sm:col-span-2">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Applicant Notes
                    </p>
                    <p className="mt-1 text-xs text-[var(--ps-text)] whitespace-pre-wrap break-words">
                      {selectedApp.applicant_notes}
                    </p>
                  </div>
                )}
              </div>

              {/* Private KYC Documents Section */}
              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-[var(--ps-accent)] shrink-0" />
                    <span className="text-xs font-bold text-[var(--ps-text)]">
                      Private KYC Documents ({selectedApp.kyc_documents.length})
                    </span>
                  </div>
                  <span className="text-[10px] font-semibold text-[var(--ps-text-muted)] inline-flex items-center gap-1">
                    <Lock className="w-3 h-3" />
                    Private · Link expires in 2 mins
                  </span>
                </div>

                {selectedApp.kyc_documents.length === 0 ? (
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    No verification files attached to this application yet.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {selectedApp.kyc_documents.map((doc) => {
                      const isLoadingDoc =
                        previewLoadingPath === doc.storage_path;
                      return (
                        <div
                          key={doc.storage_path}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <FileText className="w-4 h-4 text-[var(--ps-accent)] shrink-0" />
                            <p className="text-xs font-bold text-[var(--ps-text)] truncate">
                              {doc.label}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={Boolean(previewLoadingPath)}
                            onClick={() =>
                              void handlePreviewKycDoc(selectedApp, doc)
                            }
                            data-testid={`preview-kyc-doc-${doc.doc_type}`}
                            className="h-8 px-2.5 rounded-lg bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center gap-1 hover:opacity-95 disabled:opacity-60 cursor-pointer shrink-0"
                          >
                            {isLoadingDoc ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Eye className="w-3 h-3" />
                            )}
                            <span>Secure Preview</span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {activePreview && (
                  <div className="mt-2 rounded-xl border border-[var(--ps-accent)]/35 bg-[var(--ps-surface)] p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[var(--ps-text)]">
                        Preview: {activePreview.label}
                      </span>
                      <div className="flex items-center gap-2">
                        <a
                          href={activePreview.signedUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="h-7 px-2.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[11px] font-semibold text-[var(--ps-text)] inline-flex items-center gap-1 hover:bg-[var(--ps-surface-alt)]"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>Open Tab</span>
                        </a>
                        <button
                          type="button"
                          onClick={() => setActivePreview(null)}
                          className="h-7 px-2 rounded-lg text-[11px] font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                        >
                          Hide
                        </button>
                      </div>
                    </div>

                    {activePreview.isPdf ? (
                      <iframe
                        src={activePreview.signedUrl}
                        title={activePreview.label}
                        className="w-full h-72 rounded-lg border border-[var(--ps-border)] bg-white"
                      />
                    ) : (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={activePreview.signedUrl}
                        alt={activePreview.label}
                        referrerPolicy="no-referrer"
                        className="w-full max-h-80 object-contain rounded-lg border border-[var(--ps-border)] bg-black/5"
                      />
                    )}
                    <p className="text-[10px] text-[var(--ps-text-muted)] flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      Private link expires in 2 minutes. Uploaded documents are automatically removed 30 days after a decision.
                    </p>
                  </div>
                )}
              </div>

              {/* Optional Starting Plan selector (Superadmin, pre-approval) */}
              {isSuperAdmin &&
                selectedApp.status !== 'approved' &&
                startingPlanOptions.length > 0 && (
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <Crown className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0" />
                      <span className="text-xs font-bold text-[var(--ps-text)]">
                        Optional Starting Plan (Applied on Approval)
                      </span>
                    </div>
                    <CustomSelectModal
                      value={startingPlanId}
                      onChange={setStartingPlanId}
                      label="Starting Plan"
                      hideLabel
                      placeholder="Default Free Tier (no paid plan)"
                      testId="partner-approve-starting-plan-select"
                      options={[
                        {
                          value: 'none',
                          label: 'Default Free Tier (No Paid Plan)',
                        },
                        ...startingPlanOptions.map((p) => ({
                          value: p.id,
                          label: `${p.title} — ₹${p.priceInr.toLocaleString('en-IN')}/${p.durationDays}d`,
                        })),
                      ]}
                    />
                  </div>
                )}
            </div>

            {isSuperAdmin && selectedApp.status !== 'approved' && (
              <div className="px-4 pb-3">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={enrollFoundingOnApprove}
                  data-testid="partner-approve-founding-checkbox"
                  onClick={() => setEnrollFoundingOnApprove((v) => !v)}
                  className="flex min-h-[44px] w-full items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/[0.06] px-3 text-left text-xs font-bold text-[var(--ps-text)]"
                >
                  <span className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border ${enrollFoundingOnApprove ? 'border-amber-500 bg-amber-500 text-white' : 'border-[var(--ps-border)]'}`}>
                    {enrollFoundingOnApprove ? <Check className="h-3 w-3" /> : null}
                  </span>
                  Also enroll as a Founding Partner (uses one cohort slot, grants welcome credits)
                </button>
              </div>
            )}

            {/* Sticky Bottom Action Bar (Never Clips Off-Screen) */}
            <div className="shrink-0 border-t border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3 space-y-2.5">
              <div className="space-y-1">
                <label
                  htmlFor="partner-reviewer-notes"
                  className="block text-xs font-bold text-[var(--ps-text)]"
                >
                  Reviewer Notes / Callback Feedback{' '}
                  <span className="font-normal text-[var(--ps-text-muted)]">
                    (Required for Request Changes or Reject)
                  </span>
                </label>
                <textarea
                  id="partner-reviewer-notes"
                  rows={2}
                  value={reviewerNotes}
                  onChange={(e) => setReviewerNotes(e.target.value)}
                  placeholder="e.g., Called applicant on WhatsApp, documents verified cleanly."
                  className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-1.5 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isSubmittingReview}
                  onClick={() => void handleReviewAction('approved')}
                  data-testid="partner-app-approve-btn"
                  className="h-8 sm:h-9 px-3 rounded-lg bg-emerald-600 text-white text-xs font-bold inline-flex items-center gap-1.5 hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
                >
                  {isSubmittingReview ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  <span>Verify &amp; Approve</span>
                </button>

                <button
                  type="button"
                  disabled={isSubmittingReview}
                  onClick={() => void handleReviewAction('under_review')}
                  data-testid="partner-app-under-review-btn"
                  className="h-8 sm:h-9 px-3 rounded-lg border border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-300 text-xs font-bold inline-flex items-center gap-1.5 hover:bg-sky-500/20 disabled:opacity-60 cursor-pointer"
                >
                  <Clock className="w-3.5 h-3.5" />
                  <span>Under Review</span>
                </button>

                <button
                  type="button"
                  disabled={isSubmittingReview}
                  onClick={() => void handleReviewAction('changes_requested')}
                  data-testid="partner-app-request-changes-btn"
                  className="h-8 sm:h-9 px-3 rounded-lg border border-amber-500/40 bg-amber-500/12 text-amber-800 dark:text-amber-300 text-xs font-bold inline-flex items-center gap-1.5 hover:bg-amber-500/20 disabled:opacity-60 cursor-pointer"
                >
                  <AlertCircle className="w-3.5 h-3.5" />
                  <span>Request Changes</span>
                </button>

                <button
                  type="button"
                  disabled={isSubmittingReview}
                  onClick={() => void handleReviewAction('rejected')}
                  data-testid="partner-app-reject-btn"
                  className="h-8 sm:h-9 px-3 rounded-lg border border-rose-500/40 bg-rose-500/12 text-rose-700 dark:text-rose-300 text-xs font-bold inline-flex items-center gap-1.5 hover:bg-rose-500/20 disabled:opacity-60 cursor-pointer"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  <span>Reject</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {confirmModal}

      <ManualSubscriptionModal
        isOpen={Boolean(assignTargetUser)}
        targetUser={assignTargetUser}
        onClose={() => setAssignTargetUser(null)}
        onAssigned={() => {
          void fetchApplications();
        }}
        onNotice={onNotice}
      />
    </div>
  );
}
