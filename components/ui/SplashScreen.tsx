'use client';

import React, { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import DDoodleLogo from '@/components/ui/DDoodleLogo';

const SPLASH_SEEN_KEY = 'ddoodle_splash_seen';
const LEGACY_SPLASH_SEEN_KEY = 'ps_splash_seen';

let splashEvaluatedInTabMemory = false;

export function SplashScreen() {
  const pathname = usePathname() || '/';
  const [visible, setVisible] = useState(false);
  const [fadeOut, setFadeOut] = useState(false);
  const checkedRef = useRef(false);

  useEffect(() => {
    if (checkedRef.current || splashEvaluatedInTabMemory) return;
    checkedRef.current = true;
    splashEvaluatedInTabMemory = true;

    try {
      const hasSeen =
        sessionStorage.getItem(SPLASH_SEEN_KEY) === '1' ||
        sessionStorage.getItem(LEGACY_SPLASH_SEEN_KEY) === '1';
      sessionStorage.setItem(SPLASH_SEEN_KEY, '1');
      sessionStorage.setItem(LEGACY_SPLASH_SEEN_KEY, '1');

      // Never overlay deep routes like /explore, /bookings, or /guides, and render at most once per tab session on '/'
      if (hasSeen || pathname !== '/') {
        return;
      }
    } catch {
      return;
    }

    setVisible(true);

    const fadeTimer = window.setTimeout(() => {
      setFadeOut(true);
    }, 350);

    const hideTimer = window.setTimeout(() => {
      setVisible(false);
    }, 650);

    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(hideTimer);
    };
  }, [pathname]);

  // Immediately hide if client-side route navigation leaves '/'
  if (!visible || pathname !== '/') return null;

  return (
    <div
      aria-hidden="true"
      className={`fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-[#060B19] transition-opacity duration-300 pointer-events-none ${
        fadeOut ? 'opacity-0' : 'opacity-100'
      }`}
    >
      <div className="relative flex flex-col items-center">
        <div className="absolute -inset-8 rounded-full bg-gradient-to-tr from-blue-500/20 via-orange-500/15 to-emerald-500/20 blur-2xl animate-pulse" />
        <div className="relative transform transition-transform duration-500 scale-100">
          <DDoodleLogo variant="icon" size={48} />
        </div>
        <div className="mt-6 flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-blue-500 animate-bounce [animation-delay:-0.3s]" />
          <span className="h-1.5 w-1.5 rounded-full bg-orange-500 animate-bounce [animation-delay:-0.15s]" />
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-bounce" />
        </div>
      </div>
    </div>
  );
}

export default SplashScreen;
