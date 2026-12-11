'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { DeskScannerButton } from '@/components/scanner/DeskScannerButton';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import {
  Building2,
  CreditCard,
  ExternalLink,
  Eye,
  Landmark,
  Layers,
  MapPin,
  Megaphone,
  RefreshCw,
  ShieldCheck,
  Store,
  Truck,
  UserCheck,
} from 'lucide-react';
import {
  HubManagerNavShell,
  type HubManagerNavGroup,
  type HubManagerSectionId,
} from '@/components/workspaces/hub-manager/HubManagerNavShell';
import {
  HubOverviewPanel,
  type HubOverviewMetrics,
} from '@/components/workspaces/hub-manager/HubOverviewPanel';
import {
  HubBulletinsAndReportsPanel,
  HubListingsAndClaimsPanel,
  HubPartnerKycPanel,
} from '@/components/workspaces/hub-manager/HubModerationPanels';
import { HubPickNDropFleetPanel } from '@/components/workspaces/hub-manager/HubPickNDropFleetPanel';
import { HubVerticalsDeskPanel } from '@/components/workspaces/hub-manager/HubVerticalsDeskPanel';
import { HubLocalitiesPanel } from '@/components/workspaces/hub-manager/HubLocalitiesPanel';
import { HubPaymentsPanel } from '@/components/workspaces/hub-manager/HubPaymentsPanel';
import {
  getPreviewHubSlugCookie,
  useAuth,
} from '@/lib/store';
import {
  useAppConfig,
  useHub,
} from '@/components/providers/AppConfigProvider';
import { useAppStatus } from '@/lib/hooks/useAppStatus';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { toast } from '@/components/ui/ToastProvider';
import type {
  ModuleSwitchItem,
  OfficeAndContactConfig,
  OperationsConfig,
  ServiceHubRecord,
} from '@/lib/config/types';
import { isRealHubUuid } from '@/lib/config/types';
import { guardWrite } from '@/lib/supabase/write-guard';
import { useToastNotice } from '@/lib/hooks/useToastNotice';

const CivicDirectoryManager = dynamic(
  () =>
    import('@/components/workspaces/civic/CivicDirectoryManager').then(
      (m) => m.CivicDirectoryManager
    ),
  { ssr: false }
);

export interface HubManagerWorkspaceProps {
  onOpenListingOnMap?: (listingId?: string) => void;
}

type ModuleSwitchKey = keyof OperationsConfig['module_switches'];

export default function HubManagerWorkspace({
  onOpenListingOnMap,
}: HubManagerWorkspaceProps) {
  const {
    user: authUser,
    actual_role: actualRole,
    effective_role: effectiveRole,
    managedHubIds,
    hubManagerPermissions,
    canConfirmManualPaymentsByHub,
    canEditRatesByHub,
  } = useAuth();
  const { hubs, operations, office: globalOffice, refreshConfig } = useAppConfig();
  const { activeHub, switchHub } = useHub();
  const { setStatus } = useAppStatus();
  const setBannerNotice = useToastNotice();

  const isSuperOrAdmin =
    actualRole === 'super_admin' || actualRole === 'admin';
  const isPreviewMode =
    isSuperOrAdmin && effectiveRole === 'hub_manager';

  // Determine hubs accessible to this Hub Manager (or all active hubs for Super-Admin / Admin preview)
  const accessibleHubs = useMemo<ServiceHubRecord[]>(() => {
    const activeServiceHubs = hubs.filter((h) => h.status === 'active');
    if (isSuperOrAdmin) {
      return activeServiceHubs.length > 0 ? activeServiceHubs : hubs;
    }
    if (managedHubIds.length > 0) {
      const matched = hubs.filter((h) => managedHubIds.includes(h.id));
      if (matched.length > 0) return matched;
    }
    return activeHub ? [activeHub] : activeServiceHubs;
  }, [hubs, isSuperOrAdmin, managedHubIds, activeHub]);

  const [selectedHubId, setSelectedHubId] = useState<string>(() => {
    const previewSlug = getPreviewHubSlugCookie();
    if (previewSlug) {
      const foundByPreview = hubs.find(
        (h) => h.slug.toLowerCase() === previewSlug.toLowerCase()
      );
      if (foundByPreview) return foundByPreview.id;
    }
    if (managedHubIds.length > 0) {
      const firstManaged = hubs.find((h) => h.id === managedHubIds[0]);
      if (firstManaged) return firstManaged.id;
    }
    return activeHub?.id || hubs[0]?.id || '';
  });

  // Keep selectedHubId valid when accessibleHubs hydrate
  useEffect(() => {
    if (accessibleHubs.length === 0) return;
    const exists = accessibleHubs.some((h) => h.id === selectedHubId);
    if (!exists) {
      const previewSlug = getPreviewHubSlugCookie();
      const matchedPreview = previewSlug
        ? accessibleHubs.find(
            (h) => h.slug.toLowerCase() === previewSlug.toLowerCase()
          )
        : null;
      const fallbackHub = matchedPreview || accessibleHubs[0];
      if (fallbackHub) {
        queueMicrotask(() => {
          setSelectedHubId(fallbackHub.id);
        });
      }
    }
  }, [accessibleHubs, selectedHubId]);

  const selectedHub = useMemo<ServiceHubRecord>(() => {
    return (
      accessibleHubs.find((h) => h.id === selectedHubId) ||
      accessibleHubs[0] ||
      activeHub
    );
  }, [accessibleHubs, selectedHubId, activeHub]);

  const activeSelectedHubId = selectedHub?.id || '';

  // Resolve payment confirmation and rate edit delegation flags for selectedHub
  const canConfirmManualPayments = useMemo<boolean>(() => {
    if (!activeSelectedHubId) return false;
    const permEntry = hubManagerPermissions?.[activeSelectedHubId];
    if (permEntry !== undefined) {
      return Boolean(permEntry.can_confirm_manual_payments);
    }
    return Boolean(canConfirmManualPaymentsByHub?.[activeSelectedHubId]);
  }, [activeSelectedHubId, hubManagerPermissions, canConfirmManualPaymentsByHub]);

  const canEditHubRates = useMemo<boolean>(() => {
    if (!activeSelectedHubId) return false;
    const permEntry = hubManagerPermissions?.[activeSelectedHubId];
    if (permEntry !== undefined) {
      return Boolean(permEntry.can_edit_rates);
    }
    return Boolean(canEditRatesByHub?.[activeSelectedHubId]);
  }, [activeSelectedHubId, hubManagerPermissions, canEditRatesByHub]);

  // Active Section in 8-section HubManagerNavShell
  const [activeSection, setActiveSection] =
    useState<HubManagerSectionId>('overview');
  const [listingsInitialSubTab, setListingsInitialSubTab] = useState<
    'listings' | 'claims'
  >('listings');
  const [bulletinsInitialSubTab, setBulletinsInitialSubTab] = useState<
    'hub_bulletins' | 'listing_issues' | 'bulletin_review_reports'
  >('hub_bulletins');

  const [isLoadingData, setIsLoadingData] = useState<boolean>(false);

  // Overview & Local Switches draft state
  const [moduleSwitchesDraft, setModuleSwitchesDraft] = useState<
    Record<ModuleSwitchKey, ModuleSwitchItem>
  >(() => ({
    explore: {
      enabled:
        selectedHub?.module_switches?.explore?.enabled ??
        operations.module_switches.explore.enabled,
      pause_message:
        selectedHub?.module_switches?.explore?.pause_message ??
        operations.module_switches.explore.pause_message,
    },
    marketplace: {
      enabled:
        selectedHub?.module_switches?.marketplace?.enabled ??
        operations.module_switches.marketplace.enabled,
      pause_message:
        selectedHub?.module_switches?.marketplace?.pause_message ??
        operations.module_switches.marketplace.pause_message,
    },
    bulletin: {
      enabled:
        selectedHub?.module_switches?.bulletin?.enabled ??
        operations.module_switches.bulletin.enabled,
      pause_message:
        selectedHub?.module_switches?.bulletin?.pause_message ??
        operations.module_switches.bulletin.pause_message,
    },
    pick_n_drop: {
      enabled:
        selectedHub?.module_switches?.pick_n_drop?.enabled ??
        operations.module_switches.pick_n_drop.enabled,
      pause_message:
        selectedHub?.module_switches?.pick_n_drop?.pause_message ??
        operations.module_switches.pick_n_drop.pause_message,
    },
    vehicle_bookings: {
      enabled:
        selectedHub?.module_switches?.vehicle_bookings?.enabled ??
        operations.module_switches.vehicle_bookings.enabled,
      pause_message:
        selectedHub?.module_switches?.vehicle_bookings?.pause_message ??
        operations.module_switches.vehicle_bookings.pause_message,
    },
    print_orders: {
      enabled:
        selectedHub?.module_switches?.print_orders?.enabled ??
        operations.module_switches.print_orders.enabled,
      pause_message:
        selectedHub?.module_switches?.print_orders?.pause_message ??
        operations.module_switches.print_orders.pause_message,
    },
    booking_venues: {
      enabled:
        selectedHub?.module_switches?.booking_venues?.enabled ??
        operations.module_switches.booking_venues.enabled,
      pause_message:
        selectedHub?.module_switches?.booking_venues?.pause_message ??
        operations.module_switches.booking_venues.pause_message,
    },
    hotel_stays: {
      enabled:
        selectedHub?.module_switches?.hotel_stays?.enabled ??
        operations.module_switches.hotel_stays.enabled,
      pause_message:
        selectedHub?.module_switches?.hotel_stays?.pause_message ??
        operations.module_switches.hotel_stays.pause_message,
    },
    shop_orders: {
      enabled:
        selectedHub?.module_switches?.shop_orders?.enabled ??
        operations.module_switches.shop_orders.enabled,
      pause_message:
        selectedHub?.module_switches?.shop_orders?.pause_message ??
        operations.module_switches.shop_orders.pause_message,
    },
    food_orders: {
      enabled:
        selectedHub?.module_switches?.food_orders?.enabled ??
        operations.module_switches.food_orders.enabled,
      pause_message:
        selectedHub?.module_switches?.food_orders?.pause_message ??
        operations.module_switches.food_orders.pause_message,
    },
    real_estate: {
      enabled:
        selectedHub?.module_switches?.real_estate?.enabled ??
        operations.module_switches.real_estate.enabled,
      pause_message:
        selectedHub?.module_switches?.real_estate?.pause_message ??
        operations.module_switches.real_estate.pause_message,
    },
  }));
  const [isSavingSwitches, setIsSavingSwitches] = useState(false);

  const [officeContactDraft, setOfficeContactDraft] = useState<
    Partial<OfficeAndContactConfig>
  >(() => ({
    address: selectedHub?.office_contact?.address || globalOffice.address || '',
    phone: selectedHub?.office_contact?.phone || globalOffice.phone || '',
    whatsapp:
      selectedHub?.office_contact?.whatsapp || globalOffice.whatsapp || '',
    email: selectedHub?.office_contact?.email || globalOffice.email || '',
    operating_hours:
      selectedHub?.office_contact?.operating_hours ||
      globalOffice.operating_hours ||
      '',
  }));
  const [isSavingContact, setIsSavingContact] = useState(false);

  // Sync draft state when selectedHub changes
  useEffect(() => {
    if (!selectedHub) return;
    queueMicrotask(() => {
      setModuleSwitchesDraft({
        explore: {
          enabled:
            selectedHub.module_switches?.explore?.enabled ??
            operations.module_switches.explore.enabled,
          pause_message:
            selectedHub.module_switches?.explore?.pause_message ??
            operations.module_switches.explore.pause_message,
        },
        marketplace: {
          enabled:
            selectedHub.module_switches?.marketplace?.enabled ??
            operations.module_switches.marketplace.enabled,
          pause_message:
            selectedHub.module_switches?.marketplace?.pause_message ??
            operations.module_switches.marketplace.pause_message,
        },
        bulletin: {
          enabled:
            selectedHub.module_switches?.bulletin?.enabled ??
            operations.module_switches.bulletin.enabled,
          pause_message:
            selectedHub.module_switches?.bulletin?.pause_message ??
            operations.module_switches.bulletin.pause_message,
        },
        pick_n_drop: {
          enabled:
            selectedHub.module_switches?.pick_n_drop?.enabled ??
            operations.module_switches.pick_n_drop.enabled,
          pause_message:
            selectedHub.module_switches?.pick_n_drop?.pause_message ??
            operations.module_switches.pick_n_drop.pause_message,
        },
        vehicle_bookings: {
          enabled:
            selectedHub.module_switches?.vehicle_bookings?.enabled ??
            operations.module_switches.vehicle_bookings.enabled,
          pause_message:
            selectedHub.module_switches?.vehicle_bookings?.pause_message ??
            operations.module_switches.vehicle_bookings.pause_message,
        },
        print_orders: {
          enabled:
            selectedHub.module_switches?.print_orders?.enabled ??
            operations.module_switches.print_orders.enabled,
          pause_message:
            selectedHub.module_switches?.print_orders?.pause_message ??
            operations.module_switches.print_orders.pause_message,
        },
        booking_venues: {
          enabled:
            selectedHub.module_switches?.booking_venues?.enabled ??
            operations.module_switches.booking_venues.enabled,
          pause_message:
            selectedHub.module_switches?.booking_venues?.pause_message ??
            operations.module_switches.booking_venues.pause_message,
        },
        hotel_stays: {
          enabled:
            selectedHub.module_switches?.hotel_stays?.enabled ??
            operations.module_switches.hotel_stays.enabled,
          pause_message:
            selectedHub.module_switches?.hotel_stays?.pause_message ??
            operations.module_switches.hotel_stays.pause_message,
        },
        shop_orders: {
          enabled:
            selectedHub.module_switches?.shop_orders?.enabled ??
            operations.module_switches.shop_orders.enabled,
          pause_message:
            selectedHub.module_switches?.shop_orders?.pause_message ??
            operations.module_switches.shop_orders.pause_message,
        },
        food_orders: {
          enabled:
            selectedHub.module_switches?.food_orders?.enabled ??
            operations.module_switches.food_orders.enabled,
          pause_message:
            selectedHub.module_switches?.food_orders?.pause_message ??
            operations.module_switches.food_orders.pause_message,
        },
        real_estate: {
          enabled:
            selectedHub.module_switches?.real_estate?.enabled ??
            operations.module_switches.real_estate.enabled,
          pause_message:
            selectedHub.module_switches?.real_estate?.pause_message ??
            operations.module_switches.real_estate.pause_message,
        },
      });

      setOfficeContactDraft({
        address:
          selectedHub.office_contact?.address ||
          `${selectedHub.name} Branch Office, ${selectedHub.state}`,
        phone: selectedHub.office_contact?.phone || globalOffice.phone || '',
        whatsapp:
          selectedHub.office_contact?.whatsapp || globalOffice.whatsapp || '',
        email: selectedHub.office_contact?.email || globalOffice.email || '',
        operating_hours:
          selectedHub.office_contact?.operating_hours ||
          globalOffice.operating_hours ||
          'Mon–Sat, 8:00 AM – 8:00 PM',
      });
    });
  }, [selectedHub, operations.module_switches, globalOffice]);

  // Lightweight KPI & Sidebar Badge Counts scoped to selectedHub.id
  const [pendingListingsCount, setPendingListingsCount] = useState<number>(0);
  const [publishedBusinessesCount, setPublishedBusinessesCount] =
    useState<number>(0);
  const [pendingBusinessClaimsCount, setPendingBusinessClaimsCount] =
    useState<number>(0);
  const [hubPendingApplicationsCount, setHubPendingApplicationsCount] =
    useState<number>(0);
  const [liveBulletinsCount, setLiveBulletinsCount] = useState<number>(0);
  const [openReportsCount, setOpenReportsCount] = useState<number>(0);
  const [pendingLocalitiesCount, setPendingLocalitiesCount] =
    useState<number>(0);
  const [activePndOrdersCount, setActivePndOrdersCount] = useState<number>(0);
  const [activeOnlineDriversCount, setActiveOnlineDriversCount] =
    useState<number>(0);
  const [hubActivePrintOrdersCount, setHubActivePrintOrdersCount] =
    useState<number>(0);
  const [activeBookingsCount, setActiveBookingsCount] = useState<number>(0);
  const [pendingPaymentProofsCount, setPendingPaymentProofsCount] =
    useState<number>(0);
  const [pendingCivicCorrectionsCount, setPendingCivicCorrectionsCount] =
    useState<number>(0);

  // Load Hub-Scoped Summary Counts whenever selectedHub.id changes
  const loadHubWorkspaceData = useCallback(async () => {
    const hubId = activeSelectedHubId;
    if (!hubId || !isRealHubUuid(hubId) || !isSupabaseConfigured()) {
      return;
    }

    setIsLoadingData(true);
    try {
      const [
        listingsRes,
        localitiesRes,
        driversRes,
        ordersRes,
        bookingsRes,
        bulletinsRes,
        claimsCountRes,
        partnerAppsCountRes,
        issueReportsCountRes,
        intentsRes,
        activePrintCountRes,
        civicCorrectionsCountRes,
      ] = await Promise.all([
        Promise.resolve(
          supabase
            .from('listings')
            .select('id, status')
            .eq('hub_id', hubId)
            .limit(400)
        ).catch(() => ({ data: [] })),
        Promise.resolve(
          supabase
            .from('hub_localities')
            .select('id, status')
            .eq('hub_id', hubId)
        ).catch(() => ({ data: [] })),
        Promise.resolve(
          supabase
            .from('drivers')
            .select('id, is_online')
            .eq('hub_id', hubId)
        ).catch(() => ({ data: [] })),
        Promise.resolve(
          supabase
            .from('delivery_orders')
            .select('id, status')
            .eq('hub_id', hubId)
            .limit(120)
        ).catch(() => ({ data: [] })),
        Promise.resolve(
          supabase
            .from('vehicle_bookings')
            .select('id, status')
            .eq('hub_id', hubId)
            .limit(120)
        ).catch(() => ({ data: [] })),
        Promise.resolve(
          supabase
            .from('bulletins')
            .select('id, status')
            .eq('hub_id', hubId)
            .limit(200)
        ).catch(() => ({ data: [] })),
        Promise.resolve(
          supabase
            .from('listing_claim_requests')
            .select('id', { count: 'exact', head: true })
            .eq('hub_id', hubId)
            .eq('status', 'pending')
        ).catch(() => ({ count: 0 })),
        Promise.resolve(
          supabase
            .from('partner_applications')
            .select('id', { count: 'exact', head: true })
            .eq('hub_id', hubId)
            // v40-SIM1: 'pending' is not a valid status (check constraint) — the card always read 0.
            .in('status', ['submitted', 'under_review'])
        ).catch(() => ({ count: 0 })),
        Promise.resolve(
          supabase
            .from('listing_issue_reports')
            .select('id', { count: 'exact', head: true })
            .eq('hub_id', hubId)
            .in('status', ['open', 'pending'])
        ).catch(() => ({ count: 0 })),
        Promise.resolve(
          supabase
            .from('payment_intents')
            .select('id, status')
            .eq('hub_id', hubId)
            .limit(150)
        ).catch(() => ({ data: [] })),
        Promise.resolve(
          supabase
            .from('print_orders')
            .select('id', { count: 'exact', head: true })
            .eq('hub_id', hubId)
            .in('fulfillment_status', [
              'confirmed',
              'printing',
              'ready_for_pickup',
            ])
        ).catch(() => ({ count: 0 })),
        Promise.resolve(
          supabase
            .from('civic_correction_reports')
            .select('id', { count: 'exact', head: true })
            .eq('hub_id', hubId)
            .eq('status', 'pending')
        ).catch(() => ({ count: 0 })),
      ]);

      const listingsData = Array.isArray(listingsRes.data)
        ? (listingsRes.data as Array<{ id: string; status?: string }>)
        : [];
      setPendingListingsCount(
        listingsData.filter(
          (l) =>
            l.status === 'pending' ||
            l.status === 'pending_review' ||
            l.status === 'pending_verification' ||
            l.status === 'draft'
        ).length
      );
      setPublishedBusinessesCount(
        listingsData.filter((l) => l.status === 'published').length
      );

      const localitiesData = Array.isArray(localitiesRes.data)
        ? (localitiesRes.data as Array<{ id: string; status?: string }>)
        : [];
      setPendingLocalitiesCount(
        localitiesData.filter((l) => l.status === 'pending').length
      );

      const driversData = Array.isArray(driversRes.data)
        ? (driversRes.data as Array<{ id: string; is_online?: boolean }>)
        : [];
      setActiveOnlineDriversCount(
        driversData.filter((d) => Boolean(d.is_online)).length
      );

      const ordersData = Array.isArray(ordersRes.data)
        ? (ordersRes.data as Array<{ id: string; status?: string }>)
        : [];
      setActivePndOrdersCount(
        ordersData.filter(
          (o) =>
            !['completed', 'delivered', 'cancelled', 'refunded'].includes(
              String(o.status || '')
            )
        ).length
      );

      const bookingsData = Array.isArray(bookingsRes.data)
        ? (bookingsRes.data as Array<{ id: string; status?: string }>)
        : [];
      setActiveBookingsCount(bookingsData.length);

      const hubBulletinsList = Array.isArray(bulletinsRes.data)
        ? (bulletinsRes.data as Array<{ id: string; status?: string }>)
        : [];
      setLiveBulletinsCount(
        hubBulletinsList.filter(
          (b) => b.status === 'published' || b.status === 'active'
        ).length
      );

      const hubBulletinIds = hubBulletinsList.map((b) => b.id).filter(Boolean);
      let openBulletinReportsCount = 0;
      if (hubBulletinIds.length > 0) {
        const reportsRes = await Promise.resolve(
          supabase
            .from('bulletin_reports')
            .select('id, status')
            .in('bulletin_id', hubBulletinIds)
        ).catch(() => ({ data: [] }));
        if (Array.isArray(reportsRes.data)) {
          openBulletinReportsCount = (
            reportsRes.data as Array<{ status?: string }>
          ).filter(
            (r) => r.status === 'open' || r.status === 'pending'
          ).length;
        }
      }

      const openIssueReports = Number(
        (issueReportsCountRes as { count?: number | null })?.count || 0
      );
      setOpenReportsCount(openBulletinReportsCount + openIssueReports);

      setPendingBusinessClaimsCount(
        Number((claimsCountRes as { count?: number | null })?.count || 0)
      );
      setHubPendingApplicationsCount(
        Number((partnerAppsCountRes as { count?: number | null })?.count || 0)
      );

      const intentsData = Array.isArray(intentsRes.data)
        ? (intentsRes.data as Array<{ id: string; status?: string }>)
        : [];
      setPendingPaymentProofsCount(
        intentsData.filter(
          (p) =>
            p.status === 'pending_manual' || p.status === 'awaiting_payment'
        ).length
      );

      setHubActivePrintOrdersCount(
        Number((activePrintCountRes as { count?: number | null })?.count || 0)
      );
      setPendingCivicCorrectionsCount(
        Number(
          (civicCorrectionsCountRes as { count?: number | null })?.count || 0
        )
      );
    } finally {
      setIsLoadingData(false);
    }
  }, [activeSelectedHubId]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) {
        void loadHubWorkspaceData();
      }
    });
    return () => {
      active = false;
    };
  }, [loadHubWorkspaceData]);

  // Switch active branch hub in Hub Manager Workspace
  const handleSelectBranchHub = (hub: ServiceHubRecord) => {
    setSelectedHubId(hub.id);
    void switchHub(hub.slug);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem('psl_preview_hub_slug', hub.slug);
      } catch {
        // ignore storage errors
      }
    }
    toast.info(`Switched Hub Manager console to ${hub.name} (${hub.state}).`);
  };

  // Navigate to section + optional sub-tab hint from Needs Attention cards
  const handleNavigateSection = useCallback(
    (sectionId: HubManagerSectionId, subTabHint?: string) => {
      if (sectionId === 'listings') {
        setListingsInitialSubTab(
          subTabHint === 'claims' ? 'claims' : 'listings'
        );
      } else if (sectionId === 'bulletins') {
        if (
          subTabHint === 'listing_issues' ||
          subTabHint === 'bulletin_review_reports' ||
          subTabHint === 'hub_bulletins'
        ) {
          setBulletinsInitialSubTab(subTabHint);
        }
      }
      setActiveSection(sectionId);
    },
    []
  );

  // Save Hub Module Switches & Local Branch Contact
  const handleSaveHubModuleSwitches = async () => {
    if (!selectedHub?.id) return;
    setIsSavingSwitches(true);
    setStatus(
      'saving',
      `Updating ${selectedHub.name} local service switches...`
    );
    try {
      if (isSupabaseConfigured()) {
        const { error } = await guardWrite(
          supabase
            .from('service_hubs')
            .update({
              module_switches: moduleSwitchesDraft,
              updated_at: new Date().toISOString(),
            })
            .eq('id', selectedHub.id)
            .select(),
          'Service hubs'
        );
        if (error) throw new Error(error.message);
      }
      await refreshConfig(true, selectedHub.slug);
      setStatus('success');
      toast.success(
        `Saved local service switches for ${selectedHub.name}. Other hubs stay unaffected.`
      );
    } catch (err) {
      setStatus('error');
      toast.error(
        err instanceof Error
          ? err.message
          : 'Failed to update hub service switches.'
      );
    } finally {
      setIsSavingSwitches(false);
    }
  };

  const handleSaveHubOfficeContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedHub?.id) return;
    setIsSavingContact(true);
    setStatus('saving');
    try {
      const cleanedContact: Partial<OfficeAndContactConfig> = {
        address: (officeContactDraft.address || '').trim(),
        phone: (officeContactDraft.phone || '').trim(),
        whatsapp: (officeContactDraft.whatsapp || '').trim(),
        email: (officeContactDraft.email || '').trim(),
        operating_hours: (officeContactDraft.operating_hours || '').trim(),
      };
      if (isSupabaseConfigured()) {
        const { error } = await guardWrite(
          supabase
            .from('service_hubs')
            .update({
              office_contact: cleanedContact,
              updated_at: new Date().toISOString(),
            })
            .eq('id', selectedHub.id)
            .select(),
          'Service hubs'
        );
        if (error) throw new Error(error.message);
      }
      await refreshConfig(true, selectedHub.slug);
      setStatus('success');
      toast.success(
        `Updated local branch contact details for ${selectedHub.name}.`
      );
    } catch (err) {
      setStatus('error');
      toast.error(
        err instanceof Error
          ? err.message
          : 'Failed to update branch office contact.'
      );
    } finally {
      setIsSavingContact(false);
    }
  };

  const overviewMetrics = useMemo<HubOverviewMetrics>(
    () => ({
      pendingListingsCount,
      pendingPartnerKycCount: hubPendingApplicationsCount,
      pendingBusinessClaimsCount,
      openReportsCount,
      pendingCivicCorrectionsCount,
      pendingLocalitiesCount,
      activePndOrdersCount,
      publishedBusinessesCount,
      activeOnlineDriversCount,
      liveBulletinsCount,
      activePrintAndBookingOrdersCount:
        hubActivePrintOrdersCount + activeBookingsCount,
    }),
    [
      pendingListingsCount,
      hubPendingApplicationsCount,
      pendingBusinessClaimsCount,
      openReportsCount,
      pendingCivicCorrectionsCount,
      pendingLocalitiesCount,
      activePndOrdersCount,
      publishedBusinessesCount,
      activeOnlineDriversCount,
      liveBulletinsCount,
      hubActivePrintOrdersCount,
      activeBookingsCount,
    ]
  );

  // 4-Group, 8-Section Navigation Model for HubManagerNavShell
  const navGroups = useMemo<HubManagerNavGroup[]>(() => {
    const listingsAndClaimsBadge =
      pendingListingsCount + pendingBusinessClaimsCount;
    const verticalsBadge = hubActivePrintOrdersCount + activeBookingsCount;

    return [
      {
        id: 'overview-group',
        label: 'Overview',
        shortLabel: 'Overview',
        icon: Building2,
        items: [
          {
            id: 'overview',
            label: 'Hub Overview & Switches',
            shortLabel: 'Overview',
            icon: Building2,
          },
        ],
      },
      {
        id: 'moderation-group',
        label: 'Moderation',
        shortLabel: 'Moderation',
        icon: ShieldCheck,
        items: [
          {
            id: 'listings',
            label: 'Listings & Claims',
            shortLabel: 'Listings & Claims',
            icon: Store,
            badge:
              listingsAndClaimsBadge > 0 ? listingsAndClaimsBadge : undefined,
          },
          {
            id: 'partners',
            label: 'Partner KYC',
            shortLabel: 'Partner KYC',
            icon: UserCheck,
            badge:
              hubPendingApplicationsCount > 0
                ? hubPendingApplicationsCount
                : undefined,
          },
          {
            id: 'bulletins',
            label: 'Bulletins & Reports',
            shortLabel: 'Bulletins & Reports',
            icon: Megaphone,
            badge: openReportsCount > 0 ? openReportsCount : undefined,
          },
          {
            id: 'civic',
            label: 'Public, Govt & Schools',
            shortLabel: 'Public & Govt',
            icon: Landmark,
            badge:
              pendingCivicCorrectionsCount > 0
                ? pendingCivicCorrectionsCount
                : undefined,
          },
        ],
      },
      {
        id: 'operations-group',
        label: 'Operations',
        shortLabel: 'Operations',
        icon: Truck,
        items: [
          {
            id: 'pnd_fleet',
            label: 'Pick N Drop & Fleet',
            shortLabel: 'Pick N Drop & Fleet',
            icon: Truck,
            badge: activePndOrdersCount > 0 ? activePndOrdersCount : undefined,
          },
          {
            id: 'verticals',
            label: 'Verticals Desk',
            shortLabel: 'Verticals Desk',
            icon: Layers,
            badge: verticalsBadge > 0 ? verticalsBadge : undefined,
          },
        ],
      },
      {
        id: 'setup-finance-group',
        label: 'Hub Setup & Finance',
        shortLabel: 'Setup & Finance',
        icon: MapPin,
        items: [
          {
            id: 'localities',
            label: 'Localities & Suggestions',
            shortLabel: 'Localities',
            icon: MapPin,
            badge:
              pendingLocalitiesCount > 0 ? pendingLocalitiesCount : undefined,
          },
          {
            id: 'payments',
            label: 'Hub Payments',
            shortLabel: 'Hub Payments',
            icon: CreditCard,
            badge:
              pendingPaymentProofsCount > 0
                ? pendingPaymentProofsCount
                : undefined,
          },
        ],
      },
    ];
  }, [
    pendingListingsCount,
    pendingBusinessClaimsCount,
    hubPendingApplicationsCount,
    openReportsCount,
    pendingCivicCorrectionsCount,
    activePndOrdersCount,
    hubActivePrintOrdersCount,
    activeBookingsCount,
    pendingLocalitiesCount,
    pendingPaymentProofsCount,
  ]);

  const canSwitchHub = accessibleHubs.length > 1 || isSuperOrAdmin;

  const headerActionsSlot = (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => void loadHubWorkspaceData()}
        disabled={isLoadingData}
        data-testid="hub-manager-refresh-btn"
        className="inline-flex h-11 min-w-[44px] justify-center lg:h-8 lg:min-w-0 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors cursor-pointer disabled:opacity-50"
      >
        <RefreshCw
          className={`h-3.5 w-3.5 ${isLoadingData ? 'animate-spin' : ''}`}
        />
        <span className="hidden sm:inline">Refresh</span>
      </button>
      <Link
        href={`/explore?hub=${selectedHub?.slug || 'churachandpur'}`}
        className="inline-flex h-11 min-w-[44px] justify-center lg:h-8 lg:min-w-0 items-center gap-1.5 rounded-lg bg-[var(--btn-primary-bg)] px-2.5 text-xs font-bold text-[var(--btn-primary-fg)] shadow-xs hover:opacity-95 transition-opacity"
      >
        <ExternalLink className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">View Hub Map</span>
      </Link>
    </div>
  );

  return (
    <div
      data-testid="hub-manager-workspace"
      data-selected-hub-slug={selectedHub?.slug || 'churachandpur'}
      className="w-full min-w-0 max-w-full overflow-x-hidden text-[var(--ps-text)]"
    >
      <HubManagerNavShell
        groups={navGroups}
        activeId={activeSection}
        onSelect={(id) => setActiveSection(id)}
        selectedHub={selectedHub}
        accessibleHubs={accessibleHubs}
        onSelectHub={handleSelectBranchHub}
        canSwitchHub={canSwitchHub}
        isPreviewMode={isPreviewMode}
        headerActionsSlot={headerActionsSlot}
      >
        {/* Top Context Strip (Desktop lg+) */}
        <div
          data-testid="hub-manager-sticky-header"
          className="hidden lg:flex items-center justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-2.5 shadow-2xs"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-theme-primary text-theme-primary-foreground">
              <Building2 className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h1 className="text-sm font-bold tracking-tight text-[var(--ps-text)] truncate">
                  {selectedHub?.name || 'Churachandpur'} Hub Manager Console
                </h1>
                <span className="inline-flex items-center gap-1 rounded-md bg-theme-primary/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-theme-primary">
                  <MapPin className="h-2.5 w-2.5" />
                  {selectedHub?.state || 'Manipur'}
                </span>
                <DeskScannerButton label="Scan pass" testId="hub-scan-btn" className="!min-h-[44px]" />
                {isPreviewMode && (
                  <span
                    data-testid="hub-manager-preview-badge"
                    className="inline-flex items-center gap-1 rounded-md bg-purple-600/15 px-2 py-0.5 text-[10px] font-bold text-purple-700 dark:text-purple-300"
                  >
                    <Eye className="h-2.5 w-2.5" />
                    Super-Admin Preview
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                Strictly scoped to {selectedHub?.name} · Regional moderation,
                local service switches, fleet dispatch &amp; locality pool.
              </p>
            </div>
          </div>

          {headerActionsSlot}
        </div>

        {/* SECTION 1: HUB OVERVIEW & LOCAL SWITCHES */}
        {activeSection === 'overview' && selectedHub && (
          <HubOverviewPanel
            selectedHub={selectedHub}
            metrics={overviewMetrics}
            canConfirmManualPayments={canConfirmManualPayments}
            moduleSwitchesDraft={moduleSwitchesDraft}
            onChangeModuleSwitchesDraft={setModuleSwitchesDraft}
            onSaveModuleSwitches={handleSaveHubModuleSwitches}
            isSavingSwitches={isSavingSwitches}
            officeContactDraft={officeContactDraft}
            onChangeOfficeContactDraft={setOfficeContactDraft}
            onSaveOfficeContact={handleSaveHubOfficeContact}
            isSavingContact={isSavingContact}
            onNavigateSection={handleNavigateSection}
          />
        )}

        {/* SECTION 2: LISTINGS & OWNERSHIP CLAIMS */}
        {activeSection === 'listings' && selectedHub && (
          <HubListingsAndClaimsPanel
            selectedHub={selectedHub}
            initialSubTab={listingsInitialSubTab}
            onOpenListingOnMap={onOpenListingOnMap}
            onCountsChange={({ pendingListings, pendingClaims }) => {
              setPendingListingsCount(pendingListings);
              setPendingBusinessClaimsCount(pendingClaims);
            }}
            onDataChanged={() => void loadHubWorkspaceData()}
          />
        )}

        {/* SECTION 3: PARTNER KYC */}
        {activeSection === 'partners' && selectedHub && (
          <HubPartnerKycPanel
            selectedHub={selectedHub}
            hubs={hubs}
            isVerifiedSuperAdmin={actualRole === 'super_admin'}
            onPendingCountChange={setHubPendingApplicationsCount}
            onNotice={setBannerNotice}
          />
        )}

        {/* SECTION 4: BULLETINS & REPORTS */}
        {activeSection === 'bulletins' && selectedHub && (
          <HubBulletinsAndReportsPanel
            selectedHub={selectedHub}
            initialSubTab={bulletinsInitialSubTab}
            onCountsChange={({ liveBulletins, openReports }) => {
              setLiveBulletinsCount(liveBulletins);
              setOpenReportsCount(openReports);
            }}
            onDataChanged={() => void loadHubWorkspaceData()}
          />
        )}

        {/* SECTION 4B: PUBLIC, GOVT & SCHOOLS DIRECTORY */}
        {activeSection === 'civic' && selectedHub && (
          <CivicDirectoryManager
            hubId={selectedHub.id}
            hubs={[selectedHub]}
            isSuperAdmin={false}
            onPendingReportsCountChange={setPendingCivicCorrectionsCount}
            onNotice={setBannerNotice}
          />
        )}

        {/* SECTION 5: PICK N DROP & FLEET */}
        {activeSection === 'pnd_fleet' && selectedHub && (
          <HubPickNDropFleetPanel
            selectedHub={selectedHub}
            canEditRates={canEditHubRates}
            isSuperAdmin={actualRole === 'super_admin'}
            currentUserId={authUser?.id || null}
            onActiveOrdersCountChange={setActivePndOrdersCount}
            onOnlineDriversCountChange={setActiveOnlineDriversCount}
            onDataChanged={() => void loadHubWorkspaceData()}
          />
        )}

        {/* SECTION 6: VERTICALS DESK */}
        {activeSection === 'verticals' && selectedHub && (
          <HubVerticalsDeskPanel
            selectedHub={selectedHub}
            onActivePrintCountChange={setHubActivePrintOrdersCount}
          />
        )}

        {/* SECTION 7: LOCALITIES & SUGGESTIONS */}
        {activeSection === 'localities' && selectedHub && (
          <HubLocalitiesPanel
            selectedHub={selectedHub}
            currentUserId={authUser?.id || null}
            onPendingLocalitiesCountChange={setPendingLocalitiesCount}
            onDataChanged={() => void loadHubWorkspaceData()}
          />
        )}

        {/* SECTION 8: HUB PAYMENTS */}
        {activeSection === 'payments' && selectedHub && (
          <HubPaymentsPanel
            selectedHub={selectedHub}
            canConfirmManualPayments={canConfirmManualPayments}
            isSuperAdmin={actualRole === 'super_admin'}
            onCountsChange={({ pendingProofsCount }) =>
              setPendingPaymentProofsCount(pendingProofsCount)
            }
            onDataChanged={() => void loadHubWorkspaceData()}
          />
        )}
      </HubManagerNavShell>
    </div>
  );
}
