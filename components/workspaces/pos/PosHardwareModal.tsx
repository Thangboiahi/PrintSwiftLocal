// =============================================================================
// Sprint v36a — POS Hardware Configuration Modal
// Thermal Printers (80mm / 58mm) · Bluetooth / USB / RawBT / Browser
// RJ11 Solenoid Cash Drawer Kick · Auto-Print on Sale · Test Slip
// =============================================================================

'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  Bluetooth,
  Check,
  CheckCircle2,
  DollarSign,
  HelpCircle,
  Laptop,
  Loader2,
  Lock,
  Printer,
  Radio,
  RefreshCw,
  Settings,
  Smartphone,
  Sliders,
  Sparkles,
  Terminal,
  Usb,
  Volume2,
  Wallet,
  X,
} from 'lucide-react';
import { toast } from '@/components/ui/ToastProvider';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import {
  disconnectPosHardware,
  getPosHardwareConfig,
  kickCashDrawer,
  printEscposTestSlip,
  savePosHardwareConfig,
  type PosHardwareConfig,
  type PosPaperWidth,
  type PosPrinterConnectionMode,
} from '@/lib/pos/escposPrinter';

export interface PosHardwareModalProps {
  isOpen: boolean;
  onClose: () => void;
  listingTitle?: string;
}

interface ConnectionOption {
  id: PosPrinterConnectionMode;
  title: string;
  subtitle: string;
  icon: typeof Printer;
  badge?: string;
  recommended?: boolean;
}

const CONNECTION_OPTIONS: ConnectionOption[] = [
  {
    id: 'browser_print',
    title: 'Browser Print Sheet',
    subtitle: 'Standard print dialog with 80mm thermal CSS page layout. Universal on all devices.',
    icon: Laptop,
  },
  {
    id: 'bluetooth_escpos',
    title: 'Bluetooth ESC/POS',
    subtitle: 'Direct silent thermal printing over WebBluetooth. Zero print popups on Chrome/Android.',
    icon: Bluetooth,
    recommended: true,
  },
  {
    id: 'usb_escpos',
    title: 'USB ESC/POS',
    subtitle: 'Direct high-speed wired USB thermal printing over WebUSB on Desktop/Android.',
    icon: Usb,
  },
  {
    id: 'rawbt_intent',
    title: 'Android RawBT App',
    subtitle: 'Dispatches silent background print jobs through the installed RawBT Printer service.',
    icon: Smartphone,
    badge: 'Android',
  },
];

export function PosHardwareModal({
  isOpen,
  onClose,
  listingTitle,
}: PosHardwareModalProps) {
  const isHydrated = useHydrated();

  const [config, setConfig] = useState<PosHardwareConfig>(getPosHardwareConfig);
  const [isTestingSlip, setIsTestingSlip] = useState(false);
  const [isKickingDrawer, setIsKickingDrawer] = useState(false);

  useModalLock(isOpen, onClose);

  useEffect(() => {
    if (isOpen) {
      setConfig(getPosHardwareConfig());
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const updateConfig = useCallback(
    (updater: (prev: PosHardwareConfig) => PosHardwareConfig) => {
      setConfig((prev) => {
        const next = updater(prev);
        savePosHardwareConfig(next);
        return next;
      });
    },
    []
  );

  const handleSelectMode = (mode: PosPrinterConnectionMode) => {
    updateConfig((prev) => ({ ...prev, connectionMode: mode }));
    toast.info(`Switched connection mode to ${mode.replace(/_/g, ' ').toUpperCase()}`);
  };

  const handleSelectPaperWidth = (width: PosPaperWidth) => {
    updateConfig((prev) => ({ ...prev, paperWidth: width }));
  };

  const handleToggleAutoPrint = () => {
    updateConfig((prev) => ({
      ...prev,
      autoPrintReceipt: !prev.autoPrintReceipt,
    }));
  };

  const handleToggleAutoDrawer = () => {
    updateConfig((prev) => ({
      ...prev,
      autoOpenDrawerOnCash: !prev.autoOpenDrawerOnCash,
    }));
  };

  const handleDisconnect = () => {
    disconnectPosHardware();
    updateConfig((prev) => ({
      ...prev,
      bluetoothDeviceName: null,
      usbDeviceName: null,
    }));
    toast.success('Disconnected active POS printer session.');
  };

  const handlePrintTestSlip = async () => {
    setIsTestingSlip(true);
    try {
      const res = await printEscposTestSlip(config);
      if (res.success) {
        toast.success(res.message);
      } else {
        toast.error(res.message);
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not print test slip.'
      );
    } finally {
      setIsTestingSlip(false);
    }
  };

  const handleKickDrawer = async () => {
    setIsKickingDrawer(true);
    try {
      const res = await kickCashDrawer(config);
      if (res.success) {
        toast.success('RJ11 Cash Drawer Kick command dispatched.');
      } else {
        toast.warning(res.message);
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not open cash drawer.'
      );
    } finally {
      setIsKickingDrawer(false);
    }
  };

  if (!isHydrated || !isOpen) return null;

  return createPortal(
    <AnimatePresence>
      <div
        className="fixed inset-0 z-[9998] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs overflow-y-auto overscroll-contain"
        data-testid="pos-hardware-modal-backdrop"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 12 }}
          transition={{ duration: 0.18, ease: 'easeOut' }}
          className="relative w-full max-w-xl max-h-[92dvh] flex flex-col rounded-3xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl overflow-hidden my-auto"
          role="dialog"
          aria-modal="true"
          aria-label="POS Hardware Settings"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-3 border-b border-[var(--ps-border)] px-5 py-4 shrink-0 bg-[var(--ps-bg)]/60">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shrink-0 shadow-xs">
                <Sliders className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-extrabold text-[var(--ps-text)] truncate">
                  POS Hardware & Thermal Printer
                </h2>
                <p className="text-xs text-[var(--ps-text-muted)] truncate">
                  {listingTitle
                    ? `${listingTitle} · Hardware Peripherals`
                    : 'Configure thermal printer, paper width & cash drawer'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close hardware settings"
              className="inline-flex min-h-[44px] min-w-[44px] h-11 w-11 items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto overscroll-contain p-5 space-y-5">
            {/* 1. Connection Mode Selector */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  Printer Connection Mode
                </label>
                <span className="text-[11px] font-semibold text-[var(--ps-accent)]">
                  Direct ESC/POS
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {CONNECTION_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const isSelected = config.connectionMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleSelectMode(opt.id)}
                      data-testid={`pos-mode-btn-${opt.id}`}
                      className={`relative flex flex-col p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                        isSelected
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/8 shadow-xs'
                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] hover:border-[var(--ps-accent)]/50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <div className="flex items-center gap-2">
                          <div
                            className={`flex h-8 w-8 items-center justify-center rounded-xl ${
                              isSelected
                                ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text)]'
                            }`}
                          >
                            <Icon className="h-4 w-4" />
                          </div>
                          <span className="text-xs font-extrabold text-[var(--ps-text)]">
                            {opt.title}
                          </span>
                        </div>
                        {isSelected && (
                          <div className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]">
                            <Check className="h-3 w-3 stroke-[3]" />
                          </div>
                        )}
                        {!isSelected && opt.recommended && (
                          <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-extrabold text-emerald-700 dark:text-emerald-300">
                            Recommended
                          </span>
                        )}
                        {!isSelected && opt.badge && (
                          <span className="rounded bg-sky-500/10 px-1.5 py-0.5 text-[9px] font-extrabold text-sky-700 dark:text-sky-300">
                            {opt.badge}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[var(--ps-text-muted)] leading-relaxed">
                        {opt.subtitle}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Paired Device Status (if Bluetooth or USB) */}
            {(config.connectionMode === 'bluetooth_escpos' ||
              config.connectionMode === 'usb_escpos') && (
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--ps-text)] inline-flex items-center gap-1.5">
                    {config.connectionMode === 'bluetooth_escpos' ? (
                      <Bluetooth className="h-3.5 w-3.5 text-sky-500" />
                    ) : (
                      <Usb className="h-3.5 w-3.5 text-amber-500" />
                    )}
                    <span>Paired Device</span>
                  </span>

                  {(config.bluetoothDeviceName || config.usbDeviceName) && (
                    <button
                      type="button"
                      onClick={handleDisconnect}
                      className="text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                    >
                      Disconnect
                    </button>
                  )}
                </div>

                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="font-mono font-semibold text-[var(--ps-text)] truncate">
                    {config.connectionMode === 'bluetooth_escpos'
                      ? config.bluetoothDeviceName || 'No Bluetooth printer paired yet'
                      : config.usbDeviceName || 'No USB printer claimed yet'}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold shrink-0 ${
                      config.bluetoothDeviceName || config.usbDeviceName
                        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {config.bluetoothDeviceName || config.usbDeviceName
                      ? 'Ready'
                      : 'Pair on Print'}
                  </span>
                </div>
              </div>
            )}

            {/* 2. Paper Width Selector */}
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                Thermal Paper Width
              </label>

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => handleSelectPaperWidth('80mm')}
                  data-testid="pos-paper-80mm-btn"
                  className={`flex items-center justify-between p-3.5 rounded-2xl border transition cursor-pointer ${
                    config.paperWidth === '80mm'
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/8 font-bold'
                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                  }`}
                >
                  <div className="text-left">
                    <p className="text-xs font-black text-[var(--ps-text)]">
                      80mm Standard
                    </p>
                    <p className="text-[11px] text-[var(--ps-text-muted)]">
                      48 columns · Wide bill
                    </p>
                  </div>
                  {config.paperWidth === '80mm' && (
                    <CheckCircle2 className="h-4 w-4 text-[var(--ps-accent)]" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectPaperWidth('58mm')}
                  data-testid="pos-paper-58mm-btn"
                  className={`flex items-center justify-between p-3.5 rounded-2xl border transition cursor-pointer ${
                    config.paperWidth === '58mm'
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/8 font-bold'
                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                  }`}
                >
                  <div className="text-left">
                    <p className="text-xs font-black text-[var(--ps-text)]">
                      58mm Compact
                    </p>
                    <p className="text-[11px] text-[var(--ps-text-muted)]">
                      32 columns · Mobile slip
                    </p>
                  </div>
                  {config.paperWidth === '58mm' && (
                    <CheckCircle2 className="h-4 w-4 text-[var(--ps-accent)]" />
                  )}
                </button>
              </div>
            </div>

            {/* 3. Automation Toggles */}
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                Automation & Drawer Rules
              </label>

              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] divide-y divide-[var(--ps-border)]">
                {/* Auto-Print Toggle */}
                <div className="flex items-center justify-between gap-3 p-3.5">
                  <div className="space-y-0.5">
                    <p className="text-xs font-bold text-[var(--ps-text)]">
                      Auto-Print Receipt on Sale
                    </p>
                    <p className="text-[11px] text-[var(--ps-text-muted)]">
                      Dispatches thermal slip automatically when a counter sale completes.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleToggleAutoPrint}
                    role="switch"
                    aria-checked={config.autoPrintReceipt}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                      config.autoPrintReceipt
                        ? 'bg-[var(--ps-accent)]'
                        : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                        config.autoPrintReceipt ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {/* Auto-Open Cash Drawer Toggle */}
                <div className="flex items-center justify-between gap-3 p-3.5">
                  <div className="space-y-0.5">
                    <p className="text-xs font-bold text-[var(--ps-text)]">
                      Auto-Open Cash Drawer on Cash Sale
                    </p>
                    <p className="text-[11px] text-[var(--ps-text-muted)]">
                      Sends RJ11 solenoid kick pulse whenever Cash or Split-Cash tender is accepted.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleToggleAutoDrawer}
                    role="switch"
                    aria-checked={config.autoOpenDrawerOnCash}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                      config.autoOpenDrawerOnCash
                        ? 'bg-[var(--ps-accent)]'
                        : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                        config.autoOpenDrawerOnCash ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </div>
            </div>

            {/* 4. Peripheral Diagnostic Testing */}
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                Peripheral Diagnostics
              </label>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handlePrintTestSlip}
                  disabled={isTestingSlip}
                  data-testid="pos-print-test-slip-btn"
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
                >
                  {isTestingSlip ? (
                    <Loader2 className="h-4 w-4 animate-spin text-[var(--ps-accent)]" />
                  ) : (
                    <Printer className="h-4 w-4 text-[var(--ps-accent)]" />
                  )}
                  <span>Print Test Slip</span>
                </button>

                <button
                  type="button"
                  onClick={handleKickDrawer}
                  disabled={isKickingDrawer}
                  data-testid="pos-kick-drawer-btn"
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
                >
                  {isKickingDrawer ? (
                    <Loader2 className="h-4 w-4 animate-spin text-emerald-600" />
                  ) : (
                    <Wallet className="h-4 w-4 text-emerald-600" />
                  )}
                  <span>Kick Cash Drawer</span>
                </button>
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="border-t border-[var(--ps-border)] bg-[var(--ps-bg)]/80 px-5 py-3.5 flex items-center justify-between shrink-0">
            <span className="text-xs text-[var(--ps-text-muted)] font-semibold">
              Changes save automatically on this terminal
            </span>
            <button
              type="button"
              onClick={onClose}
              data-testid="pos-hardware-done-btn"
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] px-5 text-xs font-extrabold hover:opacity-95 cursor-pointer shadow-xs"
            >
              Done
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>,
    document.body
  );
}

export default PosHardwareModal;
