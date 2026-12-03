import type {
  AppLocalityRecord,
  HubLocalityItem,
  HubLocalityStatus,
  ServiceHubRecord,
} from '@/lib/config/types';

export type LocalityInputItem =
  | HubLocalityItem
  | AppLocalityRecord
  | {
      id?: string | null;
      hub_id?: string | null;
      parent_locality_id?: string | null;
      depth?: number | null;
      slug?: string | null;
      display_name?: string | null;
      name?: string | null;
      aliases?: string[] | null;
      lat?: number | null;
      lng?: number | null;
      latitude?: number | null;
      longitude?: number | null;
      status?: string | null;
      usage_count?: number | null;
      sort_order?: number | null;
      is_active?: boolean | null;
      is_popular?: boolean | null;
    };

export interface LocalityNode {
  id: string;
  hub_id: string;
  parent_locality_id: string | null;
  depth: 1 | 2;
  slug: string;
  display_name: string;
  aliases: string[];
  lat: number | null;
  lng: number | null;
  latitude: number | null;
  longitude: number | null;
  status: HubLocalityStatus;
  usage_count: number;
  sort_order: number;
  is_active: boolean;
  is_popular: boolean;
  parent_display_name: string | null;
  parent_slug: string | null;
  breadcrumb: string;
  children: LocalityNode[];
  /** Alternate IDs merged from legacy duplicate rows (e.g. hyphen vs underscore slugs) */
  alternate_ids?: string[];
  /** Alternate slugs merged from legacy duplicate rows */
  alternate_slugs?: string[];
}

export interface HubStub {
  id: string;
  slug: string;
  name: string;
  state?: string;
  center_lat?: number | null;
  center_lng?: number | null;
  default_zoom?: number | null;
  status?: string;
  is_default?: boolean;
  sort_order?: number;
}

export interface HubLocalityTreeGroup<THub extends HubStub = ServiceHubRecord> {
  hub: THub;
  l1Areas: LocalityNode[];
  allNodes: LocalityNode[];
  totalAreasCount: number;
  totalSubLocalitiesCount: number;
}

export interface LocalityMatchSet {
  ids: string[];
  slugs: string[];
  names: string[];
  breadcrumbs: string[];
  idSet: Set<string>;
  lowerSlugs: Set<string>;
  lowerNames: Set<string>;
  selectedNode: LocalityNode | null;
  l1Node: LocalityNode | null;
  l2Children: LocalityNode[];
}

function toFiniteCoord(a: unknown, b?: unknown): number | null {
  if (a !== null && a !== undefined && a !== '' && Number.isFinite(Number(a))) {
    return Number(a);
  }
  if (b !== null && b !== undefined && b !== '' && Number.isFinite(Number(b))) {
    return Number(b);
  }
  return null;
}

function slugifyLocality(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Normalizes any array of locality records (`HubLocalityItem`, `AppLocalityRecord`, or DB rows)
 * into clean 2-level `LocalityNode` items with parent links and `children` arrays populated.
 */
export function normalizeLocalityNodes(
  localities: readonly LocalityInputItem[] | null | undefined,
  options?: { includeInactive?: boolean; hubId?: string | null }
): {
  l1Areas: LocalityNode[];
  allNodes: LocalityNode[];
  byId: Map<string, LocalityNode>;
  bySlug: Map<string, LocalityNode>;
  byNameLower: Map<string, LocalityNode>;
} {
  const includeInactive = Boolean(options?.includeInactive);
  const filterHubId = options?.hubId ? String(options.hubId).trim() : null;

  const byId = new Map<string, LocalityNode>();
  const bySlug = new Map<string, LocalityNode>();
  const byNameLower = new Map<string, LocalityNode>();

  if (!Array.isArray(localities) || localities.length === 0) {
    return { l1Areas: [], allNodes: [], byId, bySlug, byNameLower };
  }

  for (let i = 0; i < localities.length; i++) {
    const raw = localities[i] as Record<string, unknown>;
    if (!raw || typeof raw !== 'object') continue;

    const isActive = raw.is_active !== false;
    if (!includeInactive && !isActive) continue;

    const rawHubId = raw.hub_id ? String(raw.hub_id).trim() : 'default';
    if (filterHubId && rawHubId !== 'default' && rawHubId !== filterHubId) {
      continue;
    }

    const displayName = String(
      raw.display_name || raw.name || raw.slug || ''
    ).trim();
    if (!displayName) continue;

    const slug =
      String(raw.slug || '').trim() || slugifyLocality(displayName) || `loc-${i}`;
    const id = String(raw.id || `${rawHubId}:${slug}`).trim();
    const parentIdRaw = raw.parent_locality_id
      ? String(raw.parent_locality_id).trim()
      : null;
    const parentId = parentIdRaw && parentIdRaw !== id ? parentIdRaw : null;

    const lat = toFiniteCoord(raw.lat, raw.latitude);
    const lng = toFiniteCoord(raw.lng, raw.longitude);
    const rawStatus = String(raw.status || 'verified').toLowerCase();
    const status: HubLocalityStatus =
      rawStatus === 'pending' || rawStatus === 'merged' ? rawStatus : 'verified';

    const aliases = Array.isArray(raw.aliases)
      ? raw.aliases.map((a) => String(a).trim()).filter(Boolean)
      : [];

    const node: LocalityNode = {
      id,
      hub_id: rawHubId,
      parent_locality_id: parentId,
      depth: parentId ? 2 : 1,
      slug,
      display_name: displayName,
      aliases,
      lat,
      lng,
      latitude: lat,
      longitude: lng,
      status,
      usage_count: Number.isFinite(Number(raw.usage_count))
        ? Number(raw.usage_count)
        : 0,
      sort_order: Number.isFinite(Number(raw.sort_order))
        ? Number(raw.sort_order)
        : i * 10,
      is_active: isActive,
      is_popular: Boolean(raw.is_popular ?? false),
      parent_display_name: null,
      parent_slug: null,
      breadcrumb: displayName,
      children: [],
    };

    byId.set(node.id, node);
  }

  // Enforce strict 2-level hierarchy: a node can only attach to an L1 parent in the same hub
  const rawL1Areas: LocalityNode[] = [];
  for (const node of byId.values()) {
    if (node.parent_locality_id && byId.has(node.parent_locality_id)) {
      const parent = byId.get(node.parent_locality_id)!;
      // Strict 2-level guarantee: if parent itself has a parent, treat parent as L1 or promote
      if (!parent.parent_locality_id && parent.hub_id === node.hub_id) {
        node.depth = 2;
        node.parent_display_name = parent.display_name;
        node.parent_slug = parent.slug;
        node.breadcrumb = `${node.display_name}, ${parent.display_name}`;
        parent.children.push(node);
        continue;
      }
    }
    // Otherwise it's a root L1 Area
    node.parent_locality_id = null;
    node.depth = 1;
    node.parent_display_name = null;
    node.parent_slug = null;
    node.breadcrumb = node.display_name;
    rawL1Areas.push(node);
  }

  // Deduplicate same-hub duplicate L1 rows (e.g. legacy `new-lamka` vs v30c `new_lamka`)
  // and duplicate L2 children with identical display_name, merging IDs/slugs/children into the richest canonical node.
  const mergedAliasesToCanonical = new Map<string, LocalityNode>();
  const l1ByHubAndName = new Map<string, LocalityNode>();
  const l1Areas: LocalityNode[] = [];

  const pickRicherNode = (a: LocalityNode, b: LocalityNode): [LocalityNode, LocalityNode] => {
    if (a.children.length !== b.children.length) {
      return a.children.length > b.children.length ? [a, b] : [b, a];
    }
    if (a.usage_count !== b.usage_count) {
      return a.usage_count > b.usage_count ? [a, b] : [b, a];
    }
    if (a.is_popular !== b.is_popular) {
      return a.is_popular ? [a, b] : [b, a];
    }
    return a.sort_order <= b.sort_order ? [a, b] : [b, a];
  };

  const mergeDuplicateInto = (canonical: LocalityNode, dup: LocalityNode) => {
    canonical.alternate_ids = Array.from(
      new Set([...(canonical.alternate_ids || []), dup.id, ...(dup.alternate_ids || [])])
    );
    canonical.alternate_slugs = Array.from(
      new Set([...(canonical.alternate_slugs || []), dup.slug, ...(dup.alternate_slugs || [])])
    );
    canonical.aliases = Array.from(
      new Set([...canonical.aliases, ...dup.aliases])
    );
    canonical.usage_count += dup.usage_count;
    canonical.is_popular = canonical.is_popular || dup.is_popular;
    if (canonical.lat === null && dup.lat !== null) {
      canonical.lat = dup.lat;
      canonical.latitude = dup.latitude;
    }
    if (canonical.lng === null && dup.lng !== null) {
      canonical.lng = dup.lng;
      canonical.longitude = dup.longitude;
    }
    for (const child of dup.children) {
      child.parent_locality_id = canonical.id;
      child.parent_display_name = canonical.display_name;
      child.parent_slug = canonical.slug;
      child.breadcrumb = `${child.display_name}, ${canonical.display_name}`;
      canonical.children.push(child);
    }
    mergedAliasesToCanonical.set(dup.id, canonical);
    byId.set(dup.id, canonical);
  };

  for (const candidate of rawL1Areas) {
    const key = `${candidate.hub_id}::${candidate.display_name.toLowerCase()}`;
    const existing = l1ByHubAndName.get(key);
    if (!existing) {
      l1ByHubAndName.set(key, candidate);
      l1Areas.push(candidate);
    } else {
      const [winner, loser] = pickRicherNode(existing, candidate);
      mergeDuplicateInto(winner, loser);
      if (winner !== existing) {
        l1ByHubAndName.set(key, winner);
        const idx = l1Areas.indexOf(existing);
        if (idx >= 0) l1Areas[idx] = winner;
      }
    }
  }

  // Also collapse any childless L1 that duplicates an L2 name in the same hub (e.g. hiangtam-lamka vs hiangtam_lamka)
  for (const l1 of l1Areas) {
    const dedupedChildren: LocalityNode[] = [];
    const childByName = new Map<string, LocalityNode>();
    for (const child of l1.children) {
      const childKey = child.display_name.toLowerCase();
      const existingChild = childByName.get(childKey);
      if (!existingChild) {
        childByName.set(childKey, child);
        dedupedChildren.push(child);
      } else {
        const [winner, loser] = pickRicherNode(existingChild, child);
        mergeDuplicateInto(winner, loser);
        if (winner !== existingChild) {
          childByName.set(childKey, winner);
          const idx = dedupedChildren.indexOf(existingChild);
          if (idx >= 0) dedupedChildren[idx] = winner;
        }
      }
    }
    l1.children = dedupedChildren;
  }

  // If a childless L1 duplicates an L2 inside the same hub (e.g. legacy `hiangtam-lamka` L1 & `hiangtam_lamka` L2),
  // preserve the L1 Area (so top-level area shortcuts & filters remain clean) and absorb the L2's ID/slug.
  for (const l1 of l1Areas) {
    l1.children = l1.children.filter((child) => {
      const key = `${child.hub_id}::${child.display_name.toLowerCase()}`;
      const matchingL1 = l1ByHubAndName.get(key);
      if (matchingL1 && matchingL1.id !== child.id && matchingL1.id !== l1.id) {
        mergeDuplicateInto(matchingL1, child);
        return false;
      }
      return true;
    });
  }

  const sortNodes = (a: LocalityNode, b: LocalityNode) => {
    if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
    if (a.is_popular !== b.is_popular) return a.is_popular ? -1 : 1;
    if (b.usage_count !== a.usage_count) return b.usage_count - a.usage_count;
    return a.display_name.localeCompare(b.display_name);
  };

  l1Areas.sort(sortNodes);
  const allNodes: LocalityNode[] = [];

  for (const l1 of l1Areas) {
    l1.children.sort(sortNodes);
    allNodes.push(l1);
    for (const l2 of l1.children) {
      allNodes.push(l2);
    }
  }

  const registerSlugVariants = (slug: string, node: LocalityNode) => {
    const raw = slug.trim().toLowerCase();
    if (!raw) return;
    const hyphen = raw.replace(/_/g, '-');
    const underscore = raw.replace(/-/g, '_');
    for (const variant of [raw, hyphen, underscore]) {
      if (!bySlug.has(variant)) {
        bySlug.set(variant, node);
      }
    }
  };

  // Populate lookup maps (L1 first so unambiguous root names resolve cleanly, plus breadcrumbs & aliases)
  for (const node of allNodes) {
    registerSlugVariants(node.slug, node);
    if (node.alternate_slugs) {
      for (const altSlug of node.alternate_slugs) {
        registerSlugVariants(altSlug, node);
      }
    }
    const nameLower = node.display_name.toLowerCase();
    if (!byNameLower.has(nameLower)) {
      byNameLower.set(nameLower, node);
    }
    const breadcrumbLower = node.breadcrumb.toLowerCase();
    byNameLower.set(breadcrumbLower, node);
    for (const alias of node.aliases) {
      const aliasLower = alias.toLowerCase();
      if (!byNameLower.has(aliasLower)) {
        byNameLower.set(aliasLower, node);
      }
    }
  }

  // Keep mergedAliasesToCanonical referenced for byId lookups
  for (const [dupId, canonical] of mergedAliasesToCanonical.entries()) {
    byId.set(dupId, canonical);
  }

  return { l1Areas, allNodes, byId, bySlug, byNameLower };
}

/**
 * Builds the 3-tier hierarchy `Hub → L1 Areas → L2 Sub-Localities`.
 */
export function buildHubLocalityTree<THub extends HubStub = ServiceHubRecord>(
  hubs: readonly THub[] | null | undefined,
  localities: readonly LocalityInputItem[] | null | undefined,
  options?: { includeInactive?: boolean }
): HubLocalityTreeGroup<THub>[] {
  const safeHubs = Array.isArray(hubs) ? [...hubs] : [];
  safeHubs.sort((a, b) => {
    const orderA = Number.isFinite(Number(a.sort_order)) ? Number(a.sort_order) : 0;
    const orderB = Number.isFinite(Number(b.sort_order)) ? Number(b.sort_order) : 0;
    if (orderA !== orderB) return orderA - orderB;
    return String(a.name || '').localeCompare(String(b.name || ''));
  });

  const safeLocalities = Array.isArray(localities) ? localities : [];

  return safeHubs.map((hub) => {
    const hubLocs = safeLocalities.filter((loc) => {
      const r = loc as Record<string, unknown>;
      return String(r?.hub_id || '') === hub.id;
    });
    const { l1Areas, allNodes } = normalizeLocalityNodes(hubLocs, {
      includeInactive: options?.includeInactive,
      hubId: hub.id,
    });
    const totalAreasCount = l1Areas.length;
    const totalSubLocalitiesCount = allNodes.length - totalAreasCount;
    return {
      hub,
      l1Areas,
      allNodes,
      totalAreasCount,
      totalSubLocalitiesCount,
    };
  });
}

/**
 * Finds a single `LocalityNode` by ID, slug, display name, `"Child, Parent"` breadcrumb, or alias.
 */
export function findLocalityNode(
  localityIdOrName: string | null | undefined,
  localities: readonly LocalityInputItem[] | null | undefined,
  options?: { includeInactive?: boolean; hubId?: string | null }
): LocalityNode | null {
  const rawNeedle = String(localityIdOrName || '').trim();
  if (!rawNeedle || rawNeedle.toLowerCase() === 'all') return null;

  const { allNodes, byId, bySlug, byNameLower } = normalizeLocalityNodes(
    localities,
    options
  );
  if (allNodes.length === 0) return null;

  if (byId.has(rawNeedle)) return byId.get(rawNeedle)!;

  const needleLower = rawNeedle.toLowerCase();
  const needleHyphen = needleLower.replace(/[_\s]+/g, '-').replace(/-+/g, '-');
  const needleUnderscore = needleLower.replace(/[-\s]+/g, '_').replace(/_+/g, '_');
  const needleSpaced = needleLower.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();

  if (bySlug.has(needleLower)) return bySlug.get(needleLower)!;
  if (bySlug.has(needleHyphen)) return bySlug.get(needleHyphen)!;
  if (bySlug.has(needleUnderscore)) return bySlug.get(needleUnderscore)!;
  if (byNameLower.has(needleLower)) return byNameLower.get(needleLower)!;
  if (byNameLower.has(needleSpaced)) return byNameLower.get(needleSpaced)!;

  // Handle "Child, Parent" or "Child (Parent)" formatted strings
  if (needleLower.includes(',')) {
    const firstPart = needleLower.split(',')[0].trim();
    if (firstPart) {
      const firstHyphen = firstPart.replace(/[_\s]+/g, '-');
      const firstUnderscore = firstPart.replace(/[-\s]+/g, '_');
      if (byNameLower.has(firstPart)) return byNameLower.get(firstPart)!;
      if (bySlug.has(firstPart)) return bySlug.get(firstPart)!;
      if (bySlug.has(firstHyphen)) return bySlug.get(firstHyphen)!;
      if (bySlug.has(firstUnderscore)) return bySlug.get(firstUnderscore)!;
    }
  }

  return (
    allNodes.find((n) => {
      const nSlugNorm = n.slug.toLowerCase().replace(/_/g, '-');
      return (
        n.id.toLowerCase() === needleLower ||
        n.slug.toLowerCase() === needleLower ||
        nSlugNorm === needleHyphen ||
        n.display_name.toLowerCase() === needleLower ||
        n.display_name.toLowerCase() === needleSpaced ||
        n.breadcrumb.toLowerCase() === needleLower
      );
    }) || null
  );
}

/**
 * Formats a locality ID, slug, or name into its canonical breadcrumb:
 * - L2 Sub-Locality: `"Dorcas Veng, New Lamka"`
 * - L1 Area: `"New Lamka"`
 */
export function formatLocalityBreadcrumb(
  localityIdOrName: string | null | undefined,
  localities: readonly LocalityInputItem[] | null | undefined,
  options?: { includeHubName?: string | null }
): string {
  const raw = String(localityIdOrName || '').trim();
  if (!raw) return '';

  const node = findLocalityNode(raw, localities, { includeInactive: true });
  const base = node ? node.breadcrumb : raw;

  if (options?.includeHubName) {
    const hubName = options.includeHubName.trim();
    if (
      hubName &&
      !base.toLowerCase().includes(hubName.toLowerCase())
    ) {
      return `${base}, ${hubName}`;
    }
  }
  return base;
}

/**
 * Expands a selected locality ID, slug, or name into a match set containing
 * the selected locality PLUS all its L2 sub-localities when an L1 Area is selected.
 */
export function expandLocalityMatchSet(
  selectedIdOrSlugOrName: string | null | undefined,
  localities: readonly LocalityInputItem[] | null | undefined,
  options?: { includeInactive?: boolean; hubId?: string | null }
): LocalityMatchSet {
  const empty: LocalityMatchSet = {
    ids: [],
    slugs: [],
    names: [],
    breadcrumbs: [],
    idSet: new Set(),
    lowerSlugs: new Set(),
    lowerNames: new Set(),
    selectedNode: null,
    l1Node: null,
    l2Children: [],
  };

  const raw = String(selectedIdOrSlugOrName || '').trim();
  if (!raw || raw.toLowerCase() === 'all') return empty;

  const { byId } = normalizeLocalityNodes(localities, options);
  const node = findLocalityNode(raw, localities, options);

  if (!node) {
    const lower = raw.toLowerCase();
    const firstPart = lower.includes(',') ? lower.split(',')[0].trim() : lower;
    const spaced = firstPart.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
    const lowerNames = new Set<string>([lower]);
    if (firstPart) lowerNames.add(firstPart);
    if (spaced) lowerNames.add(spaced);
    const slug = slugifyLocality(firstPart || raw);
    const lowerSlugs = new Set<string>();
    if (slug) {
      lowerSlugs.add(slug);
      lowerSlugs.add(slug.replace(/-/g, '_'));
    }
    return {
      ...empty,
      ids: [raw],
      slugs: slug ? [slug] : [lower],
      names: [raw],
      breadcrumbs: [raw],
      idSet: new Set([raw]),
      lowerSlugs,
      lowerNames,
    };
  }

  const targetNodes: LocalityNode[] =
    node.depth === 1 ? [node, ...node.children] : [node];

  const l1Node =
    node.depth === 1
      ? node
      : node.parent_locality_id && byId.has(node.parent_locality_id)
        ? byId.get(node.parent_locality_id)!
        : null;
  const l2Children = l1Node ? l1Node.children : [];

  const ids: string[] = [];
  const slugs: string[] = [];
  const names: string[] = [];
  const breadcrumbs: string[] = [];
  const idSet = new Set<string>();
  const lowerSlugs = new Set<string>();
  const lowerNames = new Set<string>();

  for (const n of targetNodes) {
    ids.push(n.id);
    slugs.push(n.slug);
    names.push(n.display_name);
    breadcrumbs.push(n.breadcrumb);
    idSet.add(n.id);
    if (n.alternate_ids) {
      for (const altId of n.alternate_ids) {
        ids.push(altId);
        idSet.add(altId);
      }
    }
    const slugSet = new Set<string>([n.slug, ...(n.alternate_slugs || [])]);
    for (const s of slugSet) {
      const low = s.toLowerCase();
      lowerSlugs.add(low);
      lowerSlugs.add(low.replace(/_/g, '-'));
      lowerSlugs.add(low.replace(/-/g, '_'));
    }
    lowerNames.add(n.display_name.toLowerCase());
    lowerNames.add(n.breadcrumb.toLowerCase());
    for (const alias of n.aliases) {
      lowerNames.add(alias.toLowerCase());
    }
  }

  return {
    ids,
    slugs,
    names,
    breadcrumbs,
    idSet,
    lowerSlugs,
    lowerNames,
    selectedNode: node,
    l1Node,
    l2Children,
  };
}

export interface LocalityFilterableRecord {
  locality_id?: string | null;
  locality_slug?: string | null;
  locality?: string | null;
  area?: string | null;
  address?: string | null;
  origin_locality?: string | null;
}

/**
 * Matches a record against a selected locality filter (ID, slug, or display name)
 * with automatic L1 Area -> L2 Sub-Locality roll-up.
 */
export function matchesLocalityFilter(
  record: LocalityFilterableRecord | null | undefined,
  selectedLocality: string | null | undefined,
  localities: readonly LocalityInputItem[] | null | undefined
): boolean {
  const sel = String(selectedLocality || '').trim();
  if (!sel || sel.toLowerCase() === 'all') return true;
  if (!record) return false;

  const matchSet = expandLocalityMatchSet(sel, localities);

  // 1. Direct locality_id match
  const recLocId = record.locality_id ? String(record.locality_id).trim() : '';
  if (recLocId && matchSet.idSet.has(recLocId)) {
    return true;
  }

  // 2. Direct locality_slug match (hyphen/underscore normalized)
  const recLocSlug = record.locality_slug
    ? String(record.locality_slug).trim().toLowerCase()
    : '';
  const recLocSlugHyphen = recLocSlug.replace(/_/g, '-');
  if (
    recLocSlug &&
    (matchSet.lowerSlugs.has(recLocSlug) ||
      matchSet.lowerSlugs.has(recLocSlugHyphen) ||
      matchSet.lowerNames.has(recLocSlug))
  ) {
    return true;
  }

  // 3. Text locality / area match
  const rawLocText = String(
    record.locality || record.area || record.origin_locality || ''
  ).trim();
  if (rawLocText) {
    const locLower = rawLocText.toLowerCase();
    if (
      matchSet.lowerNames.has(locLower) ||
      matchSet.lowerSlugs.has(locLower) ||
      matchSet.idSet.has(rawLocText)
    ) {
      return true;
    }

    // If rawLocText is formatted as "Dorcas Veng, New Lamka", check first segment or resolve node
    if (locLower.includes(',')) {
      const childPart = locLower.split(',')[0].trim();
      if (childPart && matchSet.lowerNames.has(childPart)) {
        return true;
      }
    }

    const resolvedRecordNode = findLocalityNode(rawLocText, localities, {
      includeInactive: true,
    });
    if (resolvedRecordNode && matchSet.idSet.has(resolvedRecordNode.id)) {
      return true;
    }
  }

  // 4. Address fallback check against exact expanded locality names
  const rawAddress = String(record.address || '').trim().toLowerCase();
  if (rawAddress) {
    for (const candidateName of matchSet.names) {
      const candidateLower = candidateName.toLowerCase();
      if (candidateLower.length >= 3 && rawAddress.includes(candidateLower)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Ensures searching a parent L1 Area keyword (e.g. `"New Lamka"`) also matches records
 * located inside any of its L2 Sub-Localities (e.g. `"Dorcas Veng"`), and vice-versa
 * when searching an L2 Sub-Locality name or alias.
 */
export function matchesLocalityKeyword(
  record: LocalityFilterableRecord | null | undefined,
  query: string | null | undefined,
  localities: readonly LocalityInputItem[] | null | undefined
): boolean {
  const q = String(query || '').trim().toLowerCase();
  if (!q || !record) return false;

  const { allNodes } = normalizeLocalityNodes(localities, {
    includeInactive: true,
  });

  // Direct breadcrumb match for the record's locality
  const recLocalityLabel = formatLocalityBreadcrumb(
    record.locality_id || record.locality || record.area || '',
    localities
  ).toLowerCase();
  if (recLocalityLabel && recLocalityLabel.includes(q)) {
    return true;
  }

  // Find any locality node whose display_name, slug, breadcrumb, or alias matches the query
  for (const node of allNodes) {
    const nameMatch =
      node.display_name.toLowerCase().includes(q) ||
      q.includes(node.display_name.toLowerCase()) ||
      node.slug.toLowerCase().includes(q) ||
      node.aliases.some(
        (a) => a.toLowerCase().includes(q) || q.includes(a.toLowerCase())
      );

    if (nameMatch) {
      if (matchesLocalityFilter(record, node.id, localities)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Resolves coordinates & smart map zoom for a selected locality:
 * - L2 Sub-Locality (`lat/lng`) -> L1 parent (`lat/lng`) -> Hub center
 * - Smart zoom: `13` Hub, `14.5` L1 Area, `16` L2 Sub-Locality
 */
export function resolveLocalityCoordinates(
  locality: string | LocalityInputItem | null | undefined,
  localities: readonly LocalityInputItem[] | null | undefined,
  hub?: Pick<ServiceHubRecord, 'center_lat' | 'center_lng' | 'default_zoom'> | null
): {
  lat: number;
  lng: number;
  zoom: number;
  depth: 0 | 1 | 2;
  node: LocalityNode | null;
  parentNode: LocalityNode | null;
} {
  const fallbackLat =
    hub && Number.isFinite(Number(hub.center_lat))
      ? Number(hub.center_lat)
      : 24.3333;
  const fallbackLng =
    hub && Number.isFinite(Number(hub.center_lng))
      ? Number(hub.center_lng)
      : 93.6833;
  const hubZoom = 13;

  if (!locality || (typeof locality === 'string' && locality.toLowerCase() === 'all')) {
    return {
      lat: fallbackLat,
      lng: fallbackLng,
      zoom: hubZoom,
      depth: 0,
      node: null,
      parentNode: null,
    };
  }

  const { byId } = normalizeLocalityNodes(localities, { includeInactive: true });
  const needle =
    typeof locality === 'string'
      ? locality
      : String(
          (locality as Record<string, unknown>).id ||
            (locality as Record<string, unknown>).slug ||
            (locality as Record<string, unknown>).display_name ||
            ''
        );

  const node = findLocalityNode(needle, localities, { includeInactive: true });
  if (!node) {
    return {
      lat: fallbackLat,
      lng: fallbackLng,
      zoom: hubZoom,
      depth: 0,
      node: null,
      parentNode: null,
    };
  }

  const parentNode =
    node.parent_locality_id && byId.has(node.parent_locality_id)
      ? byId.get(node.parent_locality_id)!
      : null;

  if (node.depth === 2) {
    const lat =
      node.lat ??
      node.latitude ??
      parentNode?.lat ??
      parentNode?.latitude ??
      fallbackLat;
    const lng =
      node.lng ??
      node.longitude ??
      parentNode?.lng ??
      parentNode?.longitude ??
      fallbackLng;
    return {
      lat,
      lng,
      zoom: 16,
      depth: 2,
      node,
      parentNode,
    };
  }

  const lat = node.lat ?? node.latitude ?? fallbackLat;
  const lng = node.lng ?? node.longitude ?? fallbackLng;
  return {
    lat,
    lng,
    zoom: 14.5,
    depth: 1,
    node,
    parentNode: null,
  };
}
