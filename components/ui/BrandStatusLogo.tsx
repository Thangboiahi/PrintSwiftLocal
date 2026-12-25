'use client';

import React, { useState, useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { Check, WifiOff, AlertCircle } from 'lucide-react';
import Link from 'next/link';
import {
  APP_STATUS_LABELS,
  useAppStatus,
  type AppStatusType,
} from '@/lib/hooks/useAppStatus';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { HubSwitcherPill } from '@/components/hub/HubSwitcherPill';
import { DDoodleLogo } from '@/components/ui/DDoodleLogo';

export type BrandStatusType = AppStatusType;

export interface BrandStatusLogoProps {
  status?: BrandStatusType;
  statusText?: string;
  className?: string;
  hideTextOnIdle?: boolean;
  onClick?: (e: React.MouseEvent) => void;
  asButton?: boolean;
}

type StatusVisualMode =
  | 'idle'
  | 'loading'
  | 'locating'
  | 'success'
  | 'offline'
  | 'error';

function getStatusVisualMode(status: AppStatusType): StatusVisualMode {
  switch (status) {
    case 'idle':
      return 'idle';
    case 'locating':
      return 'locating';
    case 'success':
      return 'success';
    case 'offline':
    case 'reconnecting':
      return 'offline';
    case 'error':
      return 'error';
    default:
      return 'loading';
  }
}

function getStatusTextColorClass(mode: StatusVisualMode): string {
  switch (mode) {
    case 'locating':
      return 'text-blue-600 dark:text-blue-400';
    case 'success':
      return 'text-emerald-600 dark:text-emerald-400';
    case 'offline':
      return 'text-amber-600 dark:text-amber-400';
    case 'error':
      return 'text-rose-600 dark:text-rose-400';
    case 'loading':
      return 'text-teal-600 dark:text-teal-400';
    default:
      return 'text-[var(--ps-text-muted)]';
  }
}

function BrandStatusLogoInner({
  status: propStatus,
  statusText: propStatusText,
  className = '',
  hideTextOnIdle = false,
  onClick,
  asButton = false,
}: BrandStatusLogoProps) {
  const [mounted, setMounted] = useState(false);
  const [isRouteLoading, setIsRouteLoading] = useState(false);
  const pathname = usePathname();
  const { status: appStatus, label: appLabel } = useAppStatus();

  useEffect(() => {
    queueMicrotask(() => {
      setMounted(true);
    });
  }, []);

  // Turn OFF route loading when route changes finish
  useEffect(() => {
    const timer = setTimeout(() => {
      setIsRouteLoading(false);
    }, 0);
    return () => clearTimeout(timer);
  }, [pathname]);

  // Safety auto-clear so header subtitle can NEVER remain stuck on "Loading"
  useEffect(() => {
    if (!isRouteLoading) return;
    const safety = setTimeout(() => {
      setIsRouteLoading(false);
    }, 2200);
    return () => clearTimeout(safety);
  }, [isRouteLoading]);

  // Intercept internal link clicks for brief route transition feedback (skip prevented / same-path links)
  useEffect(() => {
    const handleLinkClick = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      const target = (e.target as HTMLElement).closest('a');
      if (
        target &&
        target.href &&
        target.href.startsWith(window.location.origin) &&
        target.target !== '_blank'
      ) {
        try {
          const nextUrl = new URL(target.href);
          if (nextUrl.pathname !== window.location.pathname) {
            setIsRouteLoading(true);
          }
        } catch {
          // ignore malformed URLs
        }
      }
    };

    document.addEventListener('click', handleLinkClick);
    return () => {
      document.removeEventListener('click', handleLinkClick);
    };
  }, []);

  // Strictly 'idle' before client mount so server and client HTML always match
  let effectiveStatus: AppStatusType = 'idle';
  let effectiveLabel = '';

  if (mounted) {
    if (propStatus && propStatus !== 'idle') {
      effectiveStatus = propStatus;
      effectiveLabel =
        propStatusText?.trim() || APP_STATUS_LABELS[propStatus] || '';
    } else if (appStatus !== 'idle') {
      effectiveStatus = appStatus;
      effectiveLabel = appLabel || APP_STATUS_LABELS[appStatus] || '';
    } else if (isRouteLoading) {
      effectiveStatus = 'fetching_listings';
      effectiveLabel = 'Loading';
    }
  }

  const { identity } = useAppConfig();
  const isActiveStatus = mounted && effectiveStatus !== 'idle';
  const visualMode: StatusVisualMode = isActiveStatus
    ? getStatusVisualMode(effectiveStatus)
    : 'idle';
  const statusTextColorClass = getStatusTextColorClass(visualMode);
  const isButton = Boolean(asButton || onClick);

  const brandShortName = mounted
    ? identity.short_name?.trim() || identity.app_name?.trim() || 'DD oodle'
    : 'DD oodle';
  const brandFullName = mounted
    ? identity.app_name?.trim() || 'DD oodle — Your Daily Discovery'
    : 'DD oodle — Your Daily Discovery';
  const accessibleStatusLabel =
    isActiveStatus && effectiveLabel
      ? `${brandFullName} — ${effectiveLabel}`
      : brandFullName;

  const markAnimate = (() => {
    switch (visualMode) {
      case 'loading':
        return { scale: [0.92, 1, 0.92], x: 0, opacity: 1 };
      case 'locating':
        return { scale: [0.95, 1.05, 0.95], x: 0, opacity: 1 };
      case 'success':
        return { scale: [1, 1.14, 1], x: 0, opacity: 1 };
      case 'offline':
        return { scale: 1, x: 0, opacity: [0.6, 1, 0.6] };
      case 'error':
        return { scale: 1, x: [0, -3, 3, -2, 2, 0], opacity: 1 };
      default:
        return { scale: 1, x: 0, opacity: 1 };
    }
  })();

  const markTransition = (() => {
    switch (visualMode) {
      case 'loading':
        return {
          duration: 1.5,
          repeat: Infinity,
          ease: 'easeInOut' as const,
        };
      case 'locating':
        return {
          duration: 1.3,
          repeat: Infinity,
          ease: 'easeInOut' as const,
        };
      case 'success':
        return {
          duration: 0.45,
          ease: [0.22, 1, 0.36, 1] as [number, number, number, number],
        };
      case 'offline':
        return {
          duration: 1.8,
          repeat: Infinity,
          ease: 'easeInOut' as const,
        };
      case 'error':
        return {
          duration: 0.42,
          ease: 'easeInOut' as const,
        };
      default:
        return { duration: 0.2 };
    }
  })();

  const logoIcon = (
    <div
      className="relative flex h-7 w-7 items-center justify-center shrink-0"
      data-testid={isActiveStatus ? 'logo-status-active' : undefined}
      data-status={effectiveStatus}
    >
      {!mounted ? (
        <DDoodleLogo variant="mark" size={28} forceDefault />
      ) : (
        <>
          {/* Loading / Updating / Routing / Syncing: Rotating orbital arc ring */}
          {visualMode === 'loading' && (
            <motion.svg
              key="logo-orbital-ring"
              aria-hidden="true"
              viewBox="0 0 36 36"
              animate={{ rotate: 360 }}
              transition={{ repeat: Infinity, duration: 1.05, ease: 'linear' }}
              className="pointer-events-none absolute -inset-1 h-9 w-9 text-teal-600 dark:text-teal-400"
            >
              <circle
                cx="18"
                cy="18"
                r="15.5"
                fill="none"
                stroke="currentColor"
                strokeOpacity="0.2"
                strokeWidth="2.2"
              />
              <path
                d="M18 2.5 A15.5 15.5 0 0 1 32.8 13.4"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
            </motion.svg>
          )}

          {/* Locating GPS: Expanding concentric radar ripples behind the logo mark */}
          {visualMode === 'locating' && (
            <>
              <motion.span
                key="logo-radar-1"
                aria-hidden="true"
                initial={{ scale: 0.85, opacity: 0.7 }}
                animate={{ scale: 1.6, opacity: 0 }}
                transition={{
                  duration: 1.4,
                  repeat: Infinity,
                  ease: 'easeOut',
                }}
                className="pointer-events-none absolute inset-0 rounded-full border-2 border-blue-500/80 dark:border-blue-400/80"
              />
              <motion.span
                key="logo-radar-2"
                aria-hidden="true"
                initial={{ scale: 0.85, opacity: 0.7 }}
                animate={{ scale: 1.6, opacity: 0 }}
                transition={{
                  duration: 1.4,
                  delay: 0.7,
                  repeat: Infinity,
                  ease: 'easeOut',
                }}
                className="pointer-events-none absolute inset-0 rounded-full border-2 border-sky-500/75 dark:border-sky-400/75"
              />
            </>
          )}

          {/* Success: Brief emerald ring flash */}
          {visualMode === 'success' && (
            <motion.span
              key={`logo-success-ring-${effectiveStatus}`}
              aria-hidden="true"
              initial={{ scale: 0.85, opacity: 0.9 }}
              animate={{ scale: 1.38, opacity: 0 }}
              transition={{ duration: 0.6, ease: 'easeOut' }}
              className="pointer-events-none absolute -inset-0.5 rounded-full border-2 border-emerald-500 dark:border-emerald-400"
            />
          )}

          {/* Offline / Reconnecting: Gentle amber breathing pulse */}
          {visualMode === 'offline' && (
            <motion.span
              key="logo-offline-pulse"
              aria-hidden="true"
              animate={{ opacity: [0.3, 0.95, 0.3], scale: [0.95, 1.1, 0.95] }}
              transition={{
                duration: 1.8,
                repeat: Infinity,
                ease: 'easeInOut',
              }}
              className="pointer-events-none absolute -inset-1 rounded-full border-2 border-amber-500/80 dark:border-amber-400/80"
            />
          )}

          {/* Error: Brief rose glow */}
          {visualMode === 'error' && (
            <motion.span
              key={`logo-error-glow-${effectiveStatus}`}
              aria-hidden="true"
              initial={{ scale: 0.9, opacity: 0.9 }}
              animate={{ scale: 1.25, opacity: 0 }}
              transition={{ duration: 0.75, ease: 'easeOut' }}
              className="pointer-events-none absolute -inset-1 rounded-full border-2 border-rose-500 bg-rose-500/15 dark:border-rose-400"
            />
          )}

          <motion.div
            key={`logo-mark-${visualMode}`}
            animate={markAnimate}
            transition={markTransition}
            className="relative z-10 flex items-center justify-center group-hover:scale-105 transition-transform duration-200"
          >
            <DDoodleLogo variant="mark" size={28} />
          </motion.div>
        </>
      )}
    </div>
  );

  const containerClasses = `flex items-center justify-center min-h-[44px] gap-1.5 sm:gap-2 group outline-none shrink-0 transition-colors ${className}`;

  // In-Map Floating Button Mode: Pure logo-mark animations only, zero visible status text
  if (isButton) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={accessibleStatusLabel}
        title={
          isActiveStatus && effectiveLabel
            ? `${brandShortName} — ${effectiveLabel}`
            : `${brandShortName} Home & Reveal Header`
        }
        className={containerClasses}
      >
        {logoIcon}
      </button>
    );
  }

  return (
    <div className={containerClasses}>
      {!hideTextOnIdle ? (
        <div className="flex items-center gap-2 min-w-0 select-none">
          <Link
            href="/"
            aria-label={`${brandFullName} Home`}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center shrink-0 outline-none cursor-pointer"
          >
            {logoIcon}
          </Link>

          <div className="flex flex-col leading-none gap-0.5 min-w-0">
            <Link
              href="/"
              className="whitespace-nowrap text-[15px] font-bold tracking-tight leading-none hover:opacity-90 transition-opacity select-none outline-none"
            >
              {brandShortName.toLowerCase() !== 'dd oodle' ? (
                <span className="text-slate-900 dark:text-white">
                  {brandShortName}
                </span>
              ) : (
                <>
                  <span className="text-[#C89B32] dark:text-[#E5BD57]">DD</span>{' '}
                  <span className="text-slate-900 dark:text-white">oodle</span>
                </>
              )}
            </Link>

            {/* Main Navbar Status: strictly borderless, background-free inline text colored by status */}
            {mounted ? (
              <AnimatePresence mode="wait" initial={false}>
                {isActiveStatus && effectiveLabel ? (
                  <motion.span
                    key={`status-text-${effectiveStatus}`}
                    data-testid="brand-status-pill"
                    data-status={effectiveStatus}
                    initial={{ opacity: 0, y: -2 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -2 }}
                    transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                    className={`pointer-events-none inline-flex items-center gap-1 text-[11px] font-semibold leading-none whitespace-nowrap max-w-[148px] sm:max-w-[190px] ${statusTextColorClass}`}
                  >
                    {visualMode === 'success' && (
                      <Check className="w-3 h-3 shrink-0" aria-hidden="true" />
                    )}
                    {visualMode === 'offline' && (
                      <WifiOff className="w-3 h-3 shrink-0" aria-hidden="true" />
                    )}
                    {visualMode === 'error' && (
                      <AlertCircle
                        className="w-3 h-3 shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <motion.span
                      animate={
                        visualMode === 'loading' || visualMode === 'locating'
                          ? { opacity: [0.55, 1, 0.55] }
                          : { opacity: 1 }
                      }
                      transition={
                        visualMode === 'loading' || visualMode === 'locating'
                          ? {
                              duration: 1.4,
                              repeat: Infinity,
                              ease: 'easeInOut',
                            }
                          : { duration: 0.15 }
                      }
                      className="truncate"
                    >
                      {effectiveLabel}
                    </motion.span>
                  </motion.span>
                ) : (
                  <motion.div
                    key="brand-hub-idle-pill"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.15 }}
                    className="z-20 flex items-center min-w-0 shrink-0"
                  >
                    <HubSwitcherPill variant="logo-pill" />
                  </motion.div>
                )}
              </AnimatePresence>
            ) : (
              <div className="z-20 flex items-center min-w-0 shrink-0">
                <HubSwitcherPill variant="logo-pill" />
              </div>
            )}
          </div>
        </div>
      ) : (
        /* On-Map Floating Logo Link: Pure animated mark only, zero status text */
        <Link
          href="/"
          aria-label={accessibleStatusLabel}
          title={
            isActiveStatus && effectiveLabel
              ? `${brandShortName} — ${effectiveLabel}`
              : `${brandShortName} Home`
          }
          className="min-h-[44px] min-w-[44px] outline-none flex items-center justify-center cursor-pointer"
        >
          {logoIcon}
        </Link>
      )}
    </div>
  );
}

export function BrandStatusLogo(props: BrandStatusLogoProps) {
  return <BrandStatusLogoInner {...props} />;
}

export { BrandStatusLogo as BrandLogoStatus };
export default BrandStatusLogo;
