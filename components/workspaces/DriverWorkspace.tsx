'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Bike,
  Camera,
  Car,
  CheckCircle2,
  ClipboardList,
  Compass,
  Flame,
  ImagePlus,
  IndianRupee,
  KeyRound,
  Lock,
  MapPin,
  MessageCircle,
  Navigation,
  Package,
  Pause,
  Phone,
  Play,
  Power,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Star,
  Store,
  Trash2,
  Truck,
  Undo2,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { FormModal } from '@/components/ui/FormModal';
import { ActionMenuDropdown } from '@/components/ui/ActionMenuDropdown';
import { buildInAppDirectionsUrl } from '@/lib/map/directions';
import { buildDriverNavigationUrl } from '@/lib/map/live-navigation';
import { useLiveTelemetryBroadcaster } from '@/hooks/useLiveTelemetryBroadcaster';
import {
  compressPodImageToWebp,
  type CompressedPodResult,
} from '@/lib/media/pod-compressor';
import { useHub } from '@/components/providers/AppConfigProvider';
import { setAppStatus } from '@/lib/hooks/useAppStatus';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';
import {
  buildSafeGoogleMapsRouteUrl,
  formatDriverFleetLabel,
  formatInr,
  getNextHandoverStage,
  type DriverActiveOrderRow,
  type DriverAvailableJobRow,
  type DriverOtpMilestone,
  type DriverPayoutSummary,
  type DriverProfileRow,
  type DriverRatingRow,
  type HandoverStage,
} from '@/lib/driver/types';
import { useAuth } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';
import { useToastNotice } from '@/lib/hooks/useToastNotice';

type DriverConsoleSectionId =
  | 'active_trip'
  | 'available_jobs'
  | 'earnings_ratings'
  | 'vehicle_kyc';

const ACTIVE_ORDER_STATUSES: string[] = [
  'driver_assigned',
  'picked_up',
  'in_transit',
  'return_in_transit',
  'delivered_pending_confirm',
];

function formatCompactModeBadge(mode?: string | null): {
  label: string;
  toneClass: string;
} {
  const clean = (mode || '').toLowerCase();
  if (clean === 'gas') {
    return {
      label: 'LPG Gas',
      toneClass:
        'border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300',
    };
  }
  if (clean === 'passenger') {
    return {
      label: 'Ride',
      toneClass:
        'border-sky-500/35 bg-sky-500/12 text-sky-800 dark:text-sky-300',
    };
  }
  return {
    label: 'Parcel',
    toneClass:
      'border-emerald-500/35 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300',
  };
}

function renderServiceIcon(mode: string) {
  if (mode === 'gas') return <Flame className="h-4 w-4 text-amber-500" />;
  if (mode === 'passenger') return <UserCheck className="h-4 w-4 text-sky-500" />;
  return <Package className="h-4 w-4 text-[var(--ps-accent)]" />;
}

interface StageHandoverBoxProps {
  order: DriverActiveOrderRow;
  stage: HandoverStage;
  podRequired: boolean;
  milestone?: DriverOtpMilestone | null;
  nowMs: number;
  onSuccess: (nextStatus: string) => Promise<void>;
}

function StageHandoverBox({
  order,
  stage,
  podRequired,
  milestone,
  nowMs,
  onSuccess,
}: StageHandoverBoxProps) {
  const [otpCode, setOtpCode] = useState('');
  const [compressedPod, setCompressedPod] =
    useState<CompressedPodResult | null>(null);
  const [podPreviewUrl, setPodPreviewUrl] = useState<string | null>(null);
  const [isCompressing, setIsCompressing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [attemptsRemaining, setAttemptsRemaining] = useState<number | null>(
    milestone?.failed_attempts
      ? Math.max(0, 5 - milestone.failed_attempts)
      : null
  );
  const [lockedUntilIso, setLockedUntilIso] = useState<string | null>(
    milestone?.locked_until || null
  );

  const cameraRef = useRef<HTMLInputElement | null>(null);
  const galleryRef = useRef<HTMLInputElement | null>(null);
  const setNotice = useToastNotice();

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setOtpCode('');
      setErrorMsg(null);
      setCompressedPod(null);
      setPodPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [order.id, stage]);

  useEffect(() => {
    return () => {
      if (podPreviewUrl) URL.revokeObjectURL(podPreviewUrl);
    };
  }, [podPreviewUrl]);

  const showPodUpload = stage === 'dropoff' && podRequired;

  // Compute live 15-minute lockout countdown if OTP_LOCKED
  const lockRemainingLabel = useMemo(() => {
    const iso = lockedUntilIso || milestone?.locked_until;
    if (!iso || !nowMs) return null;
    const targetMs = Date.parse(iso);
    if (!Number.isFinite(targetMs) || targetMs <= nowMs) return null;
    const diffSec = Math.max(0, Math.ceil((targetMs - nowMs) / 1000));
    const mins = Math.floor(diffSec / 60);
    const secs = diffSec % 60;
    return `${mins}m ${String(secs).padStart(2, '0')}s`;
  }, [lockedUntilIso, milestone?.locked_until, nowMs]);

  const isLocked = Boolean(lockRemainingLabel);

  const handlePhotoSelected = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setErrorMsg(null);
    setIsCompressing(true);
    try {
      const compressed = await compressPodImageToWebp(file);
      const preview = URL.createObjectURL(compressed.blob);
      setPodPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return preview;
      });
      setCompressedPod(compressed);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Could not compress delivery photo. Please retake.'
      );
    } finally {
      setIsCompressing(false);
    }
  };

  const handleConfirmHandover = async () => {
    const cleanOtp = otpCode.replace(/\D/g, '').slice(0, 6);
    if (cleanOtp.length < 4) {
      setErrorMsg('Please enter the 6-digit handover code from the customer.');
      return;
    }
    if (showPodUpload && !compressedPod) {
      setErrorMsg('Please take or attach a delivery photo before completing dropoff.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    let uploadedStoragePath: string | null = null;

    const cleanupOrphanPod = async () => {
      if (!uploadedStoragePath) return;
      const p = uploadedStoragePath;
      uploadedStoragePath = null;
      await supabase.storage
        .from('delivery-pods')
        .remove([p])
        .catch(() => {});
    };

    try {
      if (showPodUpload && compressedPod) {
        const storagePath = `orders/${order.id}/${compressedPod.fileName}`;
        const { error: uploadErr } = await supabase.storage
          .from('delivery-pods')
          .upload(storagePath, compressedPod.blob, {
            contentType: compressedPod.mimeType,
            cacheControl: '3600',
            upsert: true,
          });
        if (uploadErr) {
          throw new Error(
            uploadErr.message || 'Could not upload delivery photo.'
          );
        }
        uploadedStoragePath = storagePath;
      }

      const { data, error } = await supabase.rpc('verify_delivery_otp', {
        p_order_id: order.id,
        p_stage: stage,
        p_otp: cleanOtp,
        p_pod_path: uploadedStoragePath,
      });

      if (error) {
        throw new Error(error.message || 'Handover code verification failed.');
      }

      const payload = (data || {}) as {
        ok?: boolean;
        code?: string;
        error?: string;
        message?: string;
        status?: string;
        failed_attempts?: number;
        attempts_remaining?: number;
        locked_until?: string | null;
      };

      if (!payload.ok) {
        await cleanupOrphanPod();
        if (typeof payload.attempts_remaining === 'number') {
          setAttemptsRemaining(payload.attempts_remaining);
        } else if (typeof payload.failed_attempts === 'number') {
          setAttemptsRemaining(Math.max(0, 5 - payload.failed_attempts));
        }
        if (payload.locked_until) {
          setLockedUntilIso(payload.locked_until);
        }
        setErrorMsg(
          payload.error ||
            payload.message ||
            'Invalid handover code. Please double-check the 6-digit code with the customer.'
        );
        return;
      }

      setNotice({
        type: 'success',
        text:
          stage === 'pickup'
            ? `Pickup confirmed for ${order.order_code}. You are now In Transit.`
            : stage === 'dropoff'
              ? `Dropoff confirmed for ${order.order_code}.`
              : `Return confirmed for ${order.order_code}.`,
      });
      await onSuccess(payload.status || 'in_transit');
    } catch (err) {
      await cleanupOrphanPod();
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Could not verify handover code right now.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const stageTitle =
    stage === 'pickup'
      ? 'Stage 1 · Pickup Code Verification'
      : stage === 'dropoff'
        ? showPodUpload
          ? 'Stage 2 · Dropoff Code + Delivery Photo'
          : 'Stage 2 · Dropoff Code Verification'
        : 'Stage 3 · Return Code Verification';

  const buttonLabel =
    stage === 'pickup'
      ? 'Confirm Pickup'
      : stage === 'dropoff'
        ? 'Complete Dropoff'
        : 'Confirm Return';

  return (
    <div className="rounded-2xl border border-[var(--ps-accent)]/40 bg-[var(--ps-surface)] p-4 space-y-3.5 shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--ps-accent)]/15 text-[var(--ps-accent)]">
            <KeyRound className="h-4 w-4" />
          </span>
          <div>
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text)]">
              {stageTitle}
            </h4>
            <p className="text-[11px] text-[var(--ps-text-muted)]">
              {stage === 'pickup'
                ? 'Ask the sender for their 6-digit Pickup Code before loading.'
                : stage === 'dropoff'
                  ? 'Ask the recipient for their 6-digit Dropoff Code at destination.'
                  : 'Ask the original sender for the 6-digit Return Code.'}
            </p>
          </div>
        </div>

        <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
          <ShieldCheck className="h-3 w-3 text-emerald-500" />
          Server-Side Zero-Trust Check
        </span>
      </div>

      {/* 15-Minute Lockout Banner if OTP_LOCKED */}
      {isLocked && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-amber-500/45 bg-amber-500/12 p-3 text-xs text-amber-900 dark:text-amber-200"
        >
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="space-y-0.5">
            <p className="font-bold">
              Code verification paused for {lockRemainingLabel}
            </p>
            <p className="text-[11px] opacity-90">
              5 incorrect attempts were entered. Ask the customer to open their
              booking receipt to confirm the exact code while the timer resets.
            </p>
          </div>
        </div>
      )}

      {/* Inline Error + Remaining Attempts Warning */}
      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="space-y-0.5">
            <p className="font-semibold">{errorMsg}</p>
            {typeof attemptsRemaining === 'number' && !isLocked && (
              <p className="text-[11px] font-bold">
                Attempts remaining before 15-minute lock: {attemptsRemaining} / 5
              </p>
            )}
          </div>
        </div>
      )}

      {/* Delivery Photo Camera / Upload (ONLY when stage === 'dropoff' && pod_required === true) */}
      {showPodUpload && (
        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-[var(--ps-text)]">
                Delivery Photo (WebP &le; 250KB) *
              </p>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Compressed automatically on your phone · Private 48h auto-delete
              </p>
            </div>
            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
              <Lock className="h-3 w-3 text-[var(--ps-accent)]" />
              Private
            </span>
          </div>

          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => void handlePhotoSelected(e)}
          />
          <input
            ref={galleryRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => void handlePhotoSelected(e)}
          />

          {!compressedPod ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isCompressing || submitting || isLocked}
                onClick={() => cameraRef.current?.click()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--ps-accent)] bg-[var(--ps-accent)]/10 px-3 text-xs font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/15 cursor-pointer disabled:opacity-50"
              >
                <Camera className="h-3.5 w-3.5" />
                {isCompressing ? 'Compressing...' : 'Take Delivery Photo'}
              </button>
              <button
                type="button"
                disabled={isCompressing || submitting || isLocked}
                onClick={() => galleryRef.current?.click()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer disabled:opacity-50"
              >
                <ImagePlus className="h-3.5 w-3.5" />
                Upload Photo
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-2.5 text-xs">
              <div className="flex items-center gap-2.5 min-w-0">
                {podPreviewUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={podPreviewUrl}
                    alt="Delivery photo preview"
                    className="h-11 w-11 rounded-md object-cover border border-[var(--ps-border)] shrink-0"
                  />
                )}
                <div className="min-w-0">
                  <p className="font-bold text-emerald-800 dark:text-emerald-200 truncate">
                    Ready ({compressedPod.originalKb} KB &rarr;{' '}
                    {compressedPod.compressedKb} KB WebP)
                  </p>
                  <p className="text-[10px] text-emerald-700/80 dark:text-emerald-300/80">
                    {compressedPod.width}&times;{compressedPod.height}px
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCompressedPod(null);
                  setPodPreviewUrl((prev) => {
                    if (prev) URL.revokeObjectURL(prev);
                    return null;
                  });
                }}
                className="inline-flex h-8 items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:text-rose-600 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Retake
              </button>
            </div>
          )}
        </div>
      )}

      {/* 6-Digit Handover Code Input + Action Button */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <input
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="one-time-code"
          maxLength={6}
          disabled={submitting || isLocked}
          value={otpCode}
          onChange={(e) => {
            setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6));
            setErrorMsg(null);
          }}
          placeholder={
            stage === 'pickup'
              ? 'Enter 6-digit Pickup Code'
              : stage === 'dropoff'
                ? 'Enter 6-digit Dropoff Code'
                : 'Enter 6-digit Return Code'
          }
          aria-label={`Enter 6-digit ${stage} code`}
          className="h-9 flex-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 font-mono text-sm font-bold tracking-[0.25em] text-[var(--ps-text)] placeholder:font-sans placeholder:text-xs placeholder:font-normal placeholder:tracking-normal placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)] disabled:opacity-50"
        />

        <button
          type="button"
          disabled={submitting || isCompressing || isLocked}
          onClick={() => void handleConfirmHandover()}
          className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[var(--btn-primary-bg)] px-4 text-xs font-bold text-[var(--btn-primary-fg)] shadow-xs hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
        >
          <CheckCircle2 className="h-3.5 w-3.5" />
          <span>{submitting ? 'Verifying...' : buttonLabel}</span>
        </button>
      </div>
    </div>
  );
}

export function DriverWorkspace() {
  const { user: authUser, role: authRole, realRole: authRealRole } = useAuth();
  const { activeHub } = useHub();
  const authUserId = authUser?.id || null;
  const activeHubName = activeHub?.name || null;

  const [activeSection, setActiveSection] =
    useState<DriverConsoleSectionId>('active_trip');

  const [loading, setLoading] = useState(true);
  const [togglingOnline, setTogglingOnline] = useState(false);
  const [pingingGps, setPingingGps] = useState(false);
  const [gpsStatusLabel, setGpsStatusLabel] = useState<string | null>(null);

  const [driver, setDriver] = useState<DriverProfileRow | null>(null);
  const [driverHubName, setDriverHubName] = useState<string>('Churachandpur Hub');
  const [hubSupportPhone, setHubSupportPhone] = useState<string>('+919862000000');
  const [activeOrders, setActiveOrders] = useState<DriverActiveOrderRow[]>([]);
  const [availableJobs, setAvailableJobs] = useState<DriverAvailableJobRow[]>(
    []
  );
  const [orderMilestones, setOrderMilestones] = useState<
    Record<string, DriverOtpMilestone>
  >({});
  const [payoutSummary, setPayoutSummary] =
    useState<DriverPayoutSummary | null>(null);
  const [recentRatings, setRecentRatings] = useState<DriverRatingRow[]>([]);

  // v42c: Automatic throttled GPS telemetry broadcast while online or on active trip
  const primaryActiveOrder = activeOrders.find((o) =>
    ['driver_assigned', 'picked_up', 'in_transit', 'return_in_transit'].includes(o.status)
  ) || null;
  const activeOrderStage = primaryActiveOrder
    ? primaryActiveOrder.status === 'driver_assigned'
      ? 'to_pickup'
      : primaryActiveOrder.status === 'return_in_transit'
        ? 'returning'
        : 'to_dropoff'
    : null;
  const shiftBroadcaster = useLiveTelemetryBroadcaster({
    entityType: 'driver_shift',
    entityId: driver?.id ?? null,
    enabled: Boolean(driver?.is_online && (driver?.kyc_verified || driver?.kyc_status === 'verified') && !primaryActiveOrder),
    activeStage: 'online_idle',
  });
  const tripBroadcaster = useLiveTelemetryBroadcaster({
    entityType: 'pnd_delivery',
    entityId: primaryActiveOrder?.id ?? null,
    enabled: Boolean(primaryActiveOrder && driver?.is_active !== false),
    activeStage: activeOrderStage,
  });
  const liveBroadcaster = primaryActiveOrder ? tripBroadcaster : shiftBroadcaster;
  const [payoutFilter, setPayoutFilter] = useState<
    'all' | 'escrow_held' | 'released' | 'disputed'
  >('all');

  // Accept Trip ConfirmDialog state
  const [acceptTargetJob, setAcceptTargetJob] =
    useState<DriverAvailableJobRow | null>(null);
  const [acceptBusy, setAcceptBusy] = useState(false);

  // Release assigned trip back to pool modal state
  const [releaseOrderTarget, setReleaseOrderTarget] =
    useState<DriverActiveOrderRow | null>(null);
  const [releaseReason, setReleaseReason] = useState('');
  const [releaseTouched, setReleaseTouched] = useState(false);
  const [releaseBusy, setReleaseBusy] = useState(false);

  //Hydration-safe ticker for 15m OTP lockout countdown
  const [nowMs, setNowMs] = useState<number>(0);
  useEffect(() => {
    const initTimer = window.setTimeout(() => setNowMs(Date.now()), 0);
    const interval = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(interval);
    };
  }, []);

  const setNotice = useToastNotice();

  const isKycReady = Boolean(
    driver &&
      driver.is_active &&
      (driver.kyc_verified || driver.kyc_status === 'verified')
  );

  const userHasOwnerHat = useMemo(
    () => authRole === 'owner' || authRealRole === 'owner',
    [authRole, authRealRole]
  );

  const loadWorkspaceData = useCallback(
    async (silent = false) => {
      if (!isSupabaseConfigured() || !authUserId) {
        setLoading(false);
        return;
      }

      if (!silent) setLoading(true);
      try {
        const [driverRes, payoutRes, availableRes] = await Promise.all([
          supabase
            .from('drivers')
            .select(
              'id, profile_id, hub_id, full_name, phone, license_no, vehicle_type, vehicle_reg_no, kyc_status, kyc_verified, is_online, is_active, avg_rating, rating_count'
            )
            .eq('profile_id', authUserId)
            .maybeSingle(),
          supabase.rpc('get_driver_payout_summary'),
          supabase.rpc('get_driver_available_jobs'),
        ]);

        const driverRow = (driverRes.data || null) as DriverProfileRow | null;
        setDriver(driverRow);

        if (driverRow?.hub_id) {
          const { data: hubRow } = await supabase
            .from('service_hubs')
            .select('name')
            .eq('id', driverRow.hub_id)
            .maybeSingle();
          if (hubRow && typeof hubRow === 'object') {
            const h = hubRow as { name?: string | null };
            if (h.name) setDriverHubName(h.name);
          }
        } else if (activeHubName) {
          setDriverHubName(activeHubName);
        }

        if (!payoutRes.error && payoutRes.data) {
          setPayoutSummary(payoutRes.data as DriverPayoutSummary);
        }

        if (availableRes.error) {
          if (!silent) {
            setAvailableJobs([]);
            setNotice({
              type: 'error',
              text: `Could not load available jobs: ${availableRes.error.message}`,
            });
          }
        } else {
          setAvailableJobs(
            Array.isArray(availableRes.data)
              ? (availableRes.data as DriverAvailableJobRow[])
              : []
          );
        }

        // Active trips via get_driver_active_orders() (Zero OTP secrets)
        let nextActiveOrders: DriverActiveOrderRow[] = [];
        if (driverRow?.id) {
          const [ordersRes, ratingsRes] = await Promise.all([
            supabase.rpc('get_driver_active_orders'),
            supabase
              .from('pnd_driver_ratings')
              .select('id, delivery_order_id, driver_id, rating, tags, note, created_at')
              .eq('driver_id', driverRow.id)
              .order('created_at', { ascending: false })
              .limit(25),
          ]);

          if (ordersRes.error) {
            if (!silent) {
              setNotice({
                type: 'error',
                text: `Could not load active trips: ${ordersRes.error.message}`,
              });
            }
          } else if (Array.isArray(ordersRes.data)) {
            nextActiveOrders = (ordersRes.data as DriverActiveOrderRow[]).filter(
              (o) => ACTIVE_ORDER_STATUSES.includes(o.status)
            );
          }

          if (!ratingsRes.error && Array.isArray(ratingsRes.data)) {
            setRecentRatings(ratingsRes.data as DriverRatingRow[]);
          }
        }
        setActiveOrders(nextActiveOrders);

        // Fetch zero-secret handover milestones
        const orderIds = nextActiveOrders.map((o) => o.id);
        if (orderIds.length > 0) {
          const msRes = await supabase.rpc('get_driver_trip_otp_milestones', {
            p_order_ids: orderIds,
            p_booking_ids: [],
          });
          if (!msRes.error && msRes.data) {
            const payload = msRes.data as {
              delivery?: Record<string, DriverOtpMilestone>;
            };
            setOrderMilestones(payload.delivery || {});
          }
        } else {
          setOrderMilestones({});
        }
      } catch (err) {
        if (!silent) {
          setNotice({
            type: 'error',
            text:
              err instanceof Error
                ? err.message
                : 'Unable to load driver console data.',
          });
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [authUserId, activeHubName, setNotice]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadWorkspaceData(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadWorkspaceData]);

  // Auto-refresh Available Jobs while viewing the Available Jobs section or Online
  useEffect(() => {
    if (!authUserId) return;
    const interval = window.setInterval(() => {
      if (activeSection === 'available_jobs' || driver?.is_online) {
        void loadWorkspaceData(true);
      }
    }, 20000);
    return () => window.clearInterval(interval);
  }, [authUserId, activeSection, driver?.is_online, loadWorkspaceData]);

  const handleToggleOnline = async () => {
    if (!driver || togglingOnline) return;
    setTogglingOnline(true);
    const nextOnline = !driver.is_online;
    try {
      const { error: driverErr } = await guardWrite(
        supabase
          .from('drivers')
          .update({ is_online: nextOnline })
          .eq('id', driver.id)
          .select('id, is_online'),
        'Drivers'
      );
      if (driverErr) throw driverErr;

      try {
        await supabase.rpc('driver_update_vehicle_status', {
          p_is_available: nextOnline,
        });
      } catch {
        // Non-blocking if no companion vehicle row exists
      }

      setDriver((prev) => (prev ? { ...prev, is_online: nextOnline } : prev));
      setAppStatus(
        'success',
        nextOnline
          ? 'Online — Ready for Trips'
          : 'Offline'
      );
      setNotice({
        type: 'success',
        text: nextOnline
          ? 'You are now Online — Ready for Trips.'
          : 'You are now Offline.',
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Could not update shift availability status.',
      });
    } finally {
      setTogglingOnline(false);
    }
  };

  const handleUpdateGps = () => {
    if (!driver || pingingGps) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setNotice({
        type: 'error',
        text: 'GPS geolocation is not supported on this device or browser.',
      });
      return;
    }
    setPingingGps(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const lat = Number(pos.coords.latitude.toFixed(6));
          const lng = Number(pos.coords.longitude.toFixed(6));
          const { error } = await supabase.rpc('driver_update_vehicle_status', {
            p_is_available: driver.is_online,
            p_lat: lat,
            p_lng: lng,
          });
          if (error) throw error;
          setGpsStatusLabel(`${lat.toFixed(4)}, ${lng.toFixed(4)}`);
          setNotice({
            type: 'success',
            text: `GPS location updated (${lat.toFixed(4)}, ${lng.toFixed(4)}).`,
          });
        } catch (err) {
          setNotice({
            type: 'error',
            text:
              err instanceof Error
                ? err.message
                : 'Could not sync GPS coordinates.',
          });
        } finally {
          setPingingGps(false);
        }
      },
      (geoErr) => {
        const msg =
          geoErr.code === 1
            ? 'Location permission denied. Please allow GPS access in your browser settings.'
            : geoErr.code === 3
              ? 'GPS location timed out. Move to an open area and try again.'
              : 'Unable to read GPS coordinates from your device.';
        setNotice({
          type: 'error',
          text: msg,
        });
        setPingingGps(false);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleConfirmAcceptJob = async () => {
    if (!acceptTargetJob) return;
    setAcceptBusy(true);
    try {
      const { data, error } = await supabase.rpc('driver_accept_job', {
        p_booking_id: acceptTargetJob.id,
      });
      if (error) {
        throw new Error(error.message || 'Could not accept trip.');
      }
      const res = (data || {}) as { code?: string };
      setNotice({
        type: 'success',
        text: `Trip ${res.code || acceptTargetJob.order_code} accepted! Head to pickup and confirm the 6-digit Pickup Code.`,
      });
      setAcceptTargetJob(null);
      setActiveSection('active_trip');
      await loadWorkspaceData(false);
      emitBadgesRefresh('driver_accept_job');
    } catch (err) {
      setNotice({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'This trip may have already been accepted by another rider.',
      });
      setAcceptTargetJob(null);
      await loadWorkspaceData(false);
    } finally {
      setAcceptBusy(false);
    }
  };

  const handleConfirmReleaseTrip = async () => {
    if (!releaseOrderTarget || releaseReason.trim().length < 5) return;
    setReleaseBusy(true);
    try {
      const { error } = await supabase.rpc('driver_update_trip_status', {
        p_booking_id: releaseOrderTarget.id,
        p_status: 'driver_cancelled',
        p_reason: releaseReason.trim(),
      });
      if (error) throw error;
      setNotice({
        type: 'info',
        text: `Trip ${releaseOrderTarget.order_code} returned to the available dispatch pool.`,
      });
      setReleaseOrderTarget(null);
      setReleaseReason('');
      setReleaseTouched(false);
      await loadWorkspaceData(false);
      emitBadgesRefresh('driver_release_trip');
    } catch (err) {
      setNotice({
        type: 'error',
        text:
          err instanceof Error ? err.message : 'Could not release trip right now.',
      });
    } finally {
      setReleaseBusy(false);
    }
  };

  const navItems = useMemo<
    Array<{
      id: DriverConsoleSectionId;
      label: string;
      description: string;
      icon: React.ComponentType<{ className?: string }>;
      badge?: number;
      badgeTone?: 'emerald' | 'sky';
    }>
  >(
    () => [
      {
        id: 'active_trip',
        label: 'Active Trip',
        description: 'Step-by-step handover code verification & live route',
        icon: Navigation,
        badge: activeOrders.length > 0 ? activeOrders.length : undefined,
        badgeTone: 'emerald',
      },
      {
        id: 'available_jobs',
        label: 'Available Jobs',
        description: 'Paid trips matching your hub and fleet class',
        icon: ClipboardList,
        badge: availableJobs.length > 0 ? availableJobs.length : undefined,
        badgeTone: 'sky',
      },
      {
        id: 'earnings_ratings',
        label: 'Earnings & Ratings',
        description: 'Payout ledger, completed trips & customer feedback tags',
        icon: IndianRupee,
      },
      {
        id: 'vehicle_kyc',
        label: 'Vehicle & KYC',
        description: 'Verified fleet class, plate number, KYC & Hub support',
        icon: Car,
      },
    ],
    [activeOrders.length, availableJobs.length]
  );

  const mobileSelectOptions = useMemo<CustomSelectOption[]>(
    () =>
      navItems.map((item) => ({
        value: item.id,
        label:
          typeof item.badge === 'number' && item.badge > 0
            ? `${item.label} (${item.badge})`
            : item.label,
        triggerLabel:
          typeof item.badge === 'number' && item.badge > 0
            ? `Driver Console / ${item.label} (${item.badge})`
            : `Driver Console / ${item.label}`,
        description: item.description,
      })),
    [navItems]
  );

  const filteredPayoutTrips = useMemo(() => {
    const list = payoutSummary?.trips || [];
    if (payoutFilter === 'all') return list;
    return list.filter((t) => t.escrow_state === payoutFilter);
  }, [payoutSummary, payoutFilter]);

  const releaseReasonError =
    releaseReason.trim().length < 5
      ? 'Please enter a short reason (at least 5 characters) before releasing this trip.'
      : null;

  return (
    <div
      data-testid="driver-workspace-root"
      className="w-full max-w-full overflow-x-hidden space-y-3.5"
    >
      {/* Always-Visible Sticky Top Shift & GPS Bar */}
      <div className="sticky top-0 z-20 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 backdrop-blur-md p-3.5 shadow-xs space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Online / Offline Shift Switch + Update GPS Location */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!driver || togglingOnline}
              onClick={() => void handleToggleOnline()}
              data-testid="driver-shift-toggle"
              className={`inline-flex h-9 items-center gap-2 rounded-lg border px-3.5 text-xs font-extrabold transition-colors cursor-pointer disabled:opacity-50 ${
                driver?.is_online
                  ? 'border-emerald-500 bg-emerald-600 text-white shadow-xs hover:bg-emerald-500'
                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              <Power className="h-3.5 w-3.5 shrink-0" />
              <span>
                {togglingOnline
                  ? 'Switching...'
                  : driver?.is_online
                    ? 'Online — Ready for Trips'
                    : 'Offline'}
              </span>
            </button>

            <button
              type="button"
              disabled={!driver || pingingGps}
              onClick={handleUpdateGps}
              data-testid="driver-update-gps-btn"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Compass
                className={`h-3.5 w-3.5 text-[var(--ps-accent)] ${
                  pingingGps ? 'animate-spin' : ''
                }`}
              />
              <span>{pingingGps ? 'Updating GPS...' : 'Update GPS Location'}</span>
            </button>

            {driver?.is_online && (
              <button
                type="button"
                onClick={liveBroadcaster.togglePause}
                data-testid="driver-gps-live-pill"
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-bold transition-colors cursor-pointer ${
                  liveBroadcaster.isPaused
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                    : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                }`}
                title={liveBroadcaster.isPaused ? 'Tap to resume live GPS sharing' : 'Tap to pause live GPS sharing'}
              >
                {liveBroadcaster.isPaused ? (
                  <>
                    <Play className="h-3 w-3 shrink-0" />
                    <span>GPS Paused · Resume</span>
                  </>
                ) : (
                  <>
                    <Radio className="h-3 w-3 shrink-0 animate-pulse" />
                    <span>GPS Live · Broadcasting</span>
                    <Pause className="h-3 w-3 shrink-0 opacity-75" />
                  </>
                )}
              </button>
            )}

            {gpsStatusLabel && (
              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                <MapPin className="h-3 w-3" />
                {gpsStatusLabel}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => void loadWorkspaceData(false)}
            disabled={loading}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
            />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>

        {/* Rider Identity Strip */}
        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--ps-border)] pt-2 text-xs">
          <span className="font-bold text-[var(--ps-text)]">
            {driver?.full_name ||
              (typeof authUser?.user_metadata?.full_name === 'string'
                ? authUser.user_metadata.full_name
                : null) ||
              authUser?.email ||
              'Local Rider'}
          </span>

          {/* Verified Fleet Class Pill */}
          <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/10 px-2 py-0.5 text-[11px] font-bold text-[var(--ps-accent)]">
            <Bike className="h-3 w-3" />
            {driver ? formatDriverFleetLabel(driver.vehicle_type) : 'Scooty'}
          </span>

          {/* Plate / Reg No */}
          {driver?.vehicle_reg_no && (
            <span className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-mono text-[11px] font-bold text-[var(--ps-text)]">
              {driver.vehicle_reg_no}
            </span>
          )}

          {/* Hub Name */}
          <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ps-text-muted)]">
            <MapPin className="h-3 w-3 text-[var(--ps-accent)]" />
            {driverHubName}
          </span>

          {/* KYC Status Badge */}
          <span
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-bold ${
              isKycReady
                ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
            }`}
          >
            {isKycReady ? (
              <>
                <ShieldCheck className="h-3 w-3" />
                KYC Verified
              </>
            ) : (
              <>
                <ShieldAlert className="h-3 w-3" />
                KYC {driver?.kyc_status || 'Pending'}
              </>
            )}
          </span>

          {/* Live Star Rating */}
          <span
            data-testid="driver-avg-rating-pill"
            className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-300 tabular-nums"
          >
            <Star className="h-3 w-3 fill-amber-400 text-amber-500" />
            {Number(driver?.rating_count || 0) > 0
              ? `${Number(driver?.avg_rating || 0).toFixed(1)} · ${Number(
                  driver?.rating_count || 0
                )} reviews`
              : 'New Rider'}
          </span>
        </div>
      </div>

      {/* Mobile Single Section Switcher (< lg) */}
      <div className="lg:hidden">
        <CustomSelectModal
          label="Switch Driver Console Section"
          hideLabel
          testId="driver-nav-mobile-trigger"
          options={mobileSelectOptions}
          value={activeSection}
          onChange={(nextId) =>
            setActiveSection(nextId as DriverConsoleSectionId)
          }
        />
      </div>

      {/* Main v40 Console Layout: Fixed w-60 Desktop Sidebar + Overflow-Safe Main Pane */}
      <div className="flex w-full max-w-full flex-col gap-4 lg:flex-row lg:items-start">
        {/* Desktop Sidebar (w-60 shrink-0) */}
        <aside
          aria-label="Driver Console Navigation"
          className="hidden lg:flex lg:w-60 lg:shrink-0 lg:flex-col rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5 space-y-1"
        >
          <div className="px-2.5 py-2 border-b border-[var(--ps-border)] mb-1">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
              Rider Sections
            </p>
          </div>
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`driver-nav-${item.id}`}
                onClick={() => setActiveSection(item.id)}
                className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-xs font-bold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] shadow-xs'
                    : 'text-[var(--ps-text-muted)] hover:bg-[var(--ps-bg)] hover:text-[var(--ps-text)]'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span
                    className={`inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-[10px] font-extrabold tabular-nums ${
                      active
                        ? 'bg-white/20 text-white'
                        : item.badgeTone === 'emerald'
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </aside>

        {/* Main Content Pane (flex-1 min-w-0 max-w-full overflow-x-hidden) */}
        <main className="flex-1 min-w-0 max-w-full overflow-x-hidden space-y-4">
          {/* Non-Blocking KYC Readiness Notice */}
          {!loading && (!driver || !isKycReady) && (
            <div
              role="status"
              className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs text-amber-900 dark:text-amber-200"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <div className="min-w-0 space-y-0.5">
                  <p className="font-bold">
                    {!driver
                      ? 'Rider Profile Onboarding Pending'
                      : driver.kyc_status === 'suspended'
                        ? 'Rider Account Paused'
                        : 'KYC Verification Pending Hub Approval'}
                  </p>
                  <p className="opacity-90">
                    {!driver
                      ? 'Your account is not yet linked to a verified rider profile. Visit Vehicle & KYC for Hub support contact details.'
                      : 'You can inspect routes and earnings now; accepting new trips unlocks automatically once Hub KYC approval is complete.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveSection('vehicle_kyc')}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-amber-600/35 bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
              >
                <span>View KYC &amp; Hub Contact</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* ================================================================
              SECTION 1: Active Trip (Default Landing View)
             ================================================================ */}
          {activeSection === 'active_trip' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
                <div>
                  <h2 className="text-base font-bold text-[var(--ps-text)]">
                    Active Trip Handover Console
                  </h2>
                  <p className="text-xs text-[var(--ps-text-muted)]">
                    Navigate to pickup and dropoff, call the customer directly,
                    and confirm each 6-digit handover code.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveSection('available_jobs')}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50 cursor-pointer"
                  >
                    <ClipboardList className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    Available Jobs ({availableJobs.length})
                  </button>
                </div>
              </div>

              {loading ? (
                <div className="space-y-3">
                  {[1, 2].map((n) => (
                    <div
                      key={n}
                      className="dd-shimmer h-56 w-full rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]"
                    />
                  ))}
                </div>
              ) : activeOrders.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-3">
                  <Truck className="mx-auto h-9 w-9 text-[var(--ps-text-muted)] opacity-60" />
                  <div>
                    <h3 className="text-sm font-bold text-[var(--ps-text)]">
                      No Active Trip Assigned Right Now
                    </h3>
                    <p className="mt-1 text-xs text-[var(--ps-text-muted)]">
                      {availableJobs.length > 0
                        ? `${availableJobs.length} paid job${
                            availableJobs.length === 1 ? '' : 's'
                          } matching your fleet class are waiting in Available Jobs.`
                        : 'Switch your shift bar to Online so new trips matching your fleet class can be dispatched to you.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveSection('available_jobs')}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--btn-primary-bg)] px-4 text-xs font-bold text-[var(--btn-primary-fg)] shadow-xs hover:opacity-90 cursor-pointer"
                  >
                    <span>Browse Available Jobs ({availableJobs.length})</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {activeOrders.map((order) => {
                    const ms = orderMilestones[order.id];
                    const nextStage = getNextHandoverStage(order, ms);
                    const isTwoWay =
                      order.trip_type === 'two_way' ||
                      Boolean(ms?.return_required);
                    const modeBadge = formatCompactModeBadge(
                      order.service_mode
                    );
                    const estimatedPayout = Math.round(
                      order.quoted_fare_inr * 0.85
                    );
                    // Passenger Rides never require a delivery photo
                    const podRequired =
                      order.service_mode === 'passenger'
                        ? false
                        : order.pod_required !== null
                          ? order.pod_required
                          : true;

                    const mapsUrl = buildSafeGoogleMapsRouteUrl({
                      originLat: order.pickup_lat,
                      originLng: order.pickup_lng,
                      originAddress: order.pickup_address,
                      destLat: order.dropoff_lat,
                      destLng: order.dropoff_lng,
                      destAddress: order.dropoff_address,
                    });

                    const unifiedNotesParts = [
                      order.pickup_landmark
                        ? `Pickup Landmark: ${order.pickup_landmark}`
                        : null,
                      order.dropoff_landmark
                        ? `Dropoff Landmark: ${order.dropoff_landmark}`
                        : null,
                      order.instructions || order.notes || null,
                    ].filter(Boolean);

                    const contactPhone =
                      order.recipient_phone ||
                      order.sender_phone ||
                      hubSupportPhone;

                    return (
                      <div
                        key={order.id}
                        data-testid={`driver-active-trip-${order.order_code}`}
                        className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-4 shadow-2xs"
                      >
                        {/* Top Header: Code + Mode Badge + One-Way/Two-Way Pill + Payout + Direct Links */}
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="flex items-start gap-2.5">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]">
                              {renderServiceIcon(order.service_mode)}
                            </div>
                            <div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-sm font-extrabold text-[var(--ps-text)]">
                                  {order.order_code}
                                </span>
                                <span
                                  className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold ${modeBadge.toneClass}`}
                                >
                                  {modeBadge.label}
                                </span>
                                <span className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[11px] font-bold text-[var(--ps-text)]">
                                  {isTwoWay ? 'Two-Way' : 'One-Way'}
                                </span>
                              </div>
                              <p className="mt-1 text-xs text-[var(--ps-text-muted)]">
                                {order.distance_km} km · Est. Rider Payout:{' '}
                                <strong className="font-mono text-emerald-600 dark:text-emerald-400">
                                  {formatInr(estimatedPayout)}
                                </strong>
                                {order.recipient_name
                                  ? ` · Recipient: ${order.recipient_name}`
                                  : ''}
                              </p>
                            </div>
                          </div>

                          {/* Primary Uber-Driver In-App Live Navigation + Navigate Dropdown + Call + Release */}
                          <div className="flex flex-wrap items-center gap-2">
                            {(() => {
                              const toPickup = order.status === 'driver_assigned';
                              const targetLat = toPickup
                                ? order.pickup_lat ?? order.dropoff_lat
                                : order.dropoff_lat ?? order.pickup_lat;
                              const targetLng = toPickup
                                ? order.pickup_lng ?? order.dropoff_lng
                                : order.dropoff_lng ?? order.pickup_lng;
                              const targetLabel = toPickup
                                ? order.pickup_address || `Pickup (${order.order_code})`
                                : order.dropoff_address || `Dropoff (${order.order_code})`;
                              if (!targetLat || !targetLng) return null;
                              return (
                                <Link
                                  href={buildDriverNavigationUrl({
                                    lat: Number(targetLat),
                                    lng: Number(targetLng),
                                    label: targetLabel,
                                    pndOrderId: order.id,
                                    pndStage: toPickup
                                      ? 'to_pickup'
                                      : order.status === 'return_in_transit'
                                        ? 'returning'
                                        : 'to_dropoff',
                                  })}
                                  data-testid={`driver-start-inapp-nav-${order.order_code}`}
                                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-3 text-xs font-extrabold text-white shadow-xs transition-colors"
                                >
                                  <Navigation className="h-3.5 w-3.5 shrink-0" />
                                  <span>
                                    {toPickup
                                      ? 'Start In-App Nav (Pickup)'
                                      : 'Start In-App Nav (Dropoff)'}
                                  </span>
                                </Link>
                              );
                            })()}
                            <ActionMenuDropdown
                              triggerLabel="Navigate"
                              testId={`driver-navigate-menu-${order.order_code}`}
                              items={[
                                ...(order.pickup_lat && order.pickup_lng
                                  ? [
                                      {
                                        id: 'in-app-pickup',
                                        label: 'In-App Route to Pickup',
                                        description: order.pickup_address || undefined,
                                        icon: <Navigation className="h-3.5 w-3.5" />,
                                        href: buildInAppDirectionsUrl({
                                          lat: Number(order.pickup_lat),
                                          lng: Number(order.pickup_lng),
                                          label: order.pickup_address || `Pickup (${order.order_code})`,
                                        }),
                                      },
                                    ]
                                  : []),
                                ...(order.dropoff_lat && order.dropoff_lng
                                  ? [
                                      {
                                        id: 'in-app-dropoff',
                                        label: 'In-App Route to Dropoff',
                                        description: order.dropoff_address || undefined,
                                        icon: <MapPin className="h-3.5 w-3.5" />,
                                        href: buildInAppDirectionsUrl({
                                          lat: Number(order.dropoff_lat),
                                          lng: Number(order.dropoff_lng),
                                          label: order.dropoff_address || `Dropoff (${order.order_code})`,
                                        }),
                                      },
                                    ]
                                  : []),
                                {
                                  id: 'google-maps',
                                  label: 'Open in Google Maps ↗',
                                  description: 'Hands-free turn-by-turn navigation',
                                  icon: <Compass className="h-3.5 w-3.5" />,
                                  href: mapsUrl,
                                  external: true,
                                },
                                ...(order.status === 'driver_assigned'
                                  ? [
                                      {
                                        id: 'release-trip',
                                        label: 'Release Trip',
                                        description: 'Return order to dispatch queue',
                                        icon: <Undo2 className="h-3.5 w-3.5" />,
                                        variant: 'danger' as const,
                                        onClick: () => {
                                          setReleaseOrderTarget(order);
                                          setReleaseReason('');
                                          setReleaseTouched(false);
                                        },
                                      },
                                    ]
                                  : []),
                              ]}
                            />

                            {contactPhone && (
                              <a
                                href={`tel:${contactPhone}`}
                                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50 transition-colors"
                              >
                                <Phone className="h-3.5 w-3.5 text-emerald-500" />
                                <span>Call</span>
                              </a>
                            )}
                          </div>
                        </div>

                        {/* Pickup -> Dropoff Addresses */}
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                            <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                              <MapPin className="h-3.5 w-3.5" />
                              Pickup Address
                            </div>
                            <p className="mt-1 text-xs font-semibold text-[var(--ps-text)] leading-relaxed">
                              {order.pickup_address}
                            </p>
                          </div>

                          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                            <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-rose-600 dark:text-rose-400">
                              <MapPin className="h-3.5 w-3.5" />
                              Dropoff Address
                            </div>
                            <p className="mt-1 text-xs font-semibold text-[var(--ps-text)] leading-relaxed">
                              {order.dropoff_address}
                            </p>
                          </div>
                        </div>

                        {/* Unified Delivery Notes & Landmarks */}
                        {unifiedNotesParts.length > 0 && (
                          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/80 px-3.5 py-2.5 text-xs">
                            <span className="font-bold text-[var(--ps-text)]">
                              Delivery Notes &amp; Landmarks:{' '}
                            </span>
                            <span className="text-[var(--ps-text-muted)]">
                              {unifiedNotesParts.join(' · ')}
                            </span>
                          </div>
                        )}

                        {/* Stage-Aware Inline Handover Verification Box */}
                        {nextStage ? (
                          <StageHandoverBox
                            order={order}
                            stage={nextStage}
                            podRequired={podRequired}
                            milestone={ms}
                            nowMs={nowMs}
                            onSuccess={async () => {
                              await loadWorkspaceData(false);
                              emitBadgesRefresh('driver_handover_verified');
                            }}
                          />
                        ) : (
                          <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs font-bold text-emerald-800 dark:text-emerald-200">
                            <span className="inline-flex items-center gap-2">
                              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                              All Handover Codes Verified · Awaiting Payout
                              Release
                            </span>
                            <span className="font-mono">
                              {formatInr(estimatedPayout)}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ================================================================
              SECTION 2: Available Jobs
             ================================================================ */}
          {activeSection === 'available_jobs' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
                <div>
                  <h2 className="text-base font-bold text-[var(--ps-text)]">
                    Available Jobs ({availableJobs.length})
                  </h2>
                  <p className="text-xs text-[var(--ps-text-muted)]">
                    Filtered to verified paid jobs matching your hub (
                    <strong className="text-[var(--ps-text)]">
                      {driverHubName}
                    </strong>
                    ) and fleet class (
                    <strong className="text-[var(--ps-text)]">
                      {driver
                        ? formatDriverFleetLabel(driver.vehicle_type)
                        : 'Scooty'}
                    </strong>
                    ). Auto-refreshes every 20 seconds.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => void loadWorkspaceData(false)}
                  disabled={loading}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                  />
                  Refresh Jobs
                </button>
              </div>

              {loading && availableJobs.length === 0 ? (
                <div className="space-y-3">
                  {[1, 2, 3].map((n) => (
                    <div
                      key={n}
                      className="dd-shimmer h-32 w-full rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]"
                    />
                  ))}
                </div>
              ) : availableJobs.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-2">
                  <Package className="mx-auto h-9 w-9 text-[var(--ps-text-muted)] opacity-60" />
                  <h3 className="text-sm font-bold text-[var(--ps-text)]">
                    No Unassigned Trips Matching Your Fleet Class
                  </h3>
                  <p className="text-xs text-[var(--ps-text-muted)]">
                    Keep your shift bar switched to Online — new verified trips
                    appear here automatically.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {availableJobs.map((job) => {
                    const modeBadge = formatCompactModeBadge(job.service_mode);
                    const isTwoWay = job.trip_type === 'two_way';
                    return (
                      <div
                        key={job.id}
                        data-testid={`driver-job-card-${job.order_code}`}
                        className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4"
                      >
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="space-y-2 min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-sm font-extrabold text-[var(--ps-text)]">
                                {job.order_code}
                              </span>
                              <span
                                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold ${modeBadge.toneClass}`}
                              >
                                {modeBadge.label}
                              </span>
                              <span className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ps-text)]">
                                {isTwoWay ? 'Two-Way' : 'One-Way'}
                              </span>
                              <span className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--ps-text-muted)]">
                                {job.distance_km} km
                              </span>
                            </div>

                            <div className="space-y-1 text-xs">
                              <p className="text-[var(--ps-text)]">
                                <strong className="text-emerald-600 dark:text-emerald-400">
                                  Pickup:
                                </strong>{' '}
                                {job.pickup_address}
                              </p>
                              <p className="text-[var(--ps-text)]">
                                <strong className="text-rose-600 dark:text-rose-400">
                                  Dropoff:
                                </strong>{' '}
                                {job.dropoff_address}
                              </p>
                              {job.notes && (
                                <p className="text-[11px] text-[var(--ps-text-muted)]">
                                  Notes: {job.notes}
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center justify-between sm:flex-col sm:items-end gap-2 border-t sm:border-t-0 border-[var(--ps-border)] pt-2.5 sm:pt-0">
                            <div className="sm:text-right">
                              <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)] block">
                                Est. Rider Payout
                              </span>
                              <span className="font-mono text-lg font-extrabold text-emerald-600 dark:text-emerald-400">
                                {formatInr(job.estimated_driver_payout_inr)}
                              </span>
                            </div>

                            <button
                              type="button"
                              disabled={!isKycReady}
                              onClick={() => setAcceptTargetJob(job)}
                              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--btn-primary-bg)] px-4 text-xs font-bold text-[var(--btn-primary-fg)] shadow-xs hover:opacity-90 transition-opacity cursor-pointer disabled:cursor-not-allowed disabled:opacity-45"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>Accept Trip</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ================================================================
              SECTION 3: Earnings & Ratings
             ================================================================ */}
          {activeSection === 'earnings_ratings' && (
            <div className="space-y-4">
              {/* 4 KPI Summary Cards */}
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
                  <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    <span>Total Earned</span>
                    <IndianRupee className="h-4 w-4 text-emerald-500" />
                  </div>
                  <p className="mt-2 font-mono text-2xl font-extrabold text-emerald-600 dark:text-emerald-400">
                    {formatInr(payoutSummary?.released_total_inr ?? 0)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                    Today: {formatInr(payoutSummary?.released_today_inr ?? 0)}
                  </p>
                </div>

                <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
                  <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    <span>Completed Trips</span>
                    <CheckCircle2 className="h-4 w-4 text-[var(--ps-accent)]" />
                  </div>
                  <p className="mt-2 font-mono text-2xl font-extrabold text-[var(--ps-text)]">
                    {payoutSummary?.completed_trips_count ?? 0}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                    Verified code handovers
                  </p>
                </div>

                <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
                  <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    <span>Average Rating</span>
                    <Star className="h-4 w-4 fill-amber-400 text-amber-500" />
                  </div>
                  <p className="mt-2 font-mono text-2xl font-extrabold text-[var(--ps-text)]">
                    {Number(driver?.rating_count || 0) > 0
                      ? `${Number(driver?.avg_rating || 0).toFixed(1)} ★`
                      : '—'}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                    {Number(driver?.rating_count || 0)} customer reviews
                  </p>
                </div>

                <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
                  <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    <span>Pending Release</span>
                    <Wallet className="h-4 w-4 text-amber-500" />
                  </div>
                  <p className="mt-2 font-mono text-2xl font-extrabold text-amber-600 dark:text-amber-400">
                    {formatInr(payoutSummary?.escrow_held_inr ?? 0)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                    Released upon handover check
                  </p>
                </div>
              </div>

              {/* Recent Customer Ratings & Feedback Tags */}
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[var(--ps-text)]">
                      Customer Ratings &amp; Feedback Tags
                    </h3>
                    <p className="text-xs text-[var(--ps-text-muted)]">
                      Recent star ratings and tags (Fast, Polite, Safe
                      Packaging) from completed Pick N Drop trips.
                    </p>
                  </div>
                </div>

                {recentRatings.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)]/50 p-5 text-center text-xs text-[var(--ps-text-muted)]">
                    No customer ratings recorded yet. Completed Pick N Drop
                    reviews and tags will appear here.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {recentRatings.map((r) => (
                      <div
                        key={r.id}
                        className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2"
                      >
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-xs font-bold text-amber-700 dark:text-amber-300">
                            <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" />
                            {r.rating}.0
                          </span>
                          <span className="text-[11px] text-[var(--ps-text-muted)]">
                            {new Date(r.created_at).toLocaleDateString(
                              'en-IN',
                              {
                                day: 'numeric',
                                month: 'short',
                                year: 'numeric',
                              }
                            )}
                          </span>
                        </div>

                        {Array.isArray(r.tags) && r.tags.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {r.tags.map((tag) => (
                              <span
                                key={tag}
                                className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text)]"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}

                        {r.note && (
                          <p className="text-xs text-[var(--ps-text)]">
                            &ldquo;{r.note}&rdquo;
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Completed Trips & Payout Ledger */}
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[var(--ps-text)]">
                      Completed Trips &amp; Payout Ledger
                    </h3>
                    <p className="text-xs text-[var(--ps-text-muted)]">
                      Itemized payout status for your Pick N Drop and vehicle
                      trips.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'released', label: 'Paid Out' },
                        { id: 'escrow_held', label: 'Pending Release' },
                        { id: 'disputed', label: 'Under Review' },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setPayoutFilter(f.id)}
                        className={`inline-flex h-8 items-center rounded-lg px-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                          payoutFilter === f.id
                            ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                            : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredPayoutTrips.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)]/50 p-6 text-center text-xs text-[var(--ps-text-muted)]">
                    No trips match the selected payout filter.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {filteredPayoutTrips.map((trip) => {
                      const modeBadge = formatCompactModeBadge(
                        trip.service_mode
                      );
                      return (
                        <div
                          key={`${trip.domain}-${trip.id}`}
                          className="flex flex-col gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-xs font-extrabold text-[var(--ps-text)]">
                                {trip.code}
                              </span>
                              <span
                                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-bold ${modeBadge.toneClass}`}
                              >
                                {modeBadge.label}
                              </span>
                              <span className="text-[11px] text-[var(--ps-text-muted)]">
                                {new Date(trip.updated_at).toLocaleDateString(
                                  'en-IN',
                                  {
                                    day: 'numeric',
                                    month: 'short',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  }
                                )}
                              </span>
                            </div>
                            <p className="text-xs text-[var(--ps-text)] truncate">
                              {trip.origin_label} &rarr;{' '}
                              {trip.destination_label}
                            </p>
                          </div>

                          <div className="flex items-center justify-between sm:justify-end gap-3">
                            <div className="text-right font-mono">
                              <div className="text-xs font-extrabold text-[var(--ps-text)]">
                                {formatInr(trip.net_payout_inr)}
                              </div>
                              <div className="text-[10px] text-[var(--ps-text-muted)]">
                                Fare {formatInr(trip.gross_fare_inr)}
                              </div>
                            </div>

                            <span
                              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-0.5 text-[11px] font-bold ${
                                trip.escrow_state === 'released'
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : trip.escrow_state === 'disputed'
                                    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                    : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              }`}
                            >
                              {trip.escrow_state === 'released'
                                ? 'Paid Out'
                                : trip.escrow_state === 'disputed'
                                  ? 'Under Review'
                                  : 'Pending Release'}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ================================================================
              SECTION 4: Vehicle & KYC
             ================================================================ */}
          {activeSection === 'vehicle_kyc' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ps-border)] pb-3">
                  <div>
                    <h2 className="text-base font-bold text-[var(--ps-text)]">
                      Verified Vehicle &amp; KYC Summary
                    </h2>
                    <p className="text-xs text-[var(--ps-text-muted)]">
                      Read-only summary of your verified fleet class, vehicle
                      registration, KYC approval, and assigned hub office.
                    </p>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold ${
                      isKycReady
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {isKycReady ? 'KYC Verified & Active' : 'KYC Pending Review'}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Verified Vehicle Class
                    </span>
                    <p className="mt-1 text-sm font-extrabold text-[var(--ps-text)]">
                      {driver
                        ? formatDriverFleetLabel(driver.vehicle_type)
                        : 'Not Assigned'}
                    </p>
                  </div>

                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Plate / Registration No
                    </span>
                    <p className="mt-1 font-mono text-sm font-extrabold text-[var(--ps-text)]">
                      {driver?.vehicle_reg_no || 'Pending Registration'}
                    </p>
                  </div>

                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Driving License / RC KYC
                    </span>
                    <p className="mt-1 font-mono text-sm font-extrabold text-[var(--ps-text)]">
                      {driver?.license_no || 'Submitted to Hub Office'}
                    </p>
                  </div>

                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Assigned Service Hub
                    </span>
                    <p className="mt-1 text-sm font-extrabold text-[var(--ps-text)]">
                      {driverHubName}
                    </p>
                  </div>

                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Registered Phone
                    </span>
                    <p className="mt-1 font-mono text-sm font-extrabold text-[var(--ps-text)]">
                      {driver?.phone || 'On File'}
                    </p>
                  </div>

                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Customer Rating Standing
                    </span>
                    <p className="mt-1 text-sm font-extrabold text-[var(--ps-text)]">
                      {Number(driver?.rating_count || 0) > 0
                        ? `★ ${Number(driver?.avg_rating || 0).toFixed(1)} (${Number(
                            driver?.rating_count || 0
                          )} reviews)`
                        : 'New Rider Standing'}
                    </p>
                  </div>
                </div>

                {/* Hub Office Support Direct Call / WhatsApp Links */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5">
                  <div>
                    <p className="text-xs font-bold text-[var(--ps-text)]">
                      Need to update your vehicle plate, fleet class, or KYC
                      documents?
                    </p>
                    <p className="text-[11px] text-[var(--ps-text-muted)]">
                      Contact your {driverHubName} Office directly for instant
                      rider profile verification.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={`tel:${hubSupportPhone}`}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50 transition-colors"
                    >
                      <Phone className="h-3.5 w-3.5 text-emerald-500" />
                      <span>Call Hub Office</span>
                    </a>
                    <a
                      href={`https://wa.me/${hubSupportPhone.replace(/\D/g, '')}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 transition-colors"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      <span>WhatsApp Hub Support</span>
                    </a>
                  </div>
                </div>
              </div>

              {/* Subtle Cross-Track Card (Hidden if user already holds the owner hat) */}
              {!userHasOwnerHat && (
                <div
                  data-testid="driver-cross-track-business-card"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]">
                      <Store className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-xs font-bold text-[var(--ps-text)]">
                        Run a scheduled bus, charter vehicle, or local shop too?
                      </h3>
                      <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                        Activate your Business Owner workspace to list scheduled
                        line buses, charter vehicles, or local shops.
                      </p>
                    </div>
                  </div>

                  <Link
                    href="/onboarding?track=business"
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--ps-accent)] bg-[var(--ps-accent)]/10 px-3 text-xs font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-accent)] hover:text-[var(--ps-accent-fg)] transition-colors"
                  >
                    <span>Open Business Track</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      {/* Accept Trip ConfirmDialog */}
      <ConfirmDialog
        isOpen={Boolean(acceptTargetJob)}
        title={
          acceptTargetJob
            ? `Accept Trip ${acceptTargetJob.order_code}?`
            : 'Accept Trip'
        }
        description="This trip will be assigned to you immediately. Head to the pickup address and verify the 6-digit Pickup Code with the sender."
        caution="Only accept if you can head to the pickup location right away."
        impactSummary={
          acceptTargetJob
            ? [
                `Trip: ${acceptTargetJob.order_code} (${acceptTargetJob.distance_km} km)`,
                `Pickup: ${acceptTargetJob.pickup_address}`,
                `Dropoff: ${acceptTargetJob.dropoff_address}`,
                `Estimated Rider Payout: ${formatInr(
                  acceptTargetJob.estimated_driver_payout_inr
                )}`,
              ]
            : undefined
        }
        confirmLabel="Confirm & Accept Trip"
        cancelLabel="Cancel"
        loading={acceptBusy}
        onConfirm={handleConfirmAcceptJob}
        onCancel={() => {
          if (!acceptBusy) setAcceptTargetJob(null);
        }}
      />

      {/* Release Assigned Trip Back to Pool FormModal */}
      <FormModal
        isOpen={Boolean(releaseOrderTarget)}
        title={
          releaseOrderTarget
            ? `Release Trip ${releaseOrderTarget.order_code} Back to Pool`
            : 'Release Trip'
        }
        subtitle="Only allowed before Pickup Code verification so another rider can accept the trip."
        isDirty={releaseReason.trim().length > 0}
        isValid={!releaseReasonError}
        validationSummary={releaseReasonError ? [releaseReasonError] : []}
        onSubmitAttempt={() => setReleaseTouched(true)}
        submitLabel="Release Trip"
        confirmSubmitTitle="Confirm Trip Release"
        confirmSubmitDescription="Return this trip to the available dispatch pool?"
        confirmSubmitVariant="warning"
        isSubmitting={releaseBusy}
        maxWidthClassName="max-w-md"
        onSubmit={handleConfirmReleaseTrip}
        onClose={() => {
          setReleaseOrderTarget(null);
          setReleaseReason('');
          setReleaseTouched(false);
        }}
      >
        <div className="space-y-1.5">
          <label
            htmlFor="driver-release-reason-input"
            className="block text-xs font-bold text-[var(--ps-text)]"
          >
            Reason for Releasing Trip *
          </label>
          <textarea
            id="driver-release-reason-input"
            rows={3}
            value={releaseReason}
            onChange={(e) => setReleaseReason(e.target.value)}
            onBlur={() => setReleaseTouched(true)}
            placeholder="e.g. Vehicle issue or delayed in traffic, unable to reach pickup promptly..."
            className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
          />
          {releaseTouched && releaseReasonError && (
            <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
              {releaseReasonError}
            </p>
          )}
        </div>
      </FormModal>
    </div>
  );
}

export default DriverWorkspace;
