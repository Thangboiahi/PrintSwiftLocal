import type { Listing } from '@/lib/types';

export interface OfficialPrintProfileHint {
  isFirstParty?: boolean | null;
  is_first_party_printswift?: boolean | null;
  is_official_printswift?: boolean | null;
}

export interface ListingLogoDisplay {
  /** True when the listing represents an Official DD oodle entity / first-party hub service. */
  isOfficial: boolean;
  /** Explicit custom logo URL set on the listing, if any. */
  customLogoUrl: string | null;
  /**
   * True when the listing is an Official DD oodle entity AND has no explicit custom logo_url.
   * Callers MUST render `<DDoodleLogo />` in the logo/thumbnail slot and NEVER fall back to
   * a generic cover image or stock photo.
   */
  useOfficialDDoodleLogo: boolean;
  /**
   * Resolved URL for card thumbnail slots:
   * - Official + custom logo_url -> customLogoUrl
   * - Official + no custom logo_url -> null (render <DDoodleLogo />)
   * - Regular listing -> coverImage || customLogoUrl || null
   */
  thumbnailUrl: string | null;
}

type ListingBrandInput = Partial<
  Pick<
    Listing,
    | 'logo_url'
    | 'coverImage'
    | 'official_asset_type'
    | 'vertical_summary'
    | 'customFields'
    | 'businessDetails'
  >
> & {
  logoUrl?: string | null;
  is_official?: boolean | null;
  is_first_party_printswift?: boolean | null;
  is_official_printswift?: boolean | null;
};

function readNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

export function isOfficialDDoodleListing(
  listing: ListingBrandInput | null | undefined,
  printProfile?: OfficialPrintProfileHint | null
): boolean {
  if (!listing) return false;

  if (readNonEmptyString(listing.official_asset_type)) return true;
  if (listing.is_official === true) return true;
  if (listing.is_first_party_printswift === true) return true;
  if (listing.is_official_printswift === true) return true;

  if (
    printProfile?.isFirstParty === true ||
    printProfile?.is_first_party_printswift === true ||
    printProfile?.is_official_printswift === true
  ) {
    return true;
  }

  const summary = asRecord(listing.vertical_summary);
  if (
    summary.is_official === true ||
    summary.is_official_ddoodle === true ||
    summary.is_first_party_printswift === true ||
    summary.is_official_printswift === true ||
    Boolean(readNonEmptyString(summary.official_asset_type))
  ) {
    return true;
  }

  const custom = asRecord(listing.customFields);
  if (
    custom.is_official === true ||
    custom.is_official_ddoodle === true ||
    custom.is_first_party_printswift === true ||
    custom.is_official_printswift === true ||
    Boolean(readNonEmptyString(custom.official_asset_type))
  ) {
    return true;
  }

  return false;
}

export function getListingExplicitLogoUrl(
  listing: ListingBrandInput | null | undefined
): string | null {
  if (!listing) return null;

  const direct =
    readNonEmptyString(listing.logo_url) || readNonEmptyString(listing.logoUrl);
  if (direct) return direct;

  const biz = asRecord(listing.businessDetails);
  const bizLogo =
    readNonEmptyString(biz.logoUrl) || readNonEmptyString(biz.logo_url);
  if (bizLogo) return bizLogo;

  const summary = asRecord(listing.vertical_summary);
  const summaryLogo =
    readNonEmptyString(summary.logo_url) || readNonEmptyString(summary.logoUrl);
  if (summaryLogo) return summaryLogo;

  const custom = asRecord(listing.customFields);
  const customLogo =
    readNonEmptyString(custom.logo_url) || readNonEmptyString(custom.logoUrl);
  if (customLogo) return customLogo;

  return null;
}

export function resolveListingLogoDisplay(
  listing: ListingBrandInput | null | undefined,
  printProfile?: OfficialPrintProfileHint | null
): ListingLogoDisplay {
  const isOfficial = isOfficialDDoodleListing(listing, printProfile);
  const customLogoUrl = getListingExplicitLogoUrl(listing);

  if (isOfficial) {
    if (customLogoUrl) {
      return {
        isOfficial: true,
        customLogoUrl,
        useOfficialDDoodleLogo: false,
        thumbnailUrl: customLogoUrl,
      };
    }
    return {
      isOfficial: true,
      customLogoUrl: null,
      useOfficialDDoodleLogo: true,
      thumbnailUrl: null,
    };
  }

  const coverUrl = readNonEmptyString(listing?.coverImage);
  return {
    isOfficial: false,
    customLogoUrl,
    useOfficialDDoodleLogo: false,
    thumbnailUrl: coverUrl || customLogoUrl,
  };
}
