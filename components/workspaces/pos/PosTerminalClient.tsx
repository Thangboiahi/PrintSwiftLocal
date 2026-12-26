'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  Banknote,
  Barcode,
  ScanLine,
  Bus,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  FileText,
  Layers,
  Loader2,
  Lock,
  Minus,
  Package,
  Percent,
  Plus,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  Search,
  ShoppingBag,
  ShoppingCart,
  Sliders,
  Sparkles,
  Split,
  Store,
  Trash2,
  Trophy,
  Tv,
  UtensilsCrossed,
  Volume2,
  VolumeX,
  Wallet,
  X,
} from 'lucide-react';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { FormModal } from '@/components/ui/FormModal';
import { PhoneInput } from '@/components/ui/PhoneInput';
import { toast } from '@/components/ui/ToastProvider';
import { formatDbEnumLabel } from '@/lib/formatters/enum-labels';
import {
  ScrollableTabRail,
  type ScrollableTabItem,
} from '@/components/workspaces/superadmin/ScrollableTabRail';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import type { CanonicalWorkspaceHat } from '@/lib/auth/workspace-guard';
import { generateQrCodeMatrix } from '@/lib/payments/qr-code';
import {
  buildPosUpiDeepLink,
  calculatePosPrintJobTotal,
  DEFAULT_POS_PRINT_RATE_CARD,
  formatPosInr,
  inferDefaultPosVertical,
  normalizePrintRateCard,
  type PosCartLine,
  type PosCompletedSalePayload,
  type PosDiningMode,
  type PosListingSummary,
  type PosMenuItem,
  type PosPaymentMethod,
  type PosPrintJobMeta,
  type PosProductItem,
  type PosRegisterShift,
  type PosVerticalMode,
} from '@/lib/pos/types';
import { usePosBarcodeScanner } from '@/lib/pos/barcodeScanner';
import { LazyUniversalScannerModal, type ScanFeedback } from '@/components/scanner/LazyUniversalScannerModal';
import type { ParsedScan } from '@/lib/scanner/parse-scan-payload';
import {
  getPosHardwareConfig,
  kickCashDrawer,
  printEscposReceipt,
} from '@/lib/pos/escposPrinter';
import { broadcastPosDisplay } from '@/lib/pos/displayChannel';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { PosReceiptModal } from '@/components/workspaces/pos/PosReceiptModal';
import { PosShiftModal } from '@/components/workspaces/pos/PosShiftModal';
import { PosRecentReceiptsDrawer } from '@/components/workspaces/pos/PosRecentReceiptsDrawer';
import { PosHardwareModal } from '@/components/workspaces/pos/PosHardwareModal';
import { PosKitchenTicketsStrip } from '@/components/workspaces/pos/PosKitchenTicketsStrip';
import { useOwnerCapabilities } from '@/lib/subscriptions/entitlements';
import { useScannerEntitlements } from '@/lib/scanner/use-scanner-entitlements';

export interface PosTerminalClientProps {
  authorizedHats: CanonicalWorkspaceHat[];
  operatorName: string;
  initialListings: PosListingSummary[];
  initialListingId?: string | null;
  initialMode?: PosVerticalMode | null;
  initialShift: PosRegisterShift | null;
  initialProducts: PosProductItem[];
  initialMenuItems: PosMenuItem[];
  initialCanUsePos?: boolean;
  initialPlanName?: string;
  isSuperAdminBypass?: boolean;
  /** Ready for Part 2's Receipt Modal & print/WhatsApp share drawer */
  onSaleCompleted?: (sale: PosCompletedSalePayload) => void;
}

const TAX_PRESETS = [
  { value: 0, label: 'No Tax' },
  { value: 5, label: '5% GST' },
  { value: 12, label: '12% GST' },
  { value: 18, label: '18% GST' },
] as const;

const CASH_DENOMINATIONS = [100, 200, 500, 2000] as const;

function UpiQrCanvas({ text, size = 188 }: { text: string; size?: number }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !text) return;
    const matrix = generateQrCodeMatrix(text);
    if (!matrix) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const margin = 2;
    const modules = matrix.length + margin * 2;
    const scale = Math.max(2, Math.floor(size / modules));
    const pixelSize = modules * scale;
    canvas.width = pixelSize;
    canvas.height = pixelSize;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, pixelSize, pixelSize);
    ctx.fillStyle = '#0f172a';

    for (let r = 0; r < matrix.length; r++) {
      for (let c = 0; c < matrix[r].length; c++) {
        if (matrix[r][c]) {
          ctx.fillRect((c + margin) * scale, (r + margin) * scale, scale, scale);
        }
      }
    }
  }, [text, size]);

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      aria-label="UPI Payment QR Code"
      className="mx-auto rounded-xl border border-slate-200 bg-white p-2 shadow-xs"
      style={{ width: size, height: size }}
    />
  );
}

export function PosTerminalClient({
  authorizedHats,
  operatorName,
  initialListings,
  initialListingId = null,
  initialMode = null,
  initialShift,
  initialProducts,
  initialMenuItems,
  initialCanUsePos = false,
  initialPlanName = 'Current Plan',
  isSuperAdminBypass = false,
  onSaleCompleted,
}: PosTerminalClientProps) {
  const isHydrated = useHydrated();
  const [listings] = useState<PosListingSummary[]>(initialListings);
  const [selectedListingId, setSelectedListingId] = useState<string>(() => {
    if (
      initialListingId &&
      initialListings.some((l) => l.id === initialListingId)
    ) {
      return initialListingId;
    }
    return initialListings[0]?.id || '';
  });

  const selectedListing = useMemo(
    () => listings.find((l) => l.id === selectedListingId) || listings[0] || null,
    [listings, selectedListingId]
  );

  const isSuperAdmin =
    Boolean(isSuperAdminBypass) ||
    authorizedHats.includes('master_control');

  const ownerCaps = useOwnerCapabilities(
    selectedListing?.owner_id ?? null,
    selectedListing?.id ?? null,
    isSuperAdmin
  );

  const isInitialListingActive =
    !selectedListing ||
    selectedListing.id === (initialListingId || initialListings[0]?.id || '');

  const canUsePos = isSuperAdmin
    ? true
    : ownerCaps.isLoading && isInitialListingActive
      ? initialCanUsePos
      : selectedListing
        ? ownerCaps.canUsePos
        : initialCanUsePos;

  const activePosPlanName =
    ownerCaps.isLoading && isInitialListingActive
      ? initialPlanName
      : ownerCaps.planName || initialPlanName;

  const [verticalMode, setVerticalMode] = useState<PosVerticalMode>(() => {
    if (initialMode) return initialMode;
    return inferDefaultPosVertical(
      (
        initialListings.find((l) => l.id === initialListingId) ||
        initialListings[0]
      )?.listing_vertical
    );
  });

  // Live per-listing operational data
  const [activeShift, setActiveShift] = useState<PosRegisterShift | null>(
    initialShift
  );
  const [products, setProducts] = useState<PosProductItem[]>(initialProducts);
  const [menuItems, setMenuItems] = useState<PosMenuItem[]>(initialMenuItems);
  const [isLoadingListing, setIsLoadingListing] = useState(false);

  // Catalog filters & restaurant controls
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [includeVaultDrafts, setIncludeVaultDrafts] = useState(false);
  const [diningMode, setDiningMode] = useState<PosDiningMode>('dine_in');
  const [tableOrTokenLabel, setTableOrTokenLabel] = useState('');

  // Print Job Builder state
  const [printSpec, setPrintSpec] = useState<PosPrintJobMeta>({
    pages: 1,
    copies: 1,
    color_mode: 'bw',
    sides: 'single',
    paper_size: 'A4',
    binding: false,
    lamination: false,
    document_label: '',
  });

  // Cart & pricing controls
  const [cart, setCart] = useState<PosCartLine[]>([]);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [discountType, setDiscountType] = useState<'flat' | 'percent'>('flat');
  const [discountValue, setDiscountValue] = useState('');
  const [taxRatePct, setTaxRatePct] = useState<number>(0);
  const [orderNotes, setOrderNotes] = useState('');

  // Modals & sheets
  const [isMobileCartOpen, setIsMobileCartOpen] = useState(false);
  const [isCustomItemOpen, setIsCustomItemOpen] = useState(false);
  const [customTitle, setCustomTitle] = useState('');
  const [customPrice, setCustomPrice] = useState('');
  const [customQty, setCustomQty] = useState('1');
  const [customItemTouched, setCustomItemTouched] = useState(false);
  const [isClearCartConfirmOpen, setIsClearCartConfirmOpen] = useState(false);

  // Payment Tender Modal state
  const [isTenderModalOpen, setIsTenderModalOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PosPaymentMethod>('cash');
  const [cashTenderedStr, setCashTenderedStr] = useState('');
  const [splitDigitalStr, setSplitDigitalStr] = useState('');
  const [isCharging, setIsCharging] = useState(false);
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [lastCompletedSale, setLastCompletedSale] =
    useState<PosCompletedSalePayload | null>(null);

  // v34b: Receipt Modal, Cash Register Shift Modal & Recent Receipts Drawer
  const [activeReceiptSale, setActiveReceiptSale] =
    useState<PosCompletedSalePayload | null>(null);
  const [receiptModalMode, setReceiptModalMode] = useState<'fresh' | 'reprint'>(
    'fresh'
  );
  const [isShiftModalOpen, setIsShiftModalOpen] = useState(false);
  // Receipt Lookup QR (/q/r/<listing>?rc=…) lands here as ?receipt=CODE and re-opens that receipt.
  const [scannedReceiptCode] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const rc = new URLSearchParams(window.location.search).get('receipt');
    return rc && /^[A-Za-z0-9._-]{3,80}$/.test(rc) ? rc.toUpperCase() : null;
  });
  const [isReceiptsDrawerOpen, setIsReceiptsDrawerOpen] = useState(Boolean(scannedReceiptCode));
  const [isHardwareModalOpen, setIsHardwareModalOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const justCompletedSaleRef = useRef<boolean>(false);

  // Ref-counted scroll lock + Escape/Android-back handling for Mobile Cart & Tender Modal
  const closeMobileCart = useCallback(() => setIsMobileCartOpen(false), []);
  const closeTenderModal = useCallback(() => {
    if (!isCharging) setIsTenderModalOpen(false);
  }, [isCharging]);

  useModalLock(isMobileCartOpen, closeMobileCart);
  useModalLock(isTenderModalOpen, closeTenderModal);

  useEffect(() => {
    if (!isTenderModalOpen && !isMobileCartOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (isTenderModalOpen) {
        if (!isCharging) {
          e.preventDefault();
          setIsTenderModalOpen(false);
        }
      } else if (isMobileCartOpen) {
        e.preventDefault();
        setIsMobileCartOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isTenderModalOpen, isMobileCartOpen, isCharging]);

  // Reload live data whenever user switches listing or taps Refresh
  const didMountListingRef = useRef<string>(selectedListingId);

  const loadListingPosData = useCallback(async (targetListingId: string) => {
    if (!targetListingId || !isSupabaseConfigured()) return;
    setIsLoadingListing(true);
    try {
      const [shiftRes, prodRes, menuRes] = await Promise.all([
        supabase
          .from('pos_register_shifts')
          .select('*')
          .eq('listing_id', targetListingId)
          .eq('status', 'open')
          .maybeSingle(),
        supabase
          .from('marketplace_products')
          .select(
            'id, listing_id, title, category, price, unit, sku, thumbnail_url, is_published, is_active, track_inventory, stock_quantity, in_stock'
          )
          .eq('listing_id', targetListingId)
          .neq('is_active', false)
          .order('is_published', { ascending: false })
          .order('title', { ascending: true }),
        supabase
          .from('restaurant_menu_items')
          .select(
            'id, listing_id, category_name, name, description, diet_type, base_price_inr, in_stock, is_bestseller, image_url, sort_order'
          )
          .eq('listing_id', targetListingId)
          .order('sort_order', { ascending: true })
          .order('name', { ascending: true }),
      ]);

      setActiveShift(
        !shiftRes.error && shiftRes.data
          ? (shiftRes.data as PosRegisterShift)
          : null
      );

      if (!prodRes.error && Array.isArray(prodRes.data)) {
        setProducts(
          (prodRes.data as Array<Record<string, unknown>>).map((p) => ({
            id: String(p.id),
            listing_id: String(p.listing_id),
            title: String(p.title || ''),
            category: String(p.category || 'General'),
            price: Number(p.price || 0),
            unit: String(p.unit || 'piece'),
            sku: p.sku ? String(p.sku) : null,
            thumbnail_url: p.thumbnail_url ? String(p.thumbnail_url) : null,
            is_published: p.is_published !== false,
            is_active: p.is_active !== false,
            track_inventory: p.track_inventory !== false,
            stock_quantity: Number(p.stock_quantity ?? 0),
            in_stock: p.in_stock !== false,
          }))
        );
      } else {
        setProducts([]);
      }

      if (!menuRes.error && Array.isArray(menuRes.data)) {
        setMenuItems(
          (menuRes.data as Array<Record<string, unknown>>).map((m) => ({
            id: String(m.id),
            listing_id: String(m.listing_id),
            category_name: String(m.category_name || 'Mains'),
            name: String(m.name || ''),
            description: m.description ? String(m.description) : null,
            diet_type:
              m.diet_type === 'veg' || m.diet_type === 'egg'
                ? m.diet_type
                : 'non_veg',
            base_price_inr: Number(m.base_price_inr || 0),
            in_stock: m.in_stock !== false,
            is_bestseller: m.is_bestseller === true,
            image_url: m.image_url ? String(m.image_url) : null,
            sort_order: Number(m.sort_order ?? 0),
          }))
        );
      } else {
        setMenuItems([]);
      }
    } catch {
      toast.error('Failed to sync live POS catalog.');
    } finally {
      setIsLoadingListing(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedListingId) return;
    if (didMountListingRef.current === selectedListingId) return;
    didMountListingRef.current = selectedListingId;
    setCart([]);
    setSelectedCategory('all');
    setSearchQuery('');
    const nextListing = listings.find((l) => l.id === selectedListingId);
    if (nextListing) {
      setVerticalMode(inferDefaultPosVertical(nextListing.listing_vertical));
    }
    void loadListingPosData(selectedListingId);
  }, [selectedListingId, listings, loadListingPosData]);

  // Reset category filter when switching vertical modes
  const handleSelectVerticalMode = useCallback((nextMode: PosVerticalMode) => {
    setVerticalMode(nextMode);
    setSelectedCategory('all');
    setSearchQuery('');
  }, []);

  // Listing dropdown options
  const listingOptions: CustomSelectOption[] = useMemo(
    () =>
      listings.map((l) => {
        const roleLabel =
          l.access_role === 'staff'
            ? 'Staff'
            : l.access_role === 'admin'
              ? 'Admin'
              : 'Owner';
        return {
          value: l.id,
          label: l.title,
          triggerLabel: l.title,
          description: `${l.locality} · ${formatDbEnumLabel(l.listing_vertical, 'General')} · ${roleLabel}`,
        };
      }),
    [listings]
  );

  // Category filter items per mode
  const categoryTabs: ScrollableTabItem<string>[] = useMemo(() => {
    const counts = new Map<string, number>();
    if (verticalMode === 'shop') {
      for (const p of products) {
        if (!includeVaultDrafts && !p.is_published) continue;
        const cat = p.category.trim() || 'General';
        counts.set(cat, (counts.get(cat) || 0) + 1);
      }
    } else if (verticalMode === 'restaurant') {
      for (const m of menuItems) {
        const cat = m.category_name.trim() || 'Mains';
        counts.set(cat, (counts.get(cat) || 0) + 1);
      }
    }
    const items: ScrollableTabItem<string>[] = [
      {
        id: 'all',
        label: 'All',
        badge: Array.from(counts.values()).reduce((sum, n) => sum + n, 0),
      },
    ];
    for (const [cat, count] of Array.from(counts.entries()).sort((a, b) =>
      a[0].localeCompare(b[0])
    )) {
      items.push({ id: cat, label: cat, badge: count });
    }
    return items;
  }, [verticalMode, products, menuItems, includeVaultDrafts]);

  // Filtered Shop Products
  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (!includeVaultDrafts && !p.is_published) return false;
      if (selectedCategory !== 'all' && (p.category.trim() || 'General') !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        (p.sku && p.sku.toLowerCase().includes(q)) ||
        p.category.toLowerCase().includes(q)
      );
    });
  }, [products, includeVaultDrafts, selectedCategory, searchQuery]);

  // Filtered Restaurant Menu Items
  const filteredMenuItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return menuItems.filter((m) => {
      if (
        selectedCategory !== 'all' &&
        (m.category_name.trim() || 'Mains') !== selectedCategory
      ) {
        return false;
      }
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.category_name.toLowerCase().includes(q) ||
        (m.description && m.description.toLowerCase().includes(q))
      );
    });
  }, [menuItems, selectedCategory, searchQuery]);

  // Live Print Rate Card & Quote
  const activePrintRateCard = useMemo(
    () =>
      selectedListing?.print_rate_card
        ? normalizePrintRateCard(
            selectedListing.print_rate_card as unknown as Record<string, unknown>
          )
        : DEFAULT_POS_PRINT_RATE_CARD,
    [selectedListing]
  );

  const livePrintQuote = useMemo(
    () => calculatePosPrintJobTotal(printSpec, activePrintRateCard),
    [printSpec, activePrintRateCard]
  );

  // Cart quantities lookup by product/menu id
  const cartQtyByLineKey = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of cart) {
      map.set(line.lineKey, line.qty);
    }
    return map;
  }, [cart]);

  // Cart manipulation handlers
  const handleAddProductToCart = useCallback((product: PosProductItem) => {
    const outOfStock =
      (product.track_inventory && product.stock_quantity <= 0) ||
      (!product.track_inventory && !product.in_stock);
    if (outOfStock) {
      toast.warning(`"${product.title}" is currently out of stock.`);
      return;
    }

    const lineKey = `prod:${product.id}`;
    setCart((prev) => {
      const existing = prev.find((l) => l.lineKey === lineKey);
      const maxStock = product.track_inventory ? product.stock_quantity : null;
      if (existing) {
        if (maxStock !== null && existing.qty >= maxStock) {
          toast.warning(`Only ${maxStock} in stock for "${product.title}".`);
          return prev;
        }
        return prev.map((l) =>
          l.lineKey === lineKey ? { ...l, qty: l.qty + 1 } : l
        );
      }
      return [
        ...prev,
        {
          lineKey,
          product_id: product.id,
          title: product.title,
          subtitle: product.sku ? `SKU: ${product.sku}` : product.unit,
          sku: product.sku,
          qty: 1,
          unit_price_inr: product.price,
          maxStock,
          is_custom: false,
        },
      ];
    });
  }, []);

  const handleBarcodeProductScanned = useCallback(
    (product: PosProductItem) => {
      handleAddProductToCart(product);
      toast.success(
        `Added ${product.title} · SKU: ${product.sku || product.id}`
      );
    },
    [handleAddProductToCart]
  );

  const handleBarcodeOutOfStock = useCallback((product: PosProductItem) => {
    toast.warning(`Out of stock: "${product.title}"`);
  }, []);

  const [isCameraScannerOpen, setIsCameraScannerOpen] = useState(false);

  const handleBarcodeUnknown = useCallback((code: string) => {
    setCustomTitle(`Item ${code}`);
    setCustomPrice('');
    setCustomQty('1');
    setCustomItemTouched(false);
    setIsCustomItemOpen(true);
    toast.info(`Unknown barcode: ${code}. Add as custom item?`);
  }, []);

  // v40-S1b: camera + HID barcode billing is a plan feature (`pos_barcode_billing`).
  const scannerEnt = useScannerEntitlements(
    selectedListing?.owner_id ?? null,
    selectedListing?.id ?? null,
    isSuperAdmin
  );
  const canBarcodeBill = !scannerEnt.isLoading && scannerEnt.posBarcodeBilling;

  const {
    isReady: isScannerReady,
    resolveProduct: resolvePosProduct,
    isMuted: isSoundMuted,
    toggleMute: toggleSoundMute,
  } = usePosBarcodeScanner({
    enabled: Boolean(selectedListing) && canUsePos && canBarcodeBill && !isCameraScannerOpen,
    products,
    includeVaultDrafts,
    onProductScanned: handleBarcodeProductScanned,
    onOutOfStock: handleBarcodeOutOfStock,
    onUnknownBarcode: handleBarcodeUnknown,
    searchInputRef,
  });

  // v40-S1: camera / gallery / manual SKU scanning (continuous mode).
  const handleCameraScan = useCallback(
    (scan: ParsedScan): ScanFeedback => {
      const code = scan.intent.kind === 'product_barcode' ? scan.intent.value : scan.raw.trim();
      const product = resolvePosProduct(code);
      if (!product) {
        return { tone: 'error', title: 'Unknown barcode', detail: `${code} is not in this catalogue.` };
      }
      const hasStock = !product.track_inventory || (product.in_stock && (product.stock_quantity ?? 0) > 0);
      if (!hasStock) {
        return { tone: 'warning', title: `Out of stock: ${product.title}`, detail: product.sku || undefined };
      }
      handleAddProductToCart(product);
      return { tone: 'success', title: `Added ${product.title}`, detail: product.sku ? `SKU ${product.sku}` : undefined };
    },
    [resolvePosProduct, handleAddProductToCart]
  );

  const handleAddMenuItemToCart = useCallback((item: PosMenuItem) => {
    if (!item.in_stock) {
      toast.warning(`"${item.name}" is marked out of stock.`);
      return;
    }
    const lineKey = `menu:${item.id}`;
    setCart((prev) => {
      const existing = prev.find((l) => l.lineKey === lineKey);
      if (existing) {
        return prev.map((l) =>
          l.lineKey === lineKey ? { ...l, qty: l.qty + 1 } : l
        );
      }
      return [
        ...prev,
        {
          lineKey,
          menu_item_id: item.id,
          title: item.name,
          subtitle: item.category_name,
          qty: 1,
          unit_price_inr: item.base_price_inr,
          maxStock: null,
          is_custom: false,
        },
      ];
    });
  }, []);

  const handleAddPrintJobToCart = useCallback(
    (overrideSpec?: PosPrintJobMeta) => {
      const spec = overrideSpec || printSpec;
      const quote = calculatePosPrintJobTotal(spec, activePrintRateCard);
      const labelPrefix = spec.document_label?.trim()
        ? `${spec.document_label.trim()} — `
        : '';
      const lineKey = `print:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`;
      setCart((prev) => [
        ...prev,
        {
          lineKey,
          title: `${labelPrefix}Print Job (${spec.paper_size} ${spec.color_mode === 'color' ? 'Color' : 'B&W'})`,
          subtitle: quote.summaryLabel,
          qty: 1,
          unit_price_inr: quote.totalInr,
          maxStock: null,
          is_custom: true,
          meta: { ...spec },
        },
      ]);
      toast.success(`Added print job (${formatPosInr(quote.totalInr)}) to bill.`);
      if (!overrideSpec) {
        setPrintSpec((prev) => ({ ...prev, document_label: '' }));
      }
    },
    [printSpec, activePrintRateCard]
  );

  const handleStepCartLine = useCallback((lineKey: string, delta: number) => {
    setCart((prev) => {
      const next: PosCartLine[] = [];
      for (const line of prev) {
        if (line.lineKey !== lineKey) {
          next.push(line);
          continue;
        }
        const updatedQty = line.qty + delta;
        if (updatedQty <= 0) continue;
        if (line.maxStock !== null && line.maxStock !== undefined && updatedQty > line.maxStock) {
          toast.warning(`Only ${line.maxStock} in stock for "${line.title}".`);
          next.push(line);
          continue;
        }
        next.push({ ...line, qty: updatedQty });
      }
      return next;
    });
  }, []);

  const handleRemoveCartLine = useCallback((lineKey: string) => {
    setCart((prev) => prev.filter((l) => l.lineKey !== lineKey));
  }, []);

  const handleAddCustomItem = useCallback(() => {
    const cleanTitle = customTitle.trim();
    const parsedPrice = Number(customPrice);
    const parsedQty = Math.max(1, Math.floor(Number(customQty) || 1));
    if (cleanTitle.length < 2 || !Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setCustomItemTouched(true);
      return;
    }
    setCart((prev) => [
      ...prev,
      {
        lineKey: `custom:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
        title: cleanTitle,
        subtitle: 'Custom Counter Item',
        qty: parsedQty,
        unit_price_inr: Math.round(parsedPrice * 100) / 100,
        maxStock: null,
        is_custom: true,
      },
    ]);
    setCustomTitle('');
    setCustomPrice('');
    setCustomQty('1');
    setCustomItemTouched(false);
    setIsCustomItemOpen(false);
    toast.success(`Added "${cleanTitle}" to bill.`);
  }, [customTitle, customPrice, customQty]);

  // Authoritative bill totals
  const billTotals = useMemo(() => {
    const itemCount = cart.reduce((sum, l) => sum + l.qty, 0);
    const subtotalInr =
      Math.round(
        cart.reduce((sum, l) => sum + l.qty * l.unit_price_inr, 0) * 100
      ) / 100;
    const rawDiscount = Math.max(0, Number(discountValue) || 0);
    const computedDiscount =
      discountType === 'percent'
        ? (subtotalInr * Math.min(100, rawDiscount)) / 100
        : rawDiscount;
    const discountInr =
      Math.round(Math.min(subtotalInr, Math.max(0, computedDiscount)) * 100) / 100;
    const taxableBase = Math.max(0, subtotalInr - discountInr);
    const taxInr =
      taxRatePct > 0
        ? Math.round(((taxableBase * taxRatePct) / 100) * 100) / 100
        : 0;
    const totalInr = Math.round((taxableBase + taxInr) * 100) / 100;
    return { itemCount, subtotalInr, discountInr, taxInr, totalInr };
  }, [cart, discountType, discountValue, taxRatePct]);

  // Open Tender Modal with smart pre-fills
  const handleOpenTenderModal = useCallback(() => {
    if (cart.length === 0) {
      toast.warning('Add at least one item before charging.');
      return;
    }
    setPaymentMethod('cash');
    setCashTenderedStr(String(billTotals.totalInr));
    setSplitDigitalStr('0');
    setIsMobileCartOpen(false);
    setIsTenderModalOpen(true);
  }, [cart.length, billTotals.totalInr]);

  // Live tender calculations inside Tender Modal
  const tenderMath = useMemo(() => {
    const total = billTotals.totalInr;
    const cashVal = Math.max(0, Number(cashTenderedStr) || 0);
    const digitalVal = Math.max(0, Number(splitDigitalStr) || 0);

    if (paymentMethod === 'cash') {
      const diff = Math.round((cashVal - total) * 100) / 100;
      return {
        canSubmit: cashVal >= total,
        changeDue: Math.max(0, diff),
        shortfall: Math.max(0, -diff),
        upiAmountForQr: 0,
      };
    }
    if (paymentMethod === 'upi') {
      return {
        canSubmit: true,
        changeDue: 0,
        shortfall: 0,
        upiAmountForQr: total,
      };
    }
    if (paymentMethod === 'card') {
      return {
        canSubmit: true,
        changeDue: 0,
        shortfall: 0,
        upiAmountForQr: 0,
      };
    }
    // split
    const combined = Math.round((cashVal + digitalVal) * 100) / 100;
    const diff = Math.round((combined - total) * 100) / 100;
    return {
      canSubmit: combined >= total,
      changeDue: Math.max(0, diff),
      shortfall: Math.max(0, -diff),
      upiAmountForQr: Math.min(total, digitalVal),
    };
  }, [billTotals.totalInr, cashTenderedStr, splitDigitalStr, paymentMethod]);

  const upiDeepLink = useMemo(() => {
    if (!selectedListing?.upi_id || tenderMath.upiAmountForQr <= 0) return null;
    return buildPosUpiDeepLink({
      upiId: selectedListing.upi_id,
      payeeName: selectedListing.upi_name || selectedListing.title,
      amountInr: tenderMath.upiAmountForQr,
      note: `${selectedListing.title} POS Bill`,
    });
  }, [selectedListing, tenderMath.upiAmountForQr]);

  const handleCopyUpi = useCallback(async () => {
    if (!selectedListing?.upi_id) return;
    try {
      await navigator.clipboard.writeText(selectedListing.upi_id);
      setCopiedUpi(true);
      toast.success('UPI ID copied.');
      window.setTimeout(() => setCopiedUpi(false), 1800);
    } catch {
      toast.info(`UPI ID: ${selectedListing.upi_id}`);
    }
  }, [selectedListing]);

  const customerScreenUpiLink = useMemo(() => {
    if (!selectedListing?.upi_id || billTotals.totalInr <= 0) return null;
    return buildPosUpiDeepLink({
      upiId: selectedListing.upi_id,
      payeeName: selectedListing.upi_name || selectedListing.title,
      amountInr: billTotals.totalInr,
      note: `${selectedListing.title} Counter Bill`,
    });
  }, [selectedListing, billTotals.totalInr]);

  // Synchronize cart state with customer-facing second screen in real time
  useEffect(() => {
    if (!selectedListing) return;
    if (cart.length > 0) {
      justCompletedSaleRef.current = false;
      broadcastPosDisplay({
        type: 'cart_update',
        listingId: selectedListing.id,
        listingTitle: selectedListing.title,
        locality: selectedListing.locality,
        items: cart,
        billTotals: {
          itemCount: billTotals.itemCount,
          subtotalInr: billTotals.subtotalInr,
          discountInr: billTotals.discountInr,
          taxInr: billTotals.taxInr,
          totalInr: billTotals.totalInr,
        },
        diningMode: verticalMode === 'restaurant' ? diningMode : null,
        tableOrTokenLabel:
          verticalMode === 'restaurant' && tableOrTokenLabel.trim()
            ? tableOrTokenLabel.trim()
            : null,
        upiQrText: customerScreenUpiLink,
        upiId: selectedListing.upi_id || null,
        timestamp: Date.now(),
      });
    } else if (!justCompletedSaleRef.current) {
      broadcastPosDisplay({
        type: 'idle',
        listingId: selectedListing.id,
        listingTitle: selectedListing.title,
        locality: selectedListing.locality,
        upiId: selectedListing.upi_id || null,
        upiName: selectedListing.upi_name || null,
        timestamp: Date.now(),
      });
    }
  }, [
    selectedListing,
    cart,
    billTotals,
    verticalMode,
    diningMode,
    tableOrTokenLabel,
    customerScreenUpiLink,
  ]);

  // Execute atomic POS checkout RPC
  const handleCompleteSale = useCallback(async () => {
    if (!selectedListing || cart.length === 0 || isCharging) return;
    if (!tenderMath.canSubmit) {
      toast.error(
        `Short by ${formatPosInr(tenderMath.shortfall)}. Collect full amount before confirming.`
      );
      return;
    }

    setIsCharging(true);
    try {
      const cashTendered =
        paymentMethod === 'cash' || paymentMethod === 'split'
          ? Math.max(0, Number(cashTenderedStr) || 0)
          : 0;
      const digitalPaid =
        paymentMethod === 'upi' || paymentMethod === 'card'
          ? billTotals.totalInr
          : paymentMethod === 'split'
            ? Math.max(0, Number(splitDigitalStr) || 0)
            : 0;

      const rpcItems = cart.map((line) => ({
        product_id: line.product_id || null,
        menu_item_id: line.menu_item_id || null,
        title: line.title,
        sku: line.sku || null,
        qty: line.qty,
        unit_price_inr: line.unit_price_inr,
        is_custom: Boolean(line.is_custom),
        meta: line.meta || null,
      }));

      const { data, error } = await supabase.rpc('create_pos_counter_sale', {
        p_listing_id: selectedListing.id,
        p_vertical_mode: verticalMode,
        p_items: rpcItems,
        p_payment_method: paymentMethod,
        p_cash_tendered_inr: cashTendered,
        p_digital_paid_inr: digitalPaid,
        p_discount_inr: billTotals.discountInr,
        p_tax_inr: billTotals.taxInr,
        p_customer_name: customerName.trim() || null,
        p_customer_phone: customerPhone.trim() || null,
        p_table_or_token_label:
          verticalMode === 'restaurant'
            ? tableOrTokenLabel.trim() || null
            : null,
        p_dining_mode: verticalMode === 'restaurant' ? diningMode : 'takeaway',
        p_notes: orderNotes.trim() || null,
      });

      if (error) {
        throw new Error(error.message || 'POS checkout failed.');
      }

      const raw = (data || {}) as Record<string, unknown>;
      const returnedShift =
        raw.shift && typeof raw.shift === 'object'
          ? (raw.shift as PosRegisterShift)
          : null;

      if (returnedShift) {
        setActiveShift(returnedShift);
      }

      // Immediately reflect decremented shop stock locally
      if (verticalMode === 'shop') {
        const deductedById = new Map<string, number>();
        for (const line of cart) {
          if (line.product_id) {
            deductedById.set(
              line.product_id,
              (deductedById.get(line.product_id) || 0) + line.qty
            );
          }
        }
        if (deductedById.size > 0) {
          setProducts((prev) =>
            prev.map((p) => {
              const dec = deductedById.get(p.id);
              if (!dec || !p.track_inventory) return p;
              const nextStock = Math.max(0, p.stock_quantity - dec);
              return {
                ...p,
                stock_quantity: nextStock,
                in_stock: nextStock > 0,
              };
            })
          );
        }
      }

      const salePayload: PosCompletedSalePayload = {
        ok: true,
        receipt_code: String(raw.receipt_code || 'DD-POS-NEW'),
        order_id: String(raw.order_id || ''),
        vertical_mode: verticalMode,
        listing_id: selectedListing.id,
        listing_title: selectedListing.title,
        listing_locality: selectedListing.locality,
        listing_phone: selectedListing.phone,
        subtotal_inr: Number(raw.subtotal_inr ?? billTotals.subtotalInr),
        discount_inr: Number(raw.discount_inr ?? billTotals.discountInr),
        tax_inr: Number(raw.tax_inr ?? billTotals.taxInr),
        total_inr: Number(raw.total_inr ?? billTotals.totalInr),
        cash_tendered_inr: Number(raw.cash_tendered_inr ?? cashTendered),
        digital_paid_inr: Number(raw.digital_paid_inr ?? digitalPaid),
        cash_net_inr: Number(raw.cash_net_inr ?? 0),
        digital_net_inr: Number(raw.digital_net_inr ?? 0),
        change_due_inr: Number(raw.change_due_inr ?? tenderMath.changeDue),
        payment_method: paymentMethod,
        customer_name: customerName.trim() || null,
        customer_phone: customerPhone.trim() || null,
        table_or_token_label:
          verticalMode === 'restaurant'
            ? tableOrTokenLabel.trim() || null
            : null,
        dining_mode: verticalMode === 'restaurant' ? diningMode : null,
        items: Array.isArray(raw.items)
          ? (raw.items as PosCompletedSalePayload['items'])
          : cart.map((l) => ({
              product_id: l.product_id || undefined,
              menu_item_id: l.menu_item_id || undefined,
              title: l.title,
              sku: l.sku || undefined,
              qty: l.qty,
              unit_price_inr: l.unit_price_inr,
              line_total_inr: Math.round(l.qty * l.unit_price_inr * 100) / 100,
              is_custom: l.is_custom,
            })),
        shift: returnedShift,
        cashier_name: operatorName,
        notes: orderNotes.trim() || null,
        created_at: new Date().toISOString(),
      };

      justCompletedSaleRef.current = true;
      setLastCompletedSale(salePayload);
      setReceiptModalMode('fresh');
      setActiveReceiptSale(salePayload);
      setIsTenderModalOpen(false);
      setCart([]);
      setCustomerName('');
      setCustomerPhone('');
      setDiscountValue('');
      setTableOrTokenLabel('');
      setOrderNotes('');

      const changeSuffix =
        salePayload.change_due_inr > 0
          ? ` · Change Due ${formatPosInr(salePayload.change_due_inr)}`
          : '';
      toast.success(
        `Sale ${salePayload.receipt_code} completed (${formatPosInr(salePayload.total_inr)})${changeSuffix}`
      );

      onSaleCompleted?.(salePayload);

      // Broadcast completed sale to Customer Display
      if (selectedListing) {
        broadcastPosDisplay({
          type: 'sale_completed',
          listingId: selectedListing.id,
          listingTitle: selectedListing.title,
          locality: selectedListing.locality,
          sale: salePayload,
          timestamp: Date.now(),
        });
      }

      // POS Hardware automations: Auto-print thermal slip & auto-kick cash drawer
      const hwConfig = getPosHardwareConfig();
      if (hwConfig.autoPrintReceipt) {
        void printEscposReceipt(salePayload).catch(() => {});
      }
      if (
        hwConfig.autoOpenDrawerOnCash &&
        (salePayload.payment_method === 'cash' ||
          (salePayload.payment_method === 'split' && salePayload.cash_net_inr > 0))
      ) {
        void kickCashDrawer().catch(() => {});
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Unable to complete POS sale.'
      );
    } finally {
      setIsCharging(false);
    }
  }, [
    selectedListing,
    cart,
    isCharging,
    tenderMath,
    paymentMethod,
    cashTenderedStr,
    splitDigitalStr,
    billTotals,
    verticalMode,
    customerName,
    customerPhone,
    tableOrTokenLabel,
    diningMode,
    orderNotes,
    operatorName,
    onSaleCompleted,
  ]);

  const handleReceiptNewSale = useCallback(() => {
    setActiveReceiptSale(null);
    window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
  }, []);

  const shiftTotalExpectedInr = useMemo(() => {
    if (!activeShift) return 0;
    return (
      Number(activeShift.expected_cash_inr || 0) +
      Number(activeShift.expected_upi_inr || 0) +
      Number(activeShift.expected_card_inr || 0)
    );
  }, [activeShift]);

  const backWorkspaceHref = authorizedHats.includes('owner')
    ? '/workspace/owner'
    : '/workspace/staff';
  const backWorkspaceLabel = authorizedHats.includes('owner')
    ? 'Owner Desk'
    : 'Staff Desk';

  const modeTabs: ReadonlyArray<{
    id: PosVerticalMode;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'shop', label: 'Retail Shop', icon: Store },
    { id: 'restaurant', label: 'Café / Menu', icon: UtensilsCrossed },
    { id: 'print', label: 'Print Desk', icon: Printer },
  ];

  // Shared Cart Body JSX used in both Desktop Sticky Sidebar and Mobile Cart Sheet
  const renderCartContents = () => (
    <div className="flex flex-col h-full min-h-0">
      {/* Cart Header */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] px-4 py-3">
        <div className="flex items-center gap-2 min-w-0">
          <ShoppingCart className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
          <h2 className="text-sm font-extrabold text-[var(--ps-text)] truncate">
            Current Bill
          </h2>
          <span className="rounded-full bg-[var(--ps-surface-alt)] border border-[var(--ps-border)] px-2 py-0.5 text-[11px] font-bold text-[var(--ps-text-muted)] tabular-nums">
            {billTotals.itemCount}
          </span>
        </div>
        {cart.length > 0 && (
          <button
            type="button"
            onClick={() => setIsClearCartConfirmOpen(true)}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Clear</span>
          </button>
        )}
      </div>

      {/* Line Items */}
      <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-3 space-y-2.5">
        {cart.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-10 text-center space-y-2">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]">
              <Receipt className="h-5 w-5" />
            </div>
            <p className="text-sm font-bold text-[var(--ps-text)]">
              Cart is empty
            </p>
            <p className="text-xs text-[var(--ps-text-muted)] max-w-[230px]">
              {verticalMode === 'print'
                ? 'Configure a print job on the left or tap a quick preset to start billing.'
                : 'Tap items on the left or add a Custom Item to start a counter bill.'}
            </p>
          </div>
        ) : (
          cart.map((line) => (
            <div
              key={line.lineKey}
              className="flex items-start justify-between gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5"
            >
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-[var(--ps-text)] leading-snug line-clamp-2">
                  {line.title}
                </p>
                {line.subtitle && (
                  <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)] truncate">
                    {line.subtitle}
                  </p>
                )}
                <p className="mt-1 font-mono text-xs font-extrabold text-[var(--ps-text)] tabular-nums">
                  {formatPosInr(line.unit_price_inr)} × {line.qty} ={' '}
                  <span className="text-[var(--ps-accent)]">
                    {formatPosInr(line.unit_price_inr * line.qty)}
                  </span>
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => handleStepCartLine(line.lineKey, -1)}
                  aria-label={`Decrease quantity for ${line.title}`}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="w-7 text-center font-mono text-xs font-extrabold tabular-nums">
                  {line.qty}
                </span>
                <button
                  type="button"
                  onClick={() => handleStepCartLine(line.lineKey, 1)}
                  aria-label={`Increase quantity for ${line.title}`}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleRemoveCartLine(line.lineKey)}
                  aria-label={`Remove ${line.title}`}
                  className="inline-flex h-9 w-8 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-rose-500/10 hover:text-rose-600 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))
        )}

        {/* Customer Info + Discount + GST Controls */}
        {cart.length > 0 && (
          <div className="pt-2 border-t border-[var(--ps-border)] space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2">
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Walk-in customer name (optional)"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
              />
              <PhoneInput
                value={customerPhone}
                onChange={setCustomerPhone}
                placeholder="Customer phone (optional)"
              />
            </div>

            {/* Discount Row */}
            <div className="flex items-center gap-1.5">
              <div className="inline-flex rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setDiscountType('flat')}
                  className={`min-h-[38px] rounded-lg px-2.5 text-xs font-bold transition-colors cursor-pointer ${
                    discountType === 'flat'
                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                      : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  ₹ Flat
                </button>
                <button
                  type="button"
                  onClick={() => setDiscountType('percent')}
                  className={`min-h-[38px] rounded-lg px-2.5 text-xs font-bold transition-colors cursor-pointer ${
                    discountType === 'percent'
                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                      : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  <Percent className="h-3.5 w-3.5 inline mr-0.5" />%
                </button>
              </div>
              <input
                type="number"
                min={0}
                max={discountType === 'percent' ? 100 : undefined}
                step="any"
                value={discountValue}
                onChange={(e) => setDiscountValue(e.target.value)}
                placeholder={
                  discountType === 'percent' ? 'Discount %' : 'Discount ₹'
                }
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
              />
            </div>

            {/* GST / Tax Quick Pills */}
            <div className="flex flex-wrap items-center gap-1.5">
              {TAX_PRESETS.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => setTaxRatePct(preset.value)}
                  className={`min-h-[36px] rounded-lg border px-2.5 text-[11px] font-bold transition-colors cursor-pointer ${
                    taxRatePct === preset.value
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-text)]'
                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <input
              type="text"
              value={orderNotes}
              onChange={(e) => setOrderNotes(e.target.value)}
              placeholder="Counter note (optional)"
              className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
            />
          </div>
        )}
      </div>

      {/* Bill Totals + Charge CTA */}
      <div className="border-t border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3 space-y-2.5">
        <div className="space-y-1 text-xs">
          <div className="flex items-center justify-between text-[var(--ps-text-muted)]">
            <span>Subtotal</span>
            <span className="font-mono font-semibold tabular-nums">
              {formatPosInr(billTotals.subtotalInr)}
            </span>
          </div>
          {billTotals.discountInr > 0 && (
            <div className="flex items-center justify-between text-emerald-600 dark:text-emerald-400">
              <span>Discount</span>
              <span className="font-mono font-semibold tabular-nums">
                -{formatPosInr(billTotals.discountInr)}
              </span>
            </div>
          )}
          {billTotals.taxInr > 0 && (
            <div className="flex items-center justify-between text-[var(--ps-text-muted)]">
              <span>GST ({taxRatePct}%)</span>
              <span className="font-mono font-semibold tabular-nums">
                +{formatPosInr(billTotals.taxInr)}
              </span>
            </div>
          )}
          <div className="flex items-center justify-between pt-1.5 border-t border-[var(--ps-border)] text-sm font-black text-[var(--ps-text)]">
            <span>Total Due</span>
            <span className="font-mono text-base tabular-nums">
              {formatPosInr(billTotals.totalInr)}
            </span>
          </div>
        </div>

        <button
          type="button"
          disabled={cart.length === 0 || !selectedListing}
          onClick={handleOpenTenderModal}
          data-testid="pos-charge-btn"
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] px-4 text-sm font-extrabold shadow-sm hover:opacity-95 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-opacity"
        >
          <Wallet className="h-4 w-4" />
          <span>
            {cart.length === 0
              ? 'Add Items to Bill'
              : `Charge ${formatPosInr(billTotals.totalInr)}`}
          </span>
        </button>
      </div>
    </div>
  );

  // Subscription entitlement gate (`can_use_pos`)
  if (!canUsePos) {
    const isStaffViewer =
      selectedListing?.access_role === 'staff' ||
      (!authorizedHats.includes('owner') && authorizedHats.includes('staff'));
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 space-y-4">
        {listings.length > 1 && (
          <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-[var(--ps-text-muted)]">
              Switch Business
            </span>
            <div className="w-full sm:w-72">
              <CustomSelectModal
                options={listingOptions}
                value={selectedListingId}
                onChange={setSelectedListingId}
                label="Select business for POS"
                hideLabel
                placeholder="Select Business…"
              />
            </div>
          </div>
        )}

        <div
          data-testid="pos-upgrade-gate-card"
          className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-6 sm:p-8 text-center space-y-4 shadow-xs"
        >
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-500/35 bg-amber-500/12 text-amber-600 dark:text-amber-400">
            <Lock className="h-6 w-6" />
          </div>
          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
              Active Plan: {activePosPlanName}
            </span>
            <h1 className="text-lg sm:text-xl font-extrabold text-[var(--ps-text)]">
              Point of Sale (POS) Counter Locked
            </h1>
            <p className="text-sm text-[var(--ps-text-muted)] max-w-md mx-auto">
              {isStaffViewer
                ? 'Managed by Business Owner — Contact owner to enable Counter POS on their plan or add the Counter POS Desk Add-On.'
                : 'Counter POS billing, barcode scanner, cash register shifts, and 80mm thermal receipts are available on Business Starter / Pro plans or by stacking the Counter POS Desk Add-On onto any plan (even Default Free Tier).'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
            {!isStaffViewer && (
              <>
                <Link
                  href="/pricing?focus=addons#addons"
                  data-testid="pos-upgrade-gate-addon-link"
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] px-4 text-sm font-extrabold shadow-xs hover:opacity-95"
                >
                  <Sparkles className="h-4 w-4" />
                  <span>Get Counter POS Desk Add-On</span>
                </Link>
                <Link
                  href="/workspace/owner?tab=listings"
                  data-testid="pos-upgrade-gate-features-link"
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-sm font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                >
                  <Sliders className="h-4 w-4 text-[var(--ps-accent)]" />
                  <span>Manage Listing Features</span>
                </Link>
              </>
            )}
            <Link
              href={backWorkspaceHref}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-sm font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Back to {backWorkspaceLabel}</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // Empty state if operator has zero POS-enabled permanent business listings
  if (listings.length === 0) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <div
          data-testid="pos-no-enabled-business-card"
          className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-4"
        >
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]">
            <Store className="h-6 w-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-extrabold text-[var(--ps-text)]">
              No POS-Enabled Permanent Business Active
            </h1>
            <p className="text-sm text-[var(--ps-text-muted)] max-w-md mx-auto">
              Counter POS is available exclusively for active permanent businesses
              (Shops, Restaurants, Print &amp; Services — never Real Estate) with{' '}
              <strong className="text-[var(--ps-text)]">Counter POS</strong> toggled ON
              in your business card&apos;s <strong className="text-[var(--ps-text)]">Features</strong> switchboard.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
            <Link
              href="/workspace/owner?tab=listings"
              data-testid="pos-empty-manage-features-link"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] px-4 text-sm font-extrabold"
            >
              <Sliders className="h-4 w-4" />
              <span>Open My Businesses &amp; Features</span>
            </Link>
            <Link
              href="/pricing?focus=addons#addons"
              data-testid="pos-empty-addons-link"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-sm font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
            >
              <Sparkles className="h-4 w-4 text-[var(--ps-accent)]" />
              <span>Counter POS Desk Add-On</span>
            </Link>
            <Link
              href={backWorkspaceHref}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-sm font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Go to {backWorkspaceLabel}</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1440px] px-3 sm:px-5 py-3 pb-36 lg:pb-6 space-y-3">
      {/* ================================================================= */}
      {/* COMPACT DIRECT-TO-CONTROLS TOP BAR (NO HERO BANNER)               */}
      {/* ================================================================= */}
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 space-y-2.5">
        {/* Row 1: Full-width Active Business / Counter Selector Bar */}
        <div className="flex items-center gap-2 min-w-0">
          <Link
            href={backWorkspaceHref}
            aria-label={`Back to ${backWorkspaceLabel}`}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center sm:justify-start gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 sm:px-3 text-xs font-bold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]"
          >
            <ArrowLeft className="h-4 w-4 shrink-0" />
            <span className="hidden sm:inline">{backWorkspaceLabel}</span>
          </Link>

          {listings.length > 1 ? (
            <div className="flex-1 min-w-0">
              <CustomSelectModal
                options={listingOptions}
                value={selectedListingId}
                onChange={setSelectedListingId}
                label="Active Business / POS Counter"
                hideLabel
                placeholder="Select Business…"
                testId="pos-business-switcher"
                triggerClassName="min-h-[44px] w-full rounded-xl font-extrabold"
              />
            </div>
          ) : (
            selectedListing && (
              <div className="flex-1 flex items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 min-h-[44px] min-w-0">
                <Store className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
                <span className="text-xs sm:text-sm font-extrabold text-[var(--ps-text)] truncate">
                  {selectedListing.title}
                </span>
                <span className="hidden sm:inline text-[11px] text-[var(--ps-text-muted)] truncate">
                  · {selectedListing.locality}
                </span>
              </div>
            )
          )}
          {selectedListing?.is_booking_counter && (
            <Link
              href={
                selectedListing.access_role === 'staff'
                  ? '/workspace/staff'
                  : '/workspace/owner?tab=fleet'
              }
              data-testid="pos-ticket-counter-jump-link"
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/10 px-3 text-xs font-extrabold text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/18 whitespace-nowrap"
            >
              <span className="hidden sm:inline">Ticket Counter Departures →</span>
              <span className="sm:hidden">Departures →</span>
            </Link>
          )}
        </div>

        {/* Row 2: Responsive Non-Overlapping Row for Shift Status + Toolbar Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setIsShiftModalOpen(true)}
            data-testid="pos-shift-pill"
            className={`inline-flex min-h-[44px] min-w-0 items-center gap-2 rounded-xl border px-3 text-xs font-bold transition-colors cursor-pointer shrink-0 max-w-full sm:max-w-none ${
              activeShift
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/18'
                : 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/18'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full shrink-0 ${
                activeShift ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
            {activeShift ? (
              <span className="truncate tabular-nums">
                Shift Open · {formatPosInr(shiftTotalExpectedInr)} (
                {activeShift.sales_count})
              </span>
            ) : (
              <span className="whitespace-nowrap">Open Shift</span>
            )}
          </button>

          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => setIsReceiptsDrawerOpen(true)}
              aria-label="Recent Receipts"
              title="Recent Receipts"
              data-testid="pos-recent-receipts-btn"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 sm:px-3 text-xs font-bold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
            >
              <Receipt className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
              <span className="hidden md:inline">Receipts</span>
            </button>

            {lastCompletedSale && (
              <button
                type="button"
                onClick={() => {
                  setReceiptModalMode('reprint');
                  setActiveReceiptSale(lastCompletedSale);
                }}
                title="View or reprint last receipt"
                className="hidden lg:inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
              >
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>{lastCompletedSale.receipt_code}</span>
              </button>
            )}

            {/* Scanner Status & Mute Toggle (v36a) */}
            <div
              data-testid="pos-scanner-status-pill"
              className="hidden lg:inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs"
            >
              <Barcode className="h-4 w-4 text-[var(--ps-accent)]" />
              <span className="hidden xl:inline text-[11px] font-semibold text-[var(--ps-text-muted)]">
                {isScannerReady && canBarcodeBill ? 'Scanner' : 'Scanner Off'}
              </span>
              <button
                type="button"
                onClick={toggleSoundMute}
                title={isSoundMuted ? 'Unmute scanner beep' : 'Mute scanner beep'}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface)] cursor-pointer"
              >
                {isSoundMuted ? (
                  <VolumeX className="h-3.5 w-3.5 text-amber-500" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5 text-emerald-500" />
                )}
              </button>
            </div>

            {canBarcodeBill ? (
              <button
                type="button"
                onClick={() => setIsCameraScannerOpen(true)}
                data-testid="pos-camera-scan-btn"
                title="Scan SKU barcodes with the camera"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                <ScanLine className="h-4 w-4 text-[var(--ps-accent)]" />
                <span className="hidden sm:inline">Scan</span>
              </button>
            ) : !scannerEnt.isLoading ? (
              <Link
                href="/pricing"
                data-testid="pos-camera-scan-locked"
                title="Barcode billing is not on this plan. Upgrade or add Counter POS."
                aria-label="Barcode billing is locked. See plans"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                <Lock className="h-4 w-4" />
                <span className="hidden sm:inline">Scan · Upgrade</span>
              </Link>
            ) : null}

            {/* POS Hardware Settings (v36a) */}
            <button
              type="button"
              onClick={() => setIsHardwareModalOpen(true)}
              aria-label="Hardware settings"
              title="Configure thermal printer and cash drawer"
              data-testid="pos-hardware-btn"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 sm:px-3 text-xs font-bold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
            >
              <Sliders className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
              <span className="hidden xl:inline">Hardware</span>
            </button>

            {/* Customer Facing Second Display (v36a) */}
            {selectedListingId && (
              <a
                href={`/workspace/pos/display?listingId=${encodeURIComponent(selectedListingId)}`}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Customer facing display"
                title="Launch customer-facing second screen in a new window or tablet"
                data-testid="pos-customer-screen-btn"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 sm:px-3 text-xs font-bold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                <Tv className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
                <span className="hidden xl:inline">Customer Screen</span>
              </a>
            )}

            <button
              type="button"
              onClick={() =>
                selectedListingId && void loadListingPosData(selectedListingId)
              }
              disabled={isLoadingListing}
              aria-label="Refresh POS catalog"
              title="Refresh POS catalog"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`h-4 w-4 ${isLoadingListing ? 'animate-spin' : ''}`}
              />
            </button>
          </div>
        </div>

        {/* Row 3: Crisp High-Contrast Horizontally Scrollable Vertical Counter Strip */}
        <div
          role="tablist"
          aria-label="POS Vertical Mode"
          data-testid="pos-vertical-mode-tabs"
          className="flex flex-nowrap items-center gap-2 overflow-x-auto no-scrollbar pt-2 border-t border-[var(--ps-border)]/70"
        >
          {modeTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = verticalMode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => handleSelectVerticalMode(tab.id)}
                className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold whitespace-nowrap transition-colors cursor-pointer ${
                  isActive
                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                    : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}

          <Link
            href={
              selectedListing
                ? `/workspace/owner?listing=${encodeURIComponent(selectedListing.id)}`
                : '/workspace/owner'
            }
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-xs font-bold whitespace-nowrap text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]"
          >
            <Trophy className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
            <span>Turf Desk</span>
          </Link>
          <Link
            href={
              selectedListing
                ? `/workspace/owner?listing=${encodeURIComponent(selectedListing.id)}`
                : '/workspace/owner'
            }
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-xs font-bold whitespace-nowrap text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]"
          >
            <Bus className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
            <span>Bus Counter</span>
          </Link>
        </div>
      </div>

      {/* ================================================================= */}
      {/* MAIN SPLIT-PANE WORKSPACE                                         */}
      {/* ================================================================= */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT / PRIMARY CATALOG & PRINT BUILDER PANE */}
        <div className="lg:col-span-8 space-y-3 min-w-0">
          {/* Search + Custom Item + Mode-Specific Controls */}
          <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {verticalMode !== 'print' && (
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--ps-text-muted)]" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      verticalMode === 'shop'
                        ? 'Search product name, SKU, or category…'
                        : 'Search dishes, beverages, or category…'
                    }
                    className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-9 text-sm text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search"
                      className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
              )}

              {verticalMode === 'shop' && (
                <label className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={includeVaultDrafts}
                    onChange={(e) => setIncludeVaultDrafts(e.target.checked)}
                    className="h-4 w-4 rounded"
                  />
                  <span>Include Hidden Items</span>
                </label>
              )}

              {verticalMode === 'restaurant' && (
                <>
                  <div className="inline-flex rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-0.5">
                    <button
                      type="button"
                      onClick={() => setDiningMode('dine_in')}
                      className={`min-h-[40px] rounded-lg px-3 text-xs font-bold transition-colors cursor-pointer ${
                        diningMode === 'dine_in'
                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                          : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      Dine-In
                    </button>
                    <button
                      type="button"
                      onClick={() => setDiningMode('takeaway')}
                      className={`min-h-[40px] rounded-lg px-3 text-xs font-bold transition-colors cursor-pointer ${
                        diningMode === 'takeaway'
                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                          : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      Takeaway
                    </button>
                  </div>
                  <input
                    type="text"
                    value={tableOrTokenLabel}
                    onChange={(e) => setTableOrTokenLabel(e.target.value)}
                    placeholder={
                      diningMode === 'dine_in'
                        ? 'Table # (e.g. T4)'
                        : 'Token # (e.g. #12)'
                    }
                    className="min-h-[44px] w-36 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                  />
                </>
              )}

              <button
                type="button"
                onClick={() => {
                  setCustomItemTouched(false);
                  setIsCustomItemOpen(true);
                }}
                data-testid="pos-custom-item-btn"
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-extrabold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                <Plus className="h-4 w-4 text-[var(--ps-accent)]" />
                <span>Custom Item</span>
              </button>
            </div>

            {verticalMode !== 'print' && categoryTabs.length > 1 && (
              <ScrollableTabRail<string>
                ariaLabel="Filter items by category"
                variant="subtle"
                activeId={selectedCategory}
                onSelect={setSelectedCategory}
                items={categoryTabs}
              />
            )}
          </div>

          {verticalMode === 'restaurant' && selectedListingId && (
            <PosKitchenTicketsStrip listingId={selectedListingId} />
          )}

          {/* LOADING SHIMMER */}
          {isLoadingListing && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <div
                  key={n}
                  className="dd-shimmer h-36 rounded-2xl border border-[var(--ps-border)]"
                />
              ))}
            </div>
          )}

          {/* MODE 1: RETAIL SHOP CATALOG GRID */}
          {!isLoadingListing && verticalMode === 'shop' && (
            <>
              {filteredProducts.length === 0 ? (
                <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-2">
                  <Package className="mx-auto h-7 w-7 text-[var(--ps-text-muted)]" />
                  <p className="text-sm font-bold text-[var(--ps-text)]">
                    {products.length === 0
                      ? 'No shop products in catalog yet'
                      : 'No matching products'}
                  </p>
                  <p className="text-xs text-[var(--ps-text-muted)]">
                    {products.length === 0
                      ? 'Add products in Owner Desk → Shop Catalogue, or tap + Custom Item for walk-in billing.'
                      : 'Try clearing search or enabling "Include Hidden Items".'}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {filteredProducts.map((prod) => {
                    const outOfStock =
                      (prod.track_inventory && prod.stock_quantity <= 0) ||
                      (!prod.track_inventory && !prod.in_stock);
                    const inCartQty = cartQtyByLineKey.get(`prod:${prod.id}`) || 0;
                    const atCap =
                      prod.track_inventory && inCartQty >= prod.stock_quantity;

                    return (
                      <div
                        key={prod.id}
                        className={`flex flex-col justify-between rounded-2xl border p-3 transition-colors ${
                          inCartQty > 0
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-surface)] ring-1 ring-[var(--ps-accent)]/30'
                            : 'border-[var(--ps-border)] bg-[var(--ps-surface)]'
                        } ${outOfStock ? 'opacity-60' : ''}`}
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-start justify-between gap-1.5">
                            <span className="truncate text-[10px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]">
                              {prod.category}
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              {!prod.is_published && (
                                <span className="rounded-md border border-amber-500/35 bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                                  Hidden
                                </span>
                              )}
                              {inCartQty > 0 && (
                                <span className="rounded-md bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] px-1.5 py-0.5 font-mono text-[10px] font-extrabold tabular-nums">
                                  ×{inCartQty}
                                </span>
                              )}
                            </div>
                          </div>

                          <h3 className="text-sm font-extrabold text-[var(--ps-text)] leading-snug line-clamp-2">
                            {prod.title}
                          </h3>

                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            {prod.sku && (
                              <span className="font-mono text-[var(--ps-text-muted)]">
                                {prod.sku}
                              </span>
                            )}
                            <span
                              className={`font-semibold ${
                                outOfStock
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : prod.track_inventory && prod.stock_quantity <= 5
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-emerald-600 dark:text-emerald-400'
                              }`}
                            >
                              {outOfStock
                                ? 'Out of Stock'
                                : prod.track_inventory
                                  ? `${prod.stock_quantity} left`
                                  : 'In Stock'}
                            </span>
                          </div>
                        </div>

                        <div className="mt-3 flex items-center justify-between gap-2 pt-2 border-t border-[var(--ps-border)]/70">
                          <div>
                            <p className="font-mono text-sm font-black text-[var(--ps-text)] tabular-nums">
                              {formatPosInr(prod.price)}
                            </p>
                            <p className="text-[10px] text-[var(--ps-text-muted)]">
                              per {prod.unit}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={outOfStock || atCap}
                            onClick={() => handleAddProductToCart(prod)}
                            className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] px-3 text-xs font-extrabold hover:opacity-95 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            <span>{inCartQty > 0 ? 'Add +1' : 'Add'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* MODE 2: RESTAURANT & CAFÉ MENU GRID */}
          {!isLoadingListing && verticalMode === 'restaurant' && (
            <>
              {filteredMenuItems.length === 0 ? (
                <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-2">
                  <UtensilsCrossed className="mx-auto h-7 w-7 text-[var(--ps-text-muted)]" />
                  <p className="text-sm font-bold text-[var(--ps-text)]">
                    {menuItems.length === 0
                      ? 'No restaurant menu items yet'
                      : 'No matching menu items'}
                  </p>
                  <p className="text-xs text-[var(--ps-text-muted)]">
                    Add menu items in Owner Desk → Restaurant Menu, or tap + Custom
                    Item to bill counter orders immediately.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {filteredMenuItems.map((item) => {
                    const inCartQty = cartQtyByLineKey.get(`menu:${item.id}`) || 0;
                    const dietDotClass =
                      item.diet_type === 'veg'
                        ? 'border-emerald-600 text-emerald-600'
                        : item.diet_type === 'egg'
                          ? 'border-amber-600 text-amber-600'
                          : 'border-rose-600 text-rose-600';

                    return (
                      <div
                        key={item.id}
                        className={`flex flex-col justify-between rounded-2xl border p-3 transition-colors ${
                          inCartQty > 0
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-surface)] ring-1 ring-[var(--ps-accent)]/30'
                            : 'border-[var(--ps-border)] bg-[var(--ps-surface)]'
                        } ${!item.in_stock ? 'opacity-60' : ''}`}
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-1.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-xs border ${dietDotClass}`}
                                title={item.diet_type.replace('_', '-')}
                              >
                                <span className="h-2 w-2 rounded-full bg-current" />
                              </span>
                              <span className="truncate text-[10px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]">
                                {item.category_name}
                              </span>
                            </div>
                            {inCartQty > 0 && (
                              <span className="rounded-md bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] px-1.5 py-0.5 font-mono text-[10px] font-extrabold tabular-nums">
                                ×{inCartQty}
                              </span>
                            )}
                          </div>

                          <h3 className="text-sm font-extrabold text-[var(--ps-text)] leading-snug line-clamp-2">
                            {item.name}
                          </h3>

                          {item.description && (
                            <p className="text-[11px] text-[var(--ps-text-muted)] line-clamp-2">
                              {item.description}
                            </p>
                          )}
                        </div>

                        <div className="mt-3 flex items-center justify-between gap-2 pt-2 border-t border-[var(--ps-border)]/70">
                          <p className="font-mono text-sm font-black text-[var(--ps-text)] tabular-nums">
                            {formatPosInr(item.base_price_inr)}
                          </p>
                          <button
                            type="button"
                            disabled={!item.in_stock}
                            onClick={() => handleAddMenuItemToCart(item)}
                            className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] px-3 text-xs font-extrabold hover:opacity-95 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            <span>
                              {!item.in_stock
                                ? 'Sold Out'
                                : inCartQty > 0
                                  ? 'Add +1'
                                  : 'Add'}
                            </span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* MODE 3: PRINT HUB FAST JOB BUILDER */}
          {!isLoadingListing && verticalMode === 'print' && (
            <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-extrabold text-[var(--ps-text)]">
                    Fast Walk-In Print Job Builder
                  </h2>
                  <p className="text-xs text-[var(--ps-text-muted)]">
                    Rates auto-loaded from your listing&apos;s Print Rate Card (B&amp;W{' '}
                    {formatPosInr(activePrintRateCard.bw_a4_single_inr)}/p · Color{' '}
                    {formatPosInr(activePrintRateCard.color_a4_single_inr)}/p)
                  </p>
                </div>
              </div>

              {/* Quick 1-Tap Counter Presets */}
              <div className="flex flex-wrap gap-1.5">
                {[
                  {
                    label: '1p B&W Copy',
                    spec: {
                      pages: 1,
                      copies: 1,
                      color_mode: 'bw' as const,
                      sides: 'single' as const,
                      paper_size: 'A4' as const,
                      binding: false,
                      lamination: false,
                      document_label: 'Quick B&W Copy',
                    },
                  },
                  {
                    label: '5p B&W Print',
                    spec: {
                      pages: 5,
                      copies: 1,
                      color_mode: 'bw' as const,
                      sides: 'single' as const,
                      paper_size: 'A4' as const,
                      binding: false,
                      lamination: false,
                      document_label: '5-Page B&W',
                    },
                  },
                  {
                    label: '1p Color A4',
                    spec: {
                      pages: 1,
                      copies: 1,
                      color_mode: 'color' as const,
                      sides: 'single' as const,
                      paper_size: 'A4' as const,
                      binding: false,
                      lamination: false,
                      document_label: 'Color A4',
                    },
                  },
                  {
                    label: 'A4 Lamination',
                    spec: {
                      pages: 1,
                      copies: 1,
                      color_mode: 'bw' as const,
                      sides: 'single' as const,
                      paper_size: 'A4' as const,
                      binding: false,
                      lamination: true,
                      document_label: 'Document + Lamination',
                    },
                  },
                  {
                    label: 'Photo Print',
                    spec: {
                      pages: 1,
                      copies: 1,
                      color_mode: 'color' as const,
                      sides: 'single' as const,
                      paper_size: 'Photo' as const,
                      binding: false,
                      lamination: false,
                      document_label: 'Glossy Photo Print',
                    },
                  },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => handleAddPrintJobToCart(preset.spec)}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                  >
                    <FileText className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    <span>+ {preset.label}</span>
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                {/* Document Label */}
                <label className="space-y-1 sm:col-span-2">
                  <span className="text-xs font-bold text-[var(--ps-text-muted)]">
                    Job / Document Label (Optional)
                  </span>
                  <input
                    type="text"
                    value={printSpec.document_label || ''}
                    onChange={(e) =>
                      setPrintSpec((p) => ({
                        ...p,
                        document_label: e.target.value,
                      }))
                    }
                    placeholder="e.g., College Project Report, Aadhaar Copy, Passport Photos"
                    className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                  />
                </label>

                {/* Pages Stepper */}
                <div className="space-y-1">
                  <span className="text-xs font-bold text-[var(--ps-text-muted)]">
                    Pages
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setPrintSpec((p) => ({
                          ...p,
                          pages: Math.max(1, p.pages - 1),
                        }))
                      }
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] cursor-pointer"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <input
                      type="number"
                      min={1}
                      max={2000}
                      value={printSpec.pages}
                      onChange={(e) =>
                        setPrintSpec((p) => ({
                          ...p,
                          pages: Math.max(1, Math.floor(Number(e.target.value) || 1)),
                        }))
                      }
                      className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-center font-mono text-sm font-bold"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setPrintSpec((p) => ({ ...p, pages: p.pages + 1 }))
                      }
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] cursor-pointer"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Copies Stepper */}
                <div className="space-y-1">
                  <span className="text-xs font-bold text-[var(--ps-text-muted)]">
                    Copies
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setPrintSpec((p) => ({
                          ...p,
                          copies: Math.max(1, p.copies - 1),
                        }))
                      }
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] cursor-pointer"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <input
                      type="number"
                      min={1}
                      max={500}
                      value={printSpec.copies}
                      onChange={(e) =>
                        setPrintSpec((p) => ({
                          ...p,
                          copies: Math.max(1, Math.floor(Number(e.target.value) || 1)),
                        }))
                      }
                      className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-center font-mono text-sm font-bold"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setPrintSpec((p) => ({ ...p, copies: p.copies + 1 }))
                      }
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] cursor-pointer"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Color Mode */}
                <div className="space-y-1">
                  <span className="text-xs font-bold text-[var(--ps-text-muted)]">
                    Color Mode
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'bw', label: 'B&W' },
                        { id: 'color', label: 'Color' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          setPrintSpec((p) => ({ ...p, color_mode: opt.id }))
                        }
                        className={`min-h-[44px] rounded-xl border text-xs font-extrabold transition-colors cursor-pointer ${
                          printSpec.color_mode === opt.id
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                            : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Paper Size */}
                <div className="space-y-1">
                  <span className="text-xs font-bold text-[var(--ps-text-muted)]">
                    Paper Size
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['A4', 'A3', 'Photo'] as const).map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() =>
                          setPrintSpec((p) => ({
                            ...p,
                            paper_size: sz,
                            color_mode: sz === 'Photo' ? 'color' : p.color_mode,
                            sides: sz === 'Photo' ? 'single' : p.sides,
                          }))
                        }
                        className={`min-h-[44px] rounded-xl border text-xs font-extrabold transition-colors cursor-pointer ${
                          printSpec.paper_size === sz
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                            : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                        }`}
                      >
                        {sz}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Sides */}
                {printSpec.paper_size !== 'Photo' && (
                  <div className="space-y-1 sm:col-span-2">
                    <span className="text-xs font-bold text-[var(--ps-text-muted)]">
                      Print Sides
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        [
                          { id: 'single', label: 'Single-Sided' },
                          { id: 'double', label: 'Double-Sided (Duplex)' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            setPrintSpec((p) => ({ ...p, sides: opt.id }))
                          }
                          className={`min-h-[44px] rounded-xl border text-xs font-extrabold transition-colors cursor-pointer ${
                            printSpec.sides === opt.id
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                              : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Finishing Toggles */}
                <label className="flex min-h-[44px] items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 cursor-pointer">
                  <span className="flex items-center gap-2 text-xs font-bold text-[var(--ps-text)]">
                    <Layers className="h-4 w-4 text-[var(--ps-text-muted)]" />
                    <span>
                      Spiral Binding (+
                      {formatPosInr(activePrintRateCard.spiral_binding_inr)}/copy)
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={printSpec.binding}
                    onChange={(e) =>
                      setPrintSpec((p) => ({ ...p, binding: e.target.checked }))
                    }
                    className="h-4 w-4 rounded"
                  />
                </label>

                <label className="flex min-h-[44px] items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 cursor-pointer">
                  <span className="flex items-center gap-2 text-xs font-bold text-[var(--ps-text)]">
                    <Layers className="h-4 w-4 text-[var(--ps-text-muted)]" />
                    <span>
                      Lamination (+
                      {formatPosInr(activePrintRateCard.lamination_per_sheet_inr)}
                      /sheet)
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={printSpec.lamination}
                    onChange={(e) =>
                      setPrintSpec((p) => ({
                        ...p,
                        lamination: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 rounded"
                  />
                </label>
              </div>

              {/* Live Rate Preview & Add Button */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                <div>
                  <p className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                    {livePrintQuote.summaryLabel}
                  </p>
                  <p className="font-mono text-lg font-black text-[var(--ps-text)] tabular-nums">
                    {formatPosInr(livePrintQuote.totalInr)}{' '}
                    <span className="text-xs font-semibold text-[var(--ps-text-muted)]">
                      ({formatPosInr(livePrintQuote.unitPerCopyInr)} / copy)
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleAddPrintJobToCart()}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] px-4 text-xs font-extrabold hover:opacity-95 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  <span>Add Print Job to Cart</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* RIGHT DESKTOP STICKY CART SIDEBAR */}
        <aside className="hidden lg:flex lg:col-span-4 lg:sticky lg:top-[72px] flex-col rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] overflow-hidden max-h-[calc(100dvh-96px)]">
          {renderCartContents()}
        </aside>
      </div>

      {/* ================================================================= */}
      {/* MOBILE STICKY BOTTOM SUMMARY BAR (< lg)                           */}
      {/* ================================================================= */}
      <div className="lg:hidden fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] landscape:bottom-0 [@media(orientation:landscape)_and_(max-width:1023px)]:pl-[78px] z-[45] border-t border-[var(--ps-border)] bg-[var(--ps-surface)]/95 backdrop-blur-md px-3 py-2 shadow-lg">
        <div className="mx-auto max-w-2xl flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setIsMobileCartOpen(true)}
            className="flex min-h-[48px] flex-1 items-center justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-left cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <ShoppingBag className="h-4 w-4 text-[var(--ps-accent)]" />
              <div>
                <p className="text-xs font-extrabold text-[var(--ps-text)]">
                  {billTotals.itemCount}{' '}
                  {billTotals.itemCount === 1 ? 'item' : 'items'}
                </p>
                <p className="text-[10px] text-[var(--ps-text-muted)]">
                  Tap to review bill
                </p>
              </div>
            </div>
            <span className="font-mono text-sm font-black text-[var(--ps-text)] tabular-nums">
              {formatPosInr(billTotals.totalInr)}
            </span>
          </button>

          <button
            type="button"
            disabled={cart.length === 0 || !selectedListing}
            onClick={handleOpenTenderModal}
            className="inline-flex min-h-[48px] shrink-0 items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] px-4 text-xs font-extrabold disabled:opacity-45 cursor-pointer"
          >
            <Wallet className="h-4 w-4" />
            <span>Charge</span>
          </button>
        </div>
      </div>

      {/* ================================================================= */}
      {/* MOBILE CART SHEET (REF-COUNTED useModalLock)                      */}
      {/* ================================================================= */}
      {isHydrated &&
        isMobileCartOpen &&
        createPortal(
          <AnimatePresence>
            <div
              data-scroll-lock="true"
              role="dialog"
              aria-modal="true"
              aria-label="Current POS Bill"
              className="fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/65 backdrop-blur-xs lg:hidden"
              onClick={closeMobileCart}
            >
              <motion.div
                initial={{ y: '100%' }}
                animate={{ y: 0 }}
                exit={{ y: '100%' }}
                transition={{ type: 'spring', stiffness: 380, damping: 36 }}
                onClick={(e) => e.stopPropagation()}
                className="flex flex-col w-full max-h-[86dvh] rounded-t-3xl border-t border-[var(--ps-border)] bg-[var(--ps-surface)] overflow-hidden shadow-2xl"
              >
                <div className="flex items-center justify-between px-4 pt-3 pb-1">
                  <span className="h-1.5 w-10 rounded-full bg-[var(--ps-border)] mx-auto" />
                  <button
                    type="button"
                    onClick={closeMobileCart}
                    aria-label="Close bill sheet"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--ps-border)] text-[var(--ps-text-muted)] cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex-1 min-h-0 flex flex-col">
                  {renderCartContents()}
                </div>
              </motion.div>
            </div>
          </AnimatePresence>,
          document.body
        )}

      {/* ================================================================= */}
      {/* + CUSTOM ITEM MODAL (FormModal with built-in useModalLock)        */}
      {/* ================================================================= */}
      <FormModal
        isOpen={isCustomItemOpen}
        onClose={() => setIsCustomItemOpen(false)}
        title="Add Custom Counter Item"
        subtitle="Bill an ad-hoc walk-in product, service, or miscellaneous charge."
        isDirty={Boolean(customTitle.trim() || customPrice.trim())}
        isValid={
          customTitle.trim().length >= 2 &&
          customPrice.trim() !== '' &&
          Number(customPrice) >= 0
        }
        validationSummary={
          customItemTouched
            ? [
                ...(customTitle.trim().length < 2
                  ? ['Enter an item description (at least 2 characters).']
                  : []),
                ...(customPrice.trim() === '' || Number(customPrice) < 0
                  ? ['Enter a valid price (₹0 or more).']
                  : []),
              ]
            : []
        }
        onSubmitAttempt={() => setCustomItemTouched(true)}
        onSubmit={handleAddCustomItem}
        submitLabel="Add to Bill"
        maxWidthClassName="max-w-md"
      >
        <div className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="font-bold text-[var(--ps-text-muted)]">
              Item Description *
            </span>
            <input
              type="text"
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
              onBlur={() => setCustomItemTouched(true)}
              placeholder="e.g., Plastic Carry Bag, Rush Scanning, Extra Gravy"
              className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm text-[var(--ps-text)]"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="font-bold text-[var(--ps-text-muted)]">
                Unit Price (₹) *
              </span>
              <input
                type="number"
                min={0}
                step="any"
                value={customPrice}
                onChange={(e) => setCustomPrice(e.target.value)}
                onBlur={() => setCustomItemTouched(true)}
                placeholder="50"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-sm text-[var(--ps-text)]"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-bold text-[var(--ps-text-muted)]">
                Quantity
              </span>
              <input
                type="number"
                min={1}
                max={999}
                value={customQty}
                onChange={(e) => setCustomQty(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-sm text-[var(--ps-text)]"
              />
            </label>
          </div>
        </div>
      </FormModal>

      {/* ================================================================= */}
      {/* PAYMENT TENDER MODAL (REF-COUNTED useModalLock)                   */}
      {/* ================================================================= */}
      {isHydrated &&
        isTenderModalOpen &&
        createPortal(
          <AnimatePresence>
            <div
              data-scroll-lock="true"
              role="dialog"
              aria-modal="true"
              aria-label="POS Payment Tender"
              className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center bg-slate-950/70 p-0 sm:p-4 backdrop-blur-xs"
              onClick={closeTenderModal}
            >
              <motion.div
                initial={{ opacity: 0, y: 20, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 20, scale: 0.98 }}
                transition={{ duration: 0.16 }}
                onClick={(e) => e.stopPropagation()}
                className="flex flex-col w-full sm:max-w-lg max-h-[92dvh] rounded-t-3xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl overflow-hidden"
              >
                {/* Header */}
                <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] px-5 py-3.5">
                  <div>
                    <h3 className="text-base font-extrabold text-[var(--ps-text)]">
                      Collect Payment
                    </h3>
                    <p className="text-xs text-[var(--ps-text-muted)]">
                      {selectedListing?.title} · Cashier: {operatorName}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isCharging}
                    onClick={closeTenderModal}
                    aria-label="Close payment modal"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--ps-border)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {/* Body */}
                <div className="flex-1 overflow-y-auto overscroll-contain p-5 space-y-4">
                  {/* Total Banner */}
                  <div className="flex items-center justify-between rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 py-3">
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Total Payable ({billTotals.itemCount} items)
                      </p>
                      {billTotals.discountInr > 0 && (
                        <p className="text-[11px] text-emerald-600 dark:text-emerald-400">
                          Includes {formatPosInr(billTotals.discountInr)} counter
                          discount
                        </p>
                      )}
                    </div>
                    <p className="font-mono text-2xl font-black text-[var(--ps-text)] tabular-nums">
                      {formatPosInr(billTotals.totalInr)}
                    </p>
                  </div>

                  {/* Payment Method Selector */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {(
                      [
                        { id: 'cash', label: 'Cash', icon: Banknote },
                        { id: 'upi', label: 'UPI QR', icon: QrCode },
                        { id: 'card', label: 'Card', icon: CreditCard },
                        { id: 'split', label: 'Split', icon: Split },
                      ] as const
                    ).map((m) => {
                      const Icon = m.icon;
                      const active = paymentMethod === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setPaymentMethod(m.id);
                            if (m.id === 'cash') {
                              setCashTenderedStr(String(billTotals.totalInr));
                            } else if (m.id === 'split') {
                              const half =
                                Math.round((billTotals.totalInr / 2) * 100) /
                                100;
                              setCashTenderedStr(String(half));
                              setSplitDigitalStr(
                                String(
                                  Math.round((billTotals.totalInr - half) * 100) /
                                    100
                                )
                              );
                            }
                          }}
                          className={`flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-xl border text-xs font-extrabold transition-colors cursor-pointer ${
                            active
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                              : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                          }`}
                        >
                          <Icon className="h-4 w-4" />
                          <span>{m.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {/* CASH TENDER CONTROLS */}
                  {paymentMethod === 'cash' && (
                    <div className="space-y-3">
                      <label className="block space-y-1">
                        <span className="text-xs font-bold text-[var(--ps-text-muted)]">
                          Cash Received (₹)
                        </span>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={cashTenderedStr}
                          onChange={(e) => setCashTenderedStr(e.target.value)}
                          className="min-h-[48px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 font-mono text-lg font-extrabold text-[var(--ps-text)]"
                        />
                      </label>

                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setCashTenderedStr(String(billTotals.totalInr))
                          }
                          className="min-h-[40px] rounded-xl border border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 px-3 text-xs font-extrabold text-[var(--ps-text)] cursor-pointer"
                        >
                          Exact ({formatPosInr(billTotals.totalInr)})
                        </button>
                        {CASH_DENOMINATIONS.map((denom) => (
                          <button
                            key={denom}
                            type="button"
                            onClick={() => setCashTenderedStr(String(denom))}
                            className="min-h-[40px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs font-bold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                          >
                            ₹{denom}
                          </button>
                        ))}
                      </div>

                      <div
                        className={`flex items-center justify-between rounded-xl border px-4 py-3 ${
                          tenderMath.canSubmit
                            ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        <span className="text-xs font-bold">
                          {tenderMath.canSubmit
                            ? 'Change Due to Customer'
                            : 'Remaining Shortfall'}
                        </span>
                        <span className="font-mono text-lg font-black tabular-nums">
                          {formatPosInr(
                            tenderMath.canSubmit
                              ? tenderMath.changeDue
                              : tenderMath.shortfall
                          )}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* UPI QR CONTROLS */}
                  {paymentMethod === 'upi' && (
                    <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4 text-center space-y-3">
                      {selectedListing?.upi_id && upiDeepLink ? (
                        <>
                          <UpiQrCanvas text={upiDeepLink} size={188} />
                          <div className="space-y-1">
                            <p className="text-xs font-bold text-[var(--ps-text)]">
                              Scan with GPay, PhonePe, or Paytm
                            </p>
                            <div className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1">
                              <span className="font-mono text-xs font-semibold text-[var(--ps-text)]">
                                {selectedListing.upi_id}
                              </span>
                              <button
                                type="button"
                                onClick={() => void handleCopyUpi()}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                                aria-label="Copy UPI ID"
                              >
                                {copiedUpi ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          </div>
                        </>
                      ) : (
                        <div className="py-4 space-y-1.5">
                          <QrCode className="mx-auto h-8 w-8 text-[var(--ps-text-muted)]" />
                          <p className="text-sm font-bold text-[var(--ps-text)]">
                            No Store UPI ID Configured Yet
                          </p>
                          <p className="text-xs text-[var(--ps-text-muted)] max-w-xs mx-auto">
                            You can still accept payment on your counter standee QR
                            and confirm below. Add your UPI ID in Owner Desk to
                            display dynamic amount QR codes here.
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  {/* CARD CONTROLS */}
                  {paymentMethod === 'card' && (
                    <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4 text-center space-y-1.5">
                      <CreditCard className="mx-auto h-7 w-7 text-[var(--ps-accent)]" />
                      <p className="text-sm font-bold text-[var(--ps-text)]">
                        Swipe / Tap {formatPosInr(billTotals.totalInr)} on Card
                        Machine
                      </p>
                      <p className="text-xs text-[var(--ps-text-muted)]">
                        Tap Confirm below once your POS card terminal prints
                        Approved.
                      </p>
                    </div>
                  )}

                  {/* SPLIT (CASH + UPI) CONTROLS */}
                  {paymentMethod === 'split' && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 gap-3">
                        <label className="block space-y-1">
                          <span className="text-xs font-bold text-[var(--ps-text-muted)]">
                            Cash Part (₹)
                          </span>
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={cashTenderedStr}
                            onChange={(e) => {
                              const nextCash = e.target.value;
                              setCashTenderedStr(nextCash);
                              const num = Math.max(0, Number(nextCash) || 0);
                              const rem = Math.max(
                                0,
                                Math.round((billTotals.totalInr - num) * 100) / 100
                              );
                              setSplitDigitalStr(String(rem));
                            }}
                            className="min-h-[46px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-base font-extrabold"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-xs font-bold text-[var(--ps-text-muted)]">
                            UPI Part (₹)
                          </span>
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={splitDigitalStr}
                            onChange={(e) => {
                              const nextUpi = e.target.value;
                              setSplitDigitalStr(nextUpi);
                              const num = Math.max(0, Number(nextUpi) || 0);
                              const rem = Math.max(
                                0,
                                Math.round((billTotals.totalInr - num) * 100) / 100
                              );
                              setCashTenderedStr(String(rem));
                            }}
                            className="min-h-[46px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-base font-extrabold"
                          />
                        </label>
                      </div>

                      {selectedListing?.upi_id && upiDeepLink && (
                        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-center space-y-1.5">
                          <p className="text-[11px] font-bold text-[var(--ps-text-muted)]">
                            UPI QR for {formatPosInr(tenderMath.upiAmountForQr)}
                          </p>
                          <UpiQrCanvas text={upiDeepLink} size={144} />
                        </div>
                      )}

                      <div
                        className={`flex items-center justify-between rounded-xl border px-4 py-2.5 text-xs font-bold ${
                          tenderMath.canSubmit
                            ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        <span>
                          {tenderMath.canSubmit
                            ? tenderMath.changeDue > 0
                              ? 'Change Due'
                              : 'Split Balanced'
                            : 'Shortfall Remaining'}
                        </span>
                        <span className="font-mono text-sm font-black tabular-nums">
                          {formatPosInr(
                            tenderMath.canSubmit
                              ? tenderMath.changeDue
                              : tenderMath.shortfall
                          )}
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Footer */}
                <div className="flex items-center justify-end gap-2.5 border-t border-[var(--ps-border)] bg-[var(--ps-surface)] px-5 py-3.5">
                  <button
                    type="button"
                    disabled={isCharging}
                    onClick={closeTenderModal}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={!tenderMath.canSubmit || isCharging}
                    onClick={() => void handleCompleteSale()}
                    data-testid="pos-confirm-sale-btn"
                    className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-2 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] px-5 text-xs font-extrabold hover:opacity-95 disabled:opacity-45 cursor-pointer"
                  >
                    {isCharging ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4" />
                    )}
                    <span>
                      {isCharging
                        ? 'Recording Sale…'
                        : `Confirm ${formatPosInr(billTotals.totalInr)}`}
                    </span>
                  </button>
                </div>
              </motion.div>
            </div>
          </AnimatePresence>,
          document.body
        )}

      {/* ================================================================= */}
      {/* CLEAR CART CONFIRM DIALOG                                         */}
      {/* ================================================================= */}
      <ConfirmDialog
        isOpen={isClearCartConfirmOpen}
        title="Clear Current Bill?"
        description={`Remove all ${billTotals.itemCount} item(s) from the active POS cart?`}
        confirmLabel="Clear Bill"
        variant="warning"
        onConfirm={() => {
          setCart([]);
          setDiscountValue('');
          setIsClearCartConfirmOpen(false);
          toast.info('Bill cleared.');
        }}
        onCancel={() => setIsClearCartConfirmOpen(false)}
      />

      {/* ================================================================= */}
      {/* 80MM THERMAL & WHATSAPP RECEIPT MODAL (v34b)                      */}
      {/* ================================================================= */}
      <PosReceiptModal
        sale={activeReceiptSale}
        mode={receiptModalMode}
        onClose={() => setActiveReceiptSale(null)}
        onNewSale={handleReceiptNewSale}
      />

      {/* ================================================================= */}
      {/* CASH REGISTER SHIFT OPEN / CLOSE & RECONCILE MODAL (v34b)         */}
      {/* ================================================================= */}
      {selectedListing && (
        <PosShiftModal
          isOpen={isShiftModalOpen}
          onClose={() => setIsShiftModalOpen(false)}
          listingId={selectedListing.id}
          listingTitle={selectedListing.title}
          hubId={selectedListing.hub_id}
          activeShift={activeShift}
          onShiftUpdated={(nextShift) => setActiveShift(nextShift)}
        />
      )}

      {/* ================================================================= */}
      {/* RECENT POS RECEIPTS SLIDE-OVER DRAWER (v34b)                      */}
      {/* ================================================================= */}
      {selectedListing && (
        <PosRecentReceiptsDrawer
          isOpen={isReceiptsDrawerOpen}
          onClose={() => setIsReceiptsDrawerOpen(false)}
          listingId={selectedListing.id}
          listingTitle={selectedListing.title}
          listingLocality={selectedListing.locality}
          listingPhone={selectedListing.phone}
          cashierName={operatorName}
          autoOpenReceiptCode={scannedReceiptCode}
          onSelectReceipt={(sale) => {
            setReceiptModalMode('reprint');
            setActiveReceiptSale(sale);
          }}
        />
      )}

      {/* ================================================================= */}
      {/* POS HARDWARE CONFIGURATION MODAL (v36a)                           */}
      {/* ================================================================= */}
      <LazyUniversalScannerModal
        open={isCameraScannerOpen && canBarcodeBill}
        onClose={() => setIsCameraScannerOpen(false)}
        mode="continuous"
        title="Scan items into the bill"
        hint="EAN-13 / UPC / Code-128 SKUs add one unit per scan"
        accept={['product_barcode', 'text']}
        onScan={handleCameraScan}
        manualPlaceholder="SKU or barcode"
        testId="pos-camera-scanner"
      />

      <PosHardwareModal
        isOpen={isHardwareModalOpen}
        onClose={() => setIsHardwareModalOpen(false)}
        listingTitle={selectedListing?.title}
      />
    </div>
  );
}

export default PosTerminalClient;
