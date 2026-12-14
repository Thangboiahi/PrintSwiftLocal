'use client';

import React, { useEffect, useId, useState } from 'react';
import { Compass, Home, RotateCcw } from 'lucide-react';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { DEFAULT_APP_IDENTITY } from '@/lib/config/types';
import { useHydrated } from '@/hooks/useHydrated';
import { DDoodleLogo } from '@/components/ui/DDoodleLogo';

export interface AppBrandLoaderProps {
  mode?: 'fullscreen' | 'inline';
  message?: string;
  className?: string;
}

export function AppBrandLoader({
  mode = 'fullscreen',
  message,
  className = '',
}: AppBrandLoaderProps) {
  const uniqueId = useId().replace(/:/g, '');
  const tealGradId = `loader-teal-${uniqueId}`;
  const goldGradId = `loader-gold-${uniqueId}`;
  const glowGradId = `loader-glow-${uniqueId}`;
  const isHydrated = useHydrated();
  const { identity: liveIdentity } = useAppConfig();
  const identity = isHydrated ? liveIdentity : DEFAULT_APP_IDENTITY;
  const [showRecovery, setShowRecovery] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setShowRecovery(true);
    }, 4500);
    return () => clearTimeout(timer);
  }, []);

  const hasCustomLogo =
    (identity.logo_mode === 'svg' &&
      Boolean(identity.custom_icon_svg || identity.custom_logo_svg)) ||
    (identity.logo_mode === 'image_url' &&
      Boolean(identity.logo_url || identity.logo_light_url || identity.logo_dark_url));
  const brandName =
    identity.short_name?.trim() || identity.app_name?.trim() || 'DD oodle';
  const brandTagline = identity.tagline?.trim() || 'Your Daily Discovery';

  const containerClasses =
    mode === 'fullscreen'
      ? 'fixed inset-0 z-[40] flex flex-col items-center justify-center overflow-hidden px-6 bg-[var(--ps-bg)]/95 text-[var(--ps-text)] backdrop-blur-sm h-[100dvh] w-full max-w-full'
      : 'w-full max-w-full min-h-[calc(100dvh-140px)] flex flex-col items-center justify-center overflow-hidden px-6 py-10 text-[var(--ps-text)]';

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading DD oodle"
      data-testid="app-brand-loader"
      className={`${containerClasses} ${className}`}
    >
      <div className="flex flex-col items-center justify-center text-center select-none max-w-sm w-full">
        {/* Map Scene & Connected Pins SVG (or configured Custom Brand Logo) */}
        <div className="relative w-32 h-32 flex items-center justify-center mb-5 shrink-0">
          {hasCustomLogo ? (
            <div className="relative flex h-24 w-24 items-center justify-center rounded-3xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-lg">
              <DDoodleLogo variant="icon" size={56} />
              <div className="pointer-events-none absolute inset-0 rounded-3xl border-2 border-theme-primary/35 animate-pulse" />
            </div>
          ) : (
            <svg
              viewBox="0 0 140 140"
              className="w-full h-full overflow-visible"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
            >
              <defs>
                <linearGradient
                  id={tealGradId}
                  x1="8"
                  y1="15"
                  x2="30"
                  y2="50"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop offset="0%" stopColor="#1D7578" />
                  <stop offset="100%" stopColor="#0E4447" />
                </linearGradient>

                <linearGradient
                  id={goldGradId}
                  x1="20"
                  y1="50"
                  x2="56"
                  y2="15"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop offset="0%" stopColor="#C89B32" />
                  <stop offset="55%" stopColor="#E5BD57" />
                  <stop offset="100%" stopColor="#D4A63E" />
                </linearGradient>

                <radialGradient
                  id={glowGradId}
                  cx="50%"
                  cy="50%"
                  r="50%"
                  fx="50%"
                  fy="50%"
                >
                  <stop offset="0%" stopColor="#E5BD57" stopOpacity="0.8" />
                  <stop offset="100%" stopColor="#C89B32" stopOpacity="0" />
                </radialGradient>
              </defs>

              {/* Faint Concentric Discovery Radar Rings */}
              <circle
                cx="70"
                cy="68"
                r="36"
                stroke="#1D7578"
                strokeWidth="1.2"
                strokeDasharray="3 3"
                opacity="0.35"
              />
              <circle
                cx="70"
                cy="68"
                r="44"
                stroke="#C89B32"
                strokeWidth="1.2"
                strokeDasharray="4 4"
                opacity="0.25"
              />

              {/* Subtle Dotted Map-Route Arcs in Background */}
              <path
                d="M 28 85 C 42 100, 98 100, 112 85"
                stroke="currentColor"
                strokeWidth="1"
                strokeDasharray="2 4"
                className="text-slate-300 dark:text-slate-700/60"
              />
              <path
                d="M 32 45 C 50 30, 90 30, 108 45"
                stroke="currentColor"
                strokeWidth="1"
                strokeDasharray="2 4"
                className="text-slate-300 dark:text-slate-700/60"
              />

              {/* Scaled & Centered Connected Pins Group (Logo native 64x64 mapped into 140x140) */}
              <g transform="translate(22, 20) scale(1.5)">
                {/* 1. Left Forest-Teal Pin */}
                <g>
                  <path
                    d="M19 15C12.9249 15 8 19.9249 8 26C8 34.2 19 50 19 50C19 50 30 34.2 30 26C30 19.9249 25.0751 15 19 15Z"
                    fill={`url(#${tealGradId})`}
                  />
                  <path
                    d="M19 15V50C19 50 30 34.2 30 26C30 19.9249 25.0751 15 19 15Z"
                    fill="#092E30"
                    fillOpacity="0.22"
                  />
                  <circle cx="19" cy="26" r="4.3" fill={`url(#${goldGradId})`} />
                </g>

                {/* 2. Connecting Golden S-Curve Map Route */}
                <path
                  d="M19 50C25.2 46.8 29.1 40.6 30.8 32.4C31.8 27.3 33.2 22.3 36.6 18.8L40.5 22.5L36.5 34C34.2 43.2 28.2 50.4 19 50Z"
                  fill={`url(#${goldGradId})`}
                />

                {/* Centerline Route Arc */}
                <path
                  d="M 19 46 Q 30 34 38 23"
                  stroke="#FFFFFF"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  opacity="0.85"
                />

                {/* 3. Right Warm-Gold Pin */}
                <g style={{ transformOrigin: '45px 32px' }}>
                  <path
                    d="M45 15C38.9249 15 34 19.9249 34 26C34 34.2 45 50 45 50C45 50 56 34.2 56 26C56 19.9249 51.0751 15 45 15Z"
                    fill={`url(#${goldGradId})`}
                  />
                  <path
                    d="M45 15V50C45 50 56 34.2 56 26C56 19.9249 51.0751 15 45 15Z"
                    fill="#8C6414"
                    fillOpacity="0.18"
                  />
                  <circle cx="45" cy="26" r="4.3" fill="#FFFFFF" />

                  <circle
                    cx="45"
                    cy="26"
                    r="6"
                    fill={`url(#${glowGradId})`}
                    opacity="0.7"
                  />
                </g>
              </g>
            </svg>
            )}
          </div>

          {/* DD oodle Wordmark + Tagline Lockup */}
          <div className="space-y-1.5 flex flex-col items-center">
            <div className="text-2xl font-black tracking-tight leading-none">
              {/^dd\s+oodle$/i.test(brandName) ? (
                <>
                  <span className="text-[#C89B32] dark:text-[#E5BD57]">DD</span>{' '}
                  <span className="text-[var(--text-primary)]">oodle</span>
                </>
              ) : (
                <span className="text-[var(--text-primary)]">{brandName}</span>
              )}
            </div>

            <div className="text-xs sm:text-sm font-medium tracking-wide text-[var(--ps-text-muted)]">
              {brandTagline}
            </div>

            {/* Subtle Map-Route Progress Bar */}
            <div className="w-28 h-1 rounded-full bg-[var(--ps-border)] overflow-hidden mt-3 relative">
              <div className="dd-shimmer h-full w-full rounded-full" />
            </div>

            {message && (
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 pt-2 animate-pulse">
                {message}
              </p>
            )}

            {showRecovery && (
              <div
                data-testid="app-brand-loader-recovery"
                className="mt-5 w-full rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 shadow-sm space-y-2.5"
              >
                <p className="text-xs font-medium text-[var(--ps-text-muted)]">
                  Taking longer than expected?
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (typeof window !== 'undefined') {
                        window.location.reload();
                      }
                    }}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] transition hover:opacity-95 cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Retry</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (typeof window !== 'undefined') {
                        window.location.assign('/');
                      }
                    }}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] transition hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                  >
                    <Home className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Home</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (typeof window !== 'undefined') {
                        window.location.assign('/explore');
                      }
                    }}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] transition hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                  >
                    <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Explore</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
  );
}

export default AppBrandLoader;
