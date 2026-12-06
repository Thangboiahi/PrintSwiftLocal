'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from 'react';
import { setAppStatus } from '@/lib/hooks/useAppStatus';
import { useAuth } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';
import { emitBookmarkChange } from '@/lib/events';

export type SavedItemType =
  | 'listing'
  | 'property'
  | 'product'
  | 'dish'
  | 'bulletin'
  | 'vehicle';
export type CanonicalSavedItemType =
  | 'listing'
  | 'product'
  | 'bulletin'
  | 'vehicle';
export type FollowTargetType = 'shop_listing' | 'author';
export type InterestType = 'category' | 'locality' | 'tag';

export const MAX_FAVORITE_LOCALITIES = 3;

export interface SavedItemRecord {
  id: string;
  user_id?: string;
  item_type: SavedItemType;
  item_id: string;
  created_at: string;
}

export interface UserFollowRecord {
  id: string;
  follower_id?: string;
  target_type: FollowTargetType;
  target_id: string;
  created_at: string;
}

export interface UserInterestRecord {
  id: string;
  user_id?: string;
  interest_type: InterestType;
  interest_value: string;
  created_at: string;
}

export const DEFAULT_CHURACHANDPUR_INTEREST_SUGGESTIONS: Array<{
  type: InterestType;
  value: string;
  label: string;
}> = [
  { type: 'category', value: 'Printing & Signage', label: 'Printing & Signage' },
  { type: 'category', value: 'Bakery & Food', label: 'Bakery & Food' },
  { type: 'category', value: 'Real Estate', label: 'Real Estate' },
  {
    type: 'category',
    value: 'Hardware & Construction',
    label: 'Hardware & Construction',
  },
  { type: 'category', value: 'Handloom & Apparel', label: 'Handloom & Apparel' },
  {
    type: 'category',
    value: 'Electronics & Solar',
    label: 'Electronics & Solar',
  },
  {
    type: 'category',
    value: 'Sports & Recreation',
    label: 'Sports & Recreation',
  },
  {
    type: 'category',
    value: 'Jobs & Announcements',
    label: 'Jobs & Announcements',
  },
  { type: 'locality', value: 'New Lamka', label: 'New Lamka' },
  { type: 'locality', value: 'Rengkai', label: 'Rengkai' },
  { type: 'locality', value: 'Hiangtam Lamka', label: 'Hiangtam Lamka' },
  { type: 'locality', value: 'Tuibong', label: 'Tuibong' },
  { type: 'locality', value: 'Zoveng', label: 'Zoveng' },
  { type: 'locality', value: 'Bungmual', label: 'Bungmual' },
  { type: 'tag', value: 'Fast Delivery', label: 'Fast Delivery' },
  { type: 'tag', value: 'Urgent Print', label: 'Urgent Print' },
];

const STORAGE_KEY_SAVED_INTERESTS = 'printswift_saved_interests_v1';
const STORAGE_KEY_GUEST_QUEUE = 'printswift_guest_saved_queue_v1';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(val: string): boolean {
  return UUID_REGEX.test(val.trim());
}

/**
 * Normalizes 'property' -> 'listing' and 'dish' -> 'product' so rows satisfy
 * both legacy ('listing','product','bulletin','vehicle') and widened DB constraints.
 */
export function normalizeSavedItemType(
  itemType: SavedItemType
): CanonicalSavedItemType {
  if (itemType === 'property') return 'listing';
  if (itemType === 'dish') return 'product';
  return itemType;
}

export function isMatchingSavedItemType(
  recordType: SavedItemType,
  queryType: SavedItemType
): boolean {
  return (
    normalizeSavedItemType(recordType) === normalizeSavedItemType(queryType)
  );
}

interface LocalPersistedPayload {
  savedItems: SavedItemRecord[];
  follows: UserFollowRecord[];
  interests: UserInterestRecord[];
}

function readJsonPayload(storageKey: string): LocalPersistedPayload {
  if (typeof window === 'undefined') {
    return { savedItems: [], follows: [], interests: [] };
  }
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return { savedItems: [], follows: [], interests: [] };
    const parsed = JSON.parse(raw) as Partial<LocalPersistedPayload>;
    return {
      savedItems: Array.isArray(parsed.savedItems) ? parsed.savedItems : [],
      follows: Array.isArray(parsed.follows) ? parsed.follows : [],
      interests: Array.isArray(parsed.interests) ? parsed.interests : [],
    };
  } catch {
    return { savedItems: [], follows: [], interests: [] };
  }
}

function writeJsonPayload(
  storageKey: string,
  payload: LocalPersistedPayload
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

function readLocalPayload(): LocalPersistedPayload {
  return readJsonPayload(STORAGE_KEY_SAVED_INTERESTS);
}

function writeLocalPayload(payload: LocalPersistedPayload): void {
  writeJsonPayload(STORAGE_KEY_SAVED_INTERESTS, payload);
}

function readGuestQueuePayload(): LocalPersistedPayload {
  return readJsonPayload(STORAGE_KEY_GUEST_QUEUE);
}

function writeGuestQueuePayload(payload: LocalPersistedPayload): void {
  writeJsonPayload(STORAGE_KEY_GUEST_QUEUE, payload);
}

function clearGuestQueuePayload(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(STORAGE_KEY_GUEST_QUEUE);
  } catch {
    // Ignore
  }
}

interface SavedInterestsStoreSnapshot {
  hydratedScope: string | null;
  isLoading: boolean;
  savedItems: SavedItemRecord[];
  follows: UserFollowRecord[];
  interests: UserInterestRecord[];
}

const INITIAL_STORE_SNAPSHOT: SavedInterestsStoreSnapshot = Object.freeze({
  hydratedScope: null,
  isLoading: false,
  savedItems: [],
  follows: [],
  interests: [],
});

let storeSnapshot: SavedInterestsStoreSnapshot = INITIAL_STORE_SNAPSHOT;
const storeListeners = new Set<() => void>();

function subscribeToStore(listener: () => void): () => void {
  storeListeners.add(listener);
  return () => {
    storeListeners.delete(listener);
  };
}

function getStoreSnapshot(): SavedInterestsStoreSnapshot {
  return storeSnapshot;
}

function getServerStoreSnapshot(): SavedInterestsStoreSnapshot {
  return INITIAL_STORE_SNAPSHOT;
}

function setStoreState(partial: Partial<SavedInterestsStoreSnapshot>): void {
  storeSnapshot = {
    ...storeSnapshot,
    ...partial,
  };
  storeListeners.forEach((listener) => listener());
}

function notifyBookmarkBus(): void {
  emitBookmarkChange();
  emitBadgesRefresh('saved_items_updated');
}

async function hydrateForScope(
  authUserId: string | null,
  force = false
): Promise<void> {
  const scopeKey = authUserId ? `user:${authUserId}` : 'guest';
  const prevScope = storeSnapshot.hydratedScope;
  if (!force && prevScope === scopeKey) {
    return;
  }

  setStoreState({ isLoading: true, hydratedScope: scopeKey });

  const local = readLocalPayload();
  const guestQueue = readGuestQueuePayload();

  if (!authUserId || !isSupabaseConfigured()) {
    const combinedSavedMap = new Map<string, SavedItemRecord>();
    for (const item of [...local.savedItems, ...guestQueue.savedItems]) {
      const canonical = normalizeSavedItemType(item.item_type);
      combinedSavedMap.set(`${canonical}:${item.item_id}`, {
        ...item,
        item_type: canonical,
      });
    }
    const combinedFollowsMap = new Map<string, UserFollowRecord>();
    for (const f of [...local.follows, ...guestQueue.follows]) {
      combinedFollowsMap.set(`${f.target_type}:${f.target_id}`, f);
    }
    const combinedInterestsMap = new Map<string, UserInterestRecord>();
    for (const i of [...local.interests, ...guestQueue.interests]) {
      combinedInterestsMap.set(
        `${i.interest_type}:${i.interest_value.toLowerCase()}`,
        i
      );
    }

    const nextSaved = Array.from(combinedSavedMap.values());
    const nextFollows = Array.from(combinedFollowsMap.values());
    const nextInterests = Array.from(combinedInterestsMap.values());

    writeLocalPayload({
      savedItems: nextSaved,
      follows: nextFollows,
      interests: nextInterests,
    });
    writeGuestQueuePayload({
      savedItems: nextSaved,
      follows: nextFollows,
      interests: nextInterests,
    });
    notifyBookmarkBus();
    setStoreState({
      savedItems: nextSaved,
      follows: nextFollows,
      interests: nextInterests,
      isLoading: false,
    });
    return;
  }

  try {
    // Phase I-1: Check for pending guest items to auto-merge into authUserId's account
    const wasGuestScope = prevScope === 'guest' || prevScope === null;
    const pendingGuestSavedMap = new Map<string, SavedItemRecord>();
    for (const item of [
      ...guestQueue.savedItems,
      ...(wasGuestScope
        ? local.savedItems.filter(
            (s) => !s.user_id || s.id.startsWith('local:')
          )
        : []),
    ]) {
      const canonical = normalizeSavedItemType(item.item_type);
      if (item.item_id && isUuid(item.item_id)) {
        pendingGuestSavedMap.set(`${canonical}:${item.item_id}`, {
          ...item,
          item_type: canonical,
        });
      }
    }

    const pendingGuestFollowsMap = new Map<string, UserFollowRecord>();
    for (const f of [
      ...guestQueue.follows,
      ...(wasGuestScope
        ? local.follows.filter(
            (fl) => !fl.follower_id || fl.id.startsWith('local:')
          )
        : []),
    ]) {
      if (f.target_id && isUuid(f.target_id)) {
        pendingGuestFollowsMap.set(`${f.target_type}:${f.target_id}`, f);
      }
    }

    const pendingGuestInterestsMap = new Map<string, UserInterestRecord>();
    for (const i of [
      ...guestQueue.interests,
      ...(wasGuestScope
        ? local.interests.filter(
            (it) => !it.user_id || it.id.startsWith('local:')
          )
        : []),
    ]) {
      if (i.interest_value?.trim()) {
        pendingGuestInterestsMap.set(
          `${i.interest_type}:${i.interest_value.trim().toLowerCase()}`,
          i
        );
      }
    }

    const [savedRes, followsRes, interestsRes] = await Promise.all([
      supabase
        .from('user_saved_items')
        .select('id, user_id, item_type, item_id, created_at')
        .eq('user_id', authUserId)
        .order('created_at', { ascending: false }),
      supabase
        .from('user_follows')
        .select('id, follower_id, target_type, target_id, created_at')
        .eq('follower_id', authUserId)
        .order('created_at', { ascending: false }),
      supabase
        .from('user_interests')
        .select('id, user_id, interest_type, interest_value, created_at')
        .eq('user_id', authUserId)
        .order('created_at', { ascending: false }),
    ]);

    let savedItems: SavedItemRecord[] = !savedRes.error
      ? ((savedRes.data || []) as SavedItemRecord[]).map((r) => ({
          ...r,
          item_type: normalizeSavedItemType(r.item_type),
        }))
      : local.savedItems;
    let follows: UserFollowRecord[] = !followsRes.error
      ? ((followsRes.data || []) as UserFollowRecord[])
      : local.follows;
    let interests: UserInterestRecord[] = !interestsRes.error
      ? ((interestsRes.data || []) as UserInterestRecord[])
      : local.interests;

    // Auto-merge pending guest saves/follows/interests into Supabase for signed-in user
    let newlyMergedSavedCount = 0;
    const existingSavedKeys = new Set(
      savedItems.map(
        (s) => `${normalizeSavedItemType(s.item_type)}:${s.item_id}`
      )
    );
    const guestSavesToUpsert = Array.from(
      pendingGuestSavedMap.values()
    ).filter(
      (g) =>
        !existingSavedKeys.has(
          `${normalizeSavedItemType(g.item_type)}:${g.item_id}`
        )
    );

    if (guestSavesToUpsert.length > 0 && !savedRes.error) {
      const rowsToUpsert = guestSavesToUpsert.map((g) => ({
        user_id: authUserId,
        item_type: normalizeSavedItemType(g.item_type),
        item_id: g.item_id,
      }));
      const { data: upsertedSaved, error: upsertSavedErr } = await supabase
        .from('user_saved_items')
        .upsert(rowsToUpsert, {
          onConflict: 'user_id,item_type,item_id',
        })
        .select('id, user_id, item_type, item_id, created_at');

      if (!upsertSavedErr && Array.isArray(upsertedSaved)) {
        newlyMergedSavedCount = upsertedSaved.length;
        const mergedMap = new Map<string, SavedItemRecord>();
        for (const row of [
          ...(upsertedSaved as SavedItemRecord[]),
          ...savedItems,
        ]) {
          const canonical = normalizeSavedItemType(row.item_type);
          const k = `${canonical}:${row.item_id}`;
          if (!mergedMap.has(k)) {
            mergedMap.set(k, { ...row, item_type: canonical });
          }
        }
        savedItems = Array.from(mergedMap.values());
      }
    }

    const existingFollowKeys = new Set(
      follows.map((f) => `${f.target_type}:${f.target_id}`)
    );
    const guestFollowsToUpsert = Array.from(
      pendingGuestFollowsMap.values()
    ).filter(
      (f) => !existingFollowKeys.has(`${f.target_type}:${f.target_id}`)
    );

    if (guestFollowsToUpsert.length > 0 && !followsRes.error) {
      const followRows = guestFollowsToUpsert.map((f) => ({
        follower_id: authUserId,
        target_type: f.target_type,
        target_id: f.target_id,
      }));
      const { data: upsertedFollows, error: upsertFollowErr } = await supabase
        .from('user_follows')
        .upsert(followRows, {
          onConflict: 'follower_id,target_type,target_id',
        })
        .select('id, follower_id, target_type, target_id, created_at');

      if (!upsertFollowErr && Array.isArray(upsertedFollows)) {
        const mergedFollowMap = new Map<string, UserFollowRecord>();
        for (const row of [
          ...(upsertedFollows as UserFollowRecord[]),
          ...follows,
        ]) {
          const k = `${row.target_type}:${row.target_id}`;
          if (!mergedFollowMap.has(k)) {
            mergedFollowMap.set(k, row);
          }
        }
        follows = Array.from(mergedFollowMap.values());
      }
    }

    const existingInterestKeys = new Set(
      interests.map(
        (i) => `${i.interest_type}:${i.interest_value.toLowerCase()}`
      )
    );
    const currentLocalityCount = interests.filter(
      (i) => i.interest_type === 'locality'
    ).length;
    let localityRoom = Math.max(
      0,
      MAX_FAVORITE_LOCALITIES - currentLocalityCount
    );
    const guestInterestsToUpsert = Array.from(
      pendingGuestInterestsMap.values()
    ).filter((i) => {
      const k = `${i.interest_type}:${i.interest_value.toLowerCase()}`;
      if (existingInterestKeys.has(k)) return false;
      if (i.interest_type === 'locality') {
        if (localityRoom <= 0) return false;
        localityRoom -= 1;
      }
      return true;
    });

    if (guestInterestsToUpsert.length > 0 && !interestsRes.error) {
      const interestRows = guestInterestsToUpsert.map((i) => ({
        user_id: authUserId,
        interest_type: i.interest_type,
        interest_value: i.interest_value.trim(),
      }));
      const { data: upsertedInterests, error: upsertInterestErr } =
        await supabase
          .from('user_interests')
          .upsert(interestRows, {
            onConflict: 'user_id,interest_type,interest_value',
          })
          .select('id, user_id, interest_type, interest_value, created_at');

      if (!upsertInterestErr && Array.isArray(upsertedInterests)) {
        const mergedInterestMap = new Map<string, UserInterestRecord>();
        for (const row of [
          ...(upsertedInterests as UserInterestRecord[]),
          ...interests,
        ]) {
          const k = `${row.interest_type}:${row.interest_value.toLowerCase()}`;
          if (!mergedInterestMap.has(k)) {
            mergedInterestMap.set(k, row);
          }
        }
        interests = Array.from(mergedInterestMap.values());
      }
    }

    // Clear guest queue after merge and emit subtle confirmation toast
    if (
      guestQueue.savedItems.length > 0 ||
      guestQueue.follows.length > 0 ||
      guestQueue.interests.length > 0 ||
      newlyMergedSavedCount > 0
    ) {
      clearGuestQueuePayload();
      if (newlyMergedSavedCount > 0) {
        setAppStatus(
          'success',
          `Synced ${newlyMergedSavedCount} saved item${newlyMergedSavedCount === 1 ? '' : 's'} to your account`
        );
      }
    }

    writeLocalPayload({ savedItems, follows, interests });
    notifyBookmarkBus();
    setStoreState({
      savedItems,
      follows,
      interests,
      isLoading: false,
    });
  } catch {
    notifyBookmarkBus();
    setStoreState({
      savedItems: local.savedItems,
      follows: local.follows,
      interests: local.interests,
      isLoading: false,
    });
  }
}

async function toggleSaveItem(
  authUserId: string | null,
  itemType: SavedItemType,
  itemId: string
): Promise<boolean> {
  const cleanId = itemId.trim();
  if (!cleanId) return false;
  const canonicalType = normalizeSavedItemType(itemType);

  const current = storeSnapshot.savedItems;
  const existing = current.find(
    (s) =>
      isMatchingSavedItemType(s.item_type, canonicalType) &&
      s.item_id === cleanId
  );
  const isRemoving = Boolean(existing);

  const optimisticNext = isRemoving
    ? current.filter(
        (s) =>
          !(
            isMatchingSavedItemType(s.item_type, canonicalType) &&
            s.item_id === cleanId
          )
      )
    : [
        {
          id: `local:${canonicalType}:${cleanId}`,
          user_id: authUserId || undefined,
          item_type: canonicalType,
          item_id: cleanId,
          created_at: new Date().toISOString(),
        },
        ...current,
      ];

  setStoreState({ savedItems: optimisticNext });
  const nextPayload = {
    savedItems: optimisticNext,
    follows: storeSnapshot.follows,
    interests: storeSnapshot.interests,
  };
  writeLocalPayload(nextPayload);
  if (!authUserId) {
    writeGuestQueuePayload(nextPayload);
  }
  notifyBookmarkBus();

  if (!authUserId || !isSupabaseConfigured() || !isUuid(cleanId)) {
    return !isRemoving;
  }

  try {
    if (isRemoving) {
      const typesToDelete =
        canonicalType === 'listing'
          ? ['listing', 'property']
          : canonicalType === 'product'
            ? ['product', 'dish']
            : [canonicalType];
      const { error } = await supabase
        .from('user_saved_items')
        .delete()
        .eq('user_id', authUserId)
        .in('item_type', typesToDelete)
        .eq('item_id', cleanId);
      if (error) throw error;
    } else {
      const { data, error } = await supabase
        .from('user_saved_items')
        .upsert(
          {
            user_id: authUserId,
            item_type: canonicalType,
            item_id: cleanId,
          },
          { onConflict: 'user_id,item_type,item_id' }
        )
        .select('id, user_id, item_type, item_id, created_at')
        .single();
      if (error) throw error;
      if (data) {
        const replaced = storeSnapshot.savedItems.map((s) =>
          isMatchingSavedItemType(s.item_type, canonicalType) &&
          s.item_id === cleanId
            ? {
                ...(data as SavedItemRecord),
                item_type: canonicalType,
              }
            : s
        );
        setStoreState({ savedItems: replaced });
        writeLocalPayload({
          savedItems: replaced,
          follows: storeSnapshot.follows,
          interests: storeSnapshot.interests,
        });
      }
    }
    return !isRemoving;
  } catch (err) {
    setStoreState({ savedItems: current });
    writeLocalPayload({
      savedItems: current,
      follows: storeSnapshot.follows,
      interests: storeSnapshot.interests,
    });
    notifyBookmarkBus();
    throw err;
  }
}

async function toggleFollowTarget(
  authUserId: string | null,
  targetType: FollowTargetType,
  targetId: string
): Promise<boolean> {
  const cleanId = targetId.trim();
  if (!cleanId) return false;

  const current = storeSnapshot.follows;
  const existing = current.find(
    (f) => f.target_type === targetType && f.target_id === cleanId
  );
  const isRemoving = Boolean(existing);

  const optimisticNext = isRemoving
    ? current.filter(
        (f) => !(f.target_type === targetType && f.target_id === cleanId)
      )
    : [
        {
          id: `local:follow:${targetType}:${cleanId}`,
          follower_id: authUserId || undefined,
          target_type: targetType,
          target_id: cleanId,
          created_at: new Date().toISOString(),
        },
        ...current,
      ];

  setStoreState({ follows: optimisticNext });
  const nextPayload = {
    savedItems: storeSnapshot.savedItems,
    follows: optimisticNext,
    interests: storeSnapshot.interests,
  };
  writeLocalPayload(nextPayload);
  if (!authUserId) {
    writeGuestQueuePayload(nextPayload);
  }

  if (!authUserId || !isSupabaseConfigured() || !isUuid(cleanId)) {
    return !isRemoving;
  }

  try {
    if (isRemoving) {
      const { error } = await supabase
        .from('user_follows')
        .delete()
        .eq('follower_id', authUserId)
        .eq('target_type', targetType)
        .eq('target_id', cleanId);
      if (error) throw error;
    } else {
      const { data, error } = await supabase
        .from('user_follows')
        .upsert(
          {
            follower_id: authUserId,
            target_type: targetType,
            target_id: cleanId,
          },
          { onConflict: 'follower_id,target_type,target_id' }
        )
        .select('id, follower_id, target_type, target_id, created_at')
        .single();
      if (error) throw error;
      if (data) {
        const replaced = storeSnapshot.follows.map((f) =>
          f.target_type === targetType && f.target_id === cleanId
            ? (data as UserFollowRecord)
            : f
        );
        setStoreState({ follows: replaced });
        writeLocalPayload({
          savedItems: storeSnapshot.savedItems,
          follows: replaced,
          interests: storeSnapshot.interests,
        });
      }
    }
    return !isRemoving;
  } catch (err) {
    setStoreState({ follows: current });
    writeLocalPayload({
      savedItems: storeSnapshot.savedItems,
      follows: current,
      interests: storeSnapshot.interests,
    });
    throw err;
  }
}

async function toggleInterestTag(
  authUserId: string | null,
  interestType: InterestType,
  interestValue: string
): Promise<boolean> {
  const cleanVal = interestValue.trim();
  if (!cleanVal) return false;

  const current = storeSnapshot.interests;
  const existing = current.find(
    (i) =>
      i.interest_type === interestType &&
      i.interest_value.toLowerCase() === cleanVal.toLowerCase()
  );
  const isRemoving = Boolean(existing);

  // Phase I-1: Enforce max 3 favorite localities ("My Area")
  if (!isRemoving && interestType === 'locality') {
    const currentLocalities = current.filter(
      (i) => i.interest_type === 'locality'
    );
    if (currentLocalities.length >= MAX_FAVORITE_LOCALITIES) {
      setAppStatus(
        'error',
        `You can select up to ${MAX_FAVORITE_LOCALITIES} favorite localities for My Area`
      );
      return false;
    }
  }

  const optimisticNext = isRemoving
    ? current.filter(
        (i) =>
          !(
            i.interest_type === interestType &&
            i.interest_value.toLowerCase() === cleanVal.toLowerCase()
          )
      )
    : [
        {
          id: `local:interest:${interestType}:${cleanVal}`,
          user_id: authUserId || undefined,
          interest_type: interestType,
          interest_value: cleanVal,
          created_at: new Date().toISOString(),
        },
        ...current,
      ];

  setStoreState({ interests: optimisticNext });
  const nextPayload = {
    savedItems: storeSnapshot.savedItems,
    follows: storeSnapshot.follows,
    interests: optimisticNext,
  };
  writeLocalPayload(nextPayload);
  if (!authUserId) {
    writeGuestQueuePayload(nextPayload);
  }

  if (!authUserId || !isSupabaseConfigured()) {
    return !isRemoving;
  }

  try {
    if (isRemoving) {
      const { error } = await supabase
        .from('user_interests')
        .delete()
        .eq('user_id', authUserId)
        .eq('interest_type', interestType)
        .ilike('interest_value', cleanVal);
      if (error) throw error;
    } else {
      const { data, error } = await supabase
        .from('user_interests')
        .upsert(
          {
            user_id: authUserId,
            interest_type: interestType,
            interest_value: cleanVal,
          },
          { onConflict: 'user_id,interest_type,interest_value' }
        )
        .select('id, user_id, interest_type, interest_value, created_at')
        .single();
      if (error) throw error;
      if (data) {
        const replaced = storeSnapshot.interests.map((i) =>
          i.interest_type === interestType &&
          i.interest_value.toLowerCase() === cleanVal.toLowerCase()
            ? (data as UserInterestRecord)
            : i
        );
        setStoreState({ interests: replaced });
        writeLocalPayload({
          savedItems: storeSnapshot.savedItems,
          follows: storeSnapshot.follows,
          interests: replaced,
        });
      }
    }
    return !isRemoving;
  } catch (err) {
    setStoreState({ interests: current });
    writeLocalPayload({
      savedItems: storeSnapshot.savedItems,
      follows: storeSnapshot.follows,
      interests: current,
    });
    throw err;
  }
}

export function useSavedInterests() {
  const { user: authUser } = useAuth();
  const authUserId = authUser?.id || null;

  const snapshot = useSyncExternalStore(
    subscribeToStore,
    getStoreSnapshot,
    getServerStoreSnapshot
  );

  const { isLoading, savedItems, follows, interests } = snapshot;

  useEffect(() => {
    void hydrateForScope(authUserId);
  }, [authUserId]);

  const savedSet = useMemo(
    () =>
      new Set(
        savedItems.map(
          (s) => `${normalizeSavedItemType(s.item_type)}:${s.item_id}`
        )
      ),
    [savedItems]
  );

  const followSet = useMemo(
    () => new Set(follows.map((f) => `${f.target_type}:${f.target_id}`)),
    [follows]
  );

  const interestSet = useMemo(
    () =>
      new Set(
        interests.map(
          (i) => `${i.interest_type}:${i.interest_value.toLowerCase()}`
        )
      ),
    [interests]
  );

  const favoriteLocalities = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const item of interests) {
      if (item.interest_type !== 'locality') continue;
      const val = item.interest_value.trim();
      if (!val) continue;
      const lower = val.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      list.push(val);
      if (list.length >= MAX_FAVORITE_LOCALITIES) break;
    }
    return list;
  }, [interests]);

  const isSaved = useCallback(
    (itemType: SavedItemType, itemId?: string | null): boolean => {
      if (!itemId) return false;
      const canonical = normalizeSavedItemType(itemType);
      return savedSet.has(`${canonical}:${itemId.trim()}`);
    },
    [savedSet]
  );

  const isFollowing = useCallback(
    (targetType: FollowTargetType, targetId?: string | null): boolean => {
      if (!targetId) return false;
      return followSet.has(`${targetType}:${targetId.trim()}`);
    },
    [followSet]
  );

  const hasInterest = useCallback(
    (interestType: InterestType, interestValue?: string | null): boolean => {
      if (!interestValue) return false;
      return interestSet.has(
        `${interestType}:${interestValue.trim().toLowerCase()}`
      );
    },
    [interestSet]
  );

  const toggleSave = useCallback(
    async (itemType: SavedItemType, itemId: string): Promise<boolean> => {
      try {
        const nowSaved = await toggleSaveItem(authUserId, itemType, itemId);
        setAppStatus(
          'success',
          nowSaved ? 'Saved to bookmarks' : 'Removed from saved'
        );
        return nowSaved;
      } catch {
        setAppStatus('error', 'Could not update saved item. Please try again.');
        return isSaved(itemType, itemId);
      }
    },
    [authUserId, isSaved]
  );

  const toggleFollow = useCallback(
    async (
      targetType: FollowTargetType,
      targetId: string
    ): Promise<boolean> => {
      try {
        const nowFollowing = await toggleFollowTarget(
          authUserId,
          targetType,
          targetId
        );
        setAppStatus(
          'success',
          nowFollowing ? 'Following updates' : 'Unfollowed'
        );
        return nowFollowing;
      } catch {
        setAppStatus('error', 'Could not update follow status. Please try again.');
        return isFollowing(targetType, targetId);
      }
    },
    [authUserId, isFollowing]
  );

  const toggleInterest = useCallback(
    async (
      interestType: InterestType,
      interestValue: string
    ): Promise<boolean> => {
      try {
        const nowSelected = await toggleInterestTag(
          authUserId,
          interestType,
          interestValue
        );
        return nowSelected;
      } catch {
        setAppStatus('error', 'Could not update interest. Please try again.');
        return hasInterest(interestType, interestValue);
      }
    },
    [authUserId, hasInterest]
  );

  const toggleFavoriteLocality = useCallback(
    async (
      localityValue: string
    ): Promise<{ selected: boolean; limitReached: boolean }> => {
      const cleanVal = localityValue.trim();
      if (!cleanVal) return { selected: false, limitReached: false };
      const alreadyHas = hasInterest('locality', cleanVal);
      if (!alreadyHas && favoriteLocalities.length >= MAX_FAVORITE_LOCALITIES) {
        setAppStatus(
          'error',
          `You can select up to ${MAX_FAVORITE_LOCALITIES} favorite localities for My Area`
        );
        return { selected: false, limitReached: true };
      }
      try {
        const nextSelected = await toggleInterestTag(
          authUserId,
          'locality',
          cleanVal
        );
        setAppStatus(
          'success',
          nextSelected
            ? `Added ${cleanVal} to My Area`
            : `Removed ${cleanVal} from My Area`
        );
        return { selected: nextSelected, limitReached: false };
      } catch {
        setAppStatus('error', 'Could not update favorite locality. Please try again.');
        return { selected: alreadyHas, limitReached: false };
      }
    },
    [authUserId, favoriteLocalities.length, hasInterest]
  );

  const refreshSavedInterests = useCallback(async () => {
    await hydrateForScope(authUserId, true);
  }, [authUserId]);

  return {
    isLoading,
    savedItems,
    follows,
    interests,
    favoriteLocalities,
    isSaved,
    isFollowing,
    hasInterest,
    toggleSave,
    toggleFollow,
    toggleInterest,
    toggleFavoriteLocality,
    refreshSavedInterests,
  };
}
