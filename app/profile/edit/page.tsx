'use client';

import { showToast } from '@/components/ui/ToastProvider';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Loader2,
  Save,
  ShieldCheck,
  Trash2,
  User,
} from 'lucide-react';
import {
  OPTIMISTIC_PROFILE_STORAGE_KEY,
  type OptimisticProfilePayload,
} from '@/components/navigation/Header';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { ProfileSkeleton } from '@/components/profile/ProfileSkeleton';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { SuggestLocalityModal } from '@/components/shared/SuggestLocalityModal';
import { LocalityTreeSelect } from '@/components/ui/LocalityTreeSelect';
import { isRealHubUuid } from '@/lib/config/types';
import {
  PhoneInput,
  isValidCountryPhone,
  normalizePhoneToE164,
} from '@/components/ui/PhoneInput';
import { compressAvatarToWebp } from '@/lib/media/pod-compressor';
import { AvatarCropModal } from '@/components/profile/AvatarCropModal';
import { useAppStore, useAuth } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import {
  SOCIAL_REGEX,
  USERNAME_REGEX,
  formatUsername,
  getPasswordStrength,
} from '@/lib/validators';
import { GoogleGIcon } from '@/components/ui/GoogleGIcon';
import { bindSavedEntityImage } from '@/lib/supabase/storage';
import { guardWrite } from '@/lib/supabase/write-guard';
import { useToastMessage } from '@/lib/hooks/useToastNotice';
import { useStagedMedia } from '@/hooks/useStagedMedia';

const CHURACHANDPUR_LOCALITIES = [
  'Churachandpur Central (Lamka)',
  'New Lamka',
  'Tuibong',
  'Rengkai',
  'Hill Town',
  'Zenhang Lamka',
  'Hiangtam Lamka',
  'Pearsonmun',
  'IB Road / Tipaimukh Road',
  'Lingsiphai',
  'Mualveng / Bungmual',
  'Other Area in Churachandpur',
];

interface SocialLinksForm {
  WhatsApp: string;
  Instagram: string;
  Facebook: string;
  Website: string;
}

const EMPTY_SOCIALS: SocialLinksForm = {
  WhatsApp: '',
  Instagram: '',
  Facebook: '',
  Website: '',
};

function parseSocialsFromDb(raw: unknown): SocialLinksForm {
  const next: SocialLinksForm = { ...EMPTY_SOCIALS };
  if (!raw || typeof raw !== 'object') return next;

  const assignIfKnown = (platform: string, val: string) => {
    const key = platform.trim().toLowerCase();
    const cleaned = val.trim();
    if (!cleaned) return;
    if (key.includes('whatsapp')) next.WhatsApp = cleaned;
    else if (key.includes('instagram')) next.Instagram = cleaned;
    else if (key.includes('facebook')) next.Facebook = cleaned;
    else if (key.includes('website') || key.includes('web')) {
      next.Website = cleaned;
    }
  };

  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (entry && typeof entry === 'object') {
        const obj = entry as { platform?: unknown; url?: unknown };
        assignIfKnown(String(obj.platform || ''), String(obj.url || ''));
      }
    }
    return next;
  }

  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    assignIfKnown(k, String(v ?? ''));
  }
  return next;
}

function validateSocialInput(
  key: keyof SocialLinksForm,
  raw: string
): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (key === 'WhatsApp') {
    if (isValidCountryPhone(trimmed)) return null;
  }

  if (key !== 'Website' && SOCIAL_REGEX.test(trimmed)) {
    return null;
  }

  if (!trimmed.toLowerCase().startsWith('https://')) {
    return key === 'Website'
      ? 'Website must start with https:// (secure link required).'
      : key === 'WhatsApp'
        ? 'Enter a valid +91/E.164 WhatsApp number, @handle, or https:// link.'
        : 'Enter an @handle or valid https:// profile link.';
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || !parsed.hostname.includes('.')) {
      return 'Enter a valid https:// URL.';
    }
    return null;
  } catch {
    return 'Enter a valid https:// URL.';
  }
}

function ProfileEditContent() {
  const router = useRouter();
  const { currentUser } = useAppStore();
  const { user: authUser } = useAuth();
  const { activeHub } = useAppConfig();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeHubId = activeHub?.id;

  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState('');
  const [preferredLocality, setPreferredLocality] = useState(
    'Central Lamka'
  );
  const [selectedLocalityId, setSelectedLocalityId] = useState<string | null>(null);
  const [suggestLocalityOpen, setSuggestLocalityOpen] = useState(false);
  const [bio, setBio] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [socials, setSocials] = useState<SocialLinksForm>(EMPTY_SOCIALS);

  const [initialSnapshot, setInitialSnapshot] = useState<string>('');
  const [isLoadingProfile, setIsLoadingProfile] = useState(true);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [cropSourceFile, setCropSourceFile] = useState<File | null>(null);
  const [avatarInfo, setAvatarInfo] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const stagedAvatar = useStagedMedia({ preset: 'none', maxFiles: 1 });

  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const setSuccessMessage = useToastMessage('success');

  const markTouched = (key: string) => {
    setTouched((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
  };

  useEffect(() => {
    let active = true;

    async function loadProfile() {
      const meta = (authUser?.user_metadata || {}) as Record<string, unknown>;
      const fallbackName = String(
        meta.full_name ||
          meta.name ||
          authUser?.email?.split('@')[0] ||
          currentUser.name ||
          ''
      );
      const fallbackAvatar = String(meta.avatar_url || meta.picture || '');
      const fallbackPhone = authUser?.phone
        ? normalizePhoneToE164(authUser.phone)
        : '';

      const applyValues = (vals: {
        fullName: string;
        username: string;
        phone: string;
        preferredLocality: string;
        selectedLocalityId: string | null;
        bio: string;
        avatarUrl: string;
        socials: SocialLinksForm;
      }) => {
        setFullName(vals.fullName);
        setUsername(vals.username);
        setPhone(vals.phone);
        setPreferredLocality(vals.preferredLocality);
        setSelectedLocalityId(vals.selectedLocalityId);
        setBio(vals.bio);
        setAvatarUrl(vals.avatarUrl);
        setSocials(vals.socials);
        setInitialSnapshot(JSON.stringify(vals));
      };

      if (!isSupabaseConfigured()) {
        if (active) {
          applyValues({
            fullName: fallbackName,
            username: formatUsername(fallbackName),
            phone: fallbackPhone,
            preferredLocality: CHURACHANDPUR_LOCALITIES[0],
            selectedLocalityId: null,
            bio: '',
            avatarUrl: fallbackAvatar,
            socials: EMPTY_SOCIALS,
          });
          setIsLoadingProfile(false);
        }
        return;
      }

      const { data: sessionData } = await supabase.auth.getSession();
      const targetUserId = sessionData?.session?.user?.id || authUser?.id;

      if (!targetUserId) {
        if (active) {
          applyValues({
            fullName: fallbackName,
            username: formatUsername(fallbackName),
            phone: fallbackPhone,
            preferredLocality: CHURACHANDPUR_LOCALITIES[0],
            selectedLocalityId: null,
            bio: '',
            avatarUrl: fallbackAvatar,
            socials: EMPTY_SOCIALS,
          });
          setIsLoadingProfile(false);
        }
        return;
      }

      const { data, error } = await supabase
        .from('profiles')
        .select(
          'full_name, username, phone, bio, avatar_url, preferred_locality, default_locality_id, locality_id, social_links'
        )
        .eq('id', targetUserId)
        .maybeSingle();

      if (!active) return;

      if (!error && data) {
        const row = data as Record<string, unknown>;
        applyValues({
          fullName: String(row.full_name || fallbackName),
          username: String(row.username || ''),
          phone: row.phone
            ? normalizePhoneToE164(String(row.phone))
            : fallbackPhone,
          preferredLocality:
            typeof row.preferred_locality === 'string' &&
            row.preferred_locality.trim()
              ? row.preferred_locality.trim()
              : CHURACHANDPUR_LOCALITIES[0],
          selectedLocalityId:
            typeof row.default_locality_id === 'string' &&
            row.default_locality_id
              ? row.default_locality_id
              : typeof row.locality_id === 'string' && row.locality_id
                ? row.locality_id
                : null,
          bio: String(row.bio || ''),
          avatarUrl: String(row.avatar_url || fallbackAvatar),
          socials: parseSocialsFromDb(row.social_links),
        });
      } else {
        applyValues({
          fullName: fallbackName,
          username: '',
          phone: fallbackPhone,
          preferredLocality: CHURACHANDPUR_LOCALITIES[0],
          selectedLocalityId: null,
          bio: '',
          avatarUrl: fallbackAvatar,
          socials: EMPTY_SOCIALS,
        });
      }

      setIsLoadingProfile(false);
    }

    void loadProfile();
    return () => {
      active = false;
    };
  }, [authUser, currentUser.name]);

  const currentSnapshot = useMemo(
    () =>
      JSON.stringify({
        fullName,
        username,
        phone,
        preferredLocality,
        selectedLocalityId,
        bio,
        avatarUrl,
        socials,
      }),
    [
      fullName,
      username,
      phone,
      preferredLocality,
      selectedLocalityId,
      bio,
      avatarUrl,
      socials,
    ]
  );

  const isDirty = Boolean(
    !isLoadingProfile &&
      initialSnapshot !== '' &&
      (currentSnapshot !== initialSnapshot || stagedAvatar.items.length > 0)
  );

  // Browser tab close / reload dirty-state guard
  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  const fieldErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (!fullName.trim() || fullName.trim().length < 2) {
      errs.fullName = 'Full name is required (at least 2 characters).';
    }
    const cleanUser = formatUsername(username);
    if (cleanUser && !USERNAME_REGEX.test(cleanUser)) {
      errs.username =
        'Use 3–24 lowercase letters, numbers, or underscores only.';
    }
    if (phone.trim() && !isValidCountryPhone(phone)) {
      errs.phone = 'Enter a valid 10-digit Indian mobile number (+91).';
    }

    for (const key of ['WhatsApp', 'Instagram', 'Facebook', 'Website'] as const) {
      const err = validateSocialInput(key, socials[key]);
      if (err) errs[`social_${key}`] = err;
    }

    return errs;
  }, [fullName, username, phone, socials]);

  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [pwTouched, setPwTouched] = useState<{ new?: boolean; confirm?: boolean }>({});
  const [pwSubmitAttempted, setPwSubmitAttempted] = useState(false);
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);
  const [passwordStatus, setPasswordStatus] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [identities, setIdentities] = useState<
    Array<{ id?: string; provider?: string; identity_data?: Record<string, unknown> }>
  >([]);
  const [isLoadingIdentities, setIsLoadingIdentities] = useState(true);
  const [isLinkingGoogle, setIsLinkingGoogle] = useState(false);
  const [isUnlinkingGoogle, setIsUnlinkingGoogle] = useState(false);
  const [identitiesReloadSeq, setIdentitiesReloadSeq] = useState(0);
  const [googleLinkStatus, setGoogleLinkStatus] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    let active = true;
    async function loadIdentities() {
      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const linked = params.get('auth_linked');
        const authErr = params.get('auth_error');
        if (linked === 'google') {
          setGoogleLinkStatus({
            type: 'success',
            text: 'Google account connected! You can now sign in with Google using one tap.',
          });
        } else if (authErr === 'identity_conflict') {
          setGoogleLinkStatus({
            type: 'error',
            text: 'That Google account is already linked to a different DD oodle user.',
          });
        } else if (authErr === 'access_denied') {
          setGoogleLinkStatus({
            type: 'error',
            text: 'Google account connection was cancelled.',
          });
        } else if (authErr) {
          setGoogleLinkStatus({
            type: 'error',
            text: 'Could not link Google account right now. Please try again.',
          });
        }
      }

      if (!isSupabaseConfigured()) {
        if (active) {
          setIdentities(
            (authUser?.identities as Array<{
              id?: string;
              provider?: string;
              identity_data?: Record<string, unknown>;
            }>) || []
          );
          setIsLoadingIdentities(false);
        }
        return;
      }

      try {
        const { data } = await supabase.auth.getUserIdentities();
        if (!active) return;
        if (data?.identities) {
          setIdentities(
            data.identities as Array<{
              id?: string;
              provider?: string;
              identity_data?: Record<string, unknown>;
            }>
          );
        } else if (authUser?.identities) {
          setIdentities(
            authUser.identities as Array<{
              id?: string;
              provider?: string;
              identity_data?: Record<string, unknown>;
            }>
          );
        }
      } catch {
        if (active && authUser?.identities) {
          setIdentities(
            authUser.identities as Array<{
              id?: string;
              provider?: string;
              identity_data?: Record<string, unknown>;
            }>
          );
        }
      } finally {
        if (active) setIsLoadingIdentities(false);
      }
    }

    void loadIdentities();
    return () => {
      active = false;
    };
  }, [authUser, identitiesReloadSeq]);

  const googleIdentity = useMemo(
    () => identities.find((item) => item.provider === 'google') || null,
    [identities]
  );

  const googleLinkedEmail = useMemo(() => {
    const raw = googleIdentity?.identity_data?.email;
    return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
  }, [googleIdentity]);

  // v27a: Google can only be unlinked when another sign-in identity (email/password)
  // exists, otherwise the account would be locked out.
  const hasEmailIdentity = useMemo(
    () => identities.some((item) => item.provider === 'email'),
    [identities]
  );
  const canUnlinkGoogle = Boolean(googleIdentity) && identities.length >= 2 && hasEmailIdentity;

  const handleUnlinkGoogle = async () => {
    setGoogleLinkStatus(null);
    if (!googleIdentity) return;
    if (!canUnlinkGoogle) {
      const text =
        'Google is your only sign-in method. Set an account password below first, then you can unlink Google.';
      setGoogleLinkStatus({ type: 'error', text });
      showToast({ type: 'error', message: text });
      return;
    }
    const ok = await confirm({
      title: 'Unlink Google account?',
      description: googleLinkedEmail
        ? `You will no longer be able to sign in with Google (${googleLinkedEmail}). You can still sign in with your email and password.`
        : 'You will no longer be able to sign in with Google. You can still sign in with your email and password.',
      confirmLabel: 'Unlink Google',
      variant: 'danger',
    });
    if (!ok) return;
    setIsUnlinkingGoogle(true);
    try {
      const { error } = await supabase.auth.unlinkIdentity(
        googleIdentity as unknown as Parameters<typeof supabase.auth.unlinkIdentity>[0]
      );
      if (error) throw error;
      setIdentities((prev) => prev.filter((item) => item.provider !== 'google'));
      setIdentitiesReloadSeq((n) => n + 1);
      setGoogleLinkStatus({ type: 'success', text: 'Google account unlinked.' });
      showToast({ type: 'success', message: 'Google account unlinked.' });
    } catch (err) {
      const text =
        err instanceof Error && err.message
          ? err.message
          : 'Could not unlink Google right now. Please try again.';
      setGoogleLinkStatus({ type: 'error', text });
      showToast({ type: 'error', message: text });
    } finally {
      setIsUnlinkingGoogle(false);
    }
  };

  const handleConnectGoogle = async () => {
    setGoogleLinkStatus(null);
    if (!isSupabaseConfigured()) {
      setGoogleLinkStatus({
        type: 'error',
        text: 'Authentication service is not configured in this environment.',
      });
      return;
    }

    setIsLinkingGoogle(true);
    try {
      const redirectUrl = new URL('/auth/callback', window.location.origin);
      redirectUrl.searchParams.set('next', '/profile/edit');

      const { error } = await supabase.auth.linkIdentity({
        provider: 'google',
        options: {
          redirectTo: redirectUrl.toString(),
        },
      });
      if (error) {
        const msg = error.message.toLowerCase();
        if (
          msg.includes('already') ||
          msg.includes('identity_already_exists')
        ) {
          throw new Error(
            'That Google account is already connected to another DD oodle account.'
          );
        }
        throw new Error(error.message);
      }
    } catch (err) {
      setGoogleLinkStatus({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to connect Google account right now.',
      });
      setIsLinkingGoogle(false);
    }
  };

  const pwStrength = useMemo(
    () => getPasswordStrength(newPassword),
    [newPassword]
  );
  const pwErrors = useMemo(() => {
    const errs: { new?: string; confirm?: string } = {};
    if (!newPassword) {
      errs.new = 'Enter a new password.';
    } else if (!pwStrength.isValid) {
      errs.new =
        'Use 8+ chars with uppercase, lowercase, number, and symbol (@$!%*?&.#^_-).';
    }
    if (!confirmNewPassword) {
      errs.confirm = 'Confirm your new password.';
    } else if (confirmNewPassword !== newPassword) {
      errs.confirm = 'Passwords do not match.';
    }
    return errs;
  }, [newPassword, confirmNewPassword, pwStrength.isValid]);

  const handlePasswordUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwSubmitAttempted(true);
    setPasswordStatus(null);
    if (pwErrors.new || pwErrors.confirm) return;
    if (!isSupabaseConfigured()) {
      setPasswordStatus({
        type: 'error',
        text: 'Authentication is not configured in this environment.',
      });
      return;
    }
    setIsUpdatingPassword(true);
    try {
      const { error } = await supabase.auth.updateUser({
        password: newPassword,
      });
      if (error) throw error;
      setNewPassword('');
      setConfirmNewPassword('');
      setPwTouched({});
      setPwSubmitAttempted(false);
      setPasswordStatus({
        type: 'success',
        text: 'Password updated successfully.',
      });
      // v27a: a new password may add an email identity, unlocking "Unlink Google"
      setIdentitiesReloadSeq((n) => n + 1);
    } catch (err) {
      setPasswordStatus({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Could not update password. Re-sign in and try again.',
      });
    } finally {
      setIsUpdatingPassword(false);
    }
  };

  const isFormValid = Object.keys(fieldErrors).length === 0;
  const showError = (key: string): string | null =>
    touched[key] || submitAttempted ? fieldErrors[key] || null : null;

  // v26b: picking a photo opens the circular Crop & Zoom modal first
  const handleAvatarFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMessage(null);
    setCropSourceFile(file);
  };

  const stageAvatarFile = async (file: File) => {
    setErrorMessage(null);
    setSuccessMessage(null);
    setAvatarInfo(null);
    setIsUploadingAvatar(true);

    try {
      const compressed = await compressAvatarToWebp(file);
      const webpFile = new File([compressed.blob], compressed.fileName, {
        type: compressed.mimeType,
      });
      stagedAvatar.clearAll();
      stagedAvatar.stageFiles([webpFile]);
      setAvatarInfo(
        `Ready to save (${compressed.compressedKb} KB WebP, ${compressed.width}×${compressed.height}px). Click Save Changes to upload.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Could not prepare profile photo. Please try again.'
      );
    } finally {
      setIsUploadingAvatar(false);
      setCropSourceFile(null);
    }
  };

  const handleNavigateBack = async () => {
    if (!isDirty) {
      router.push('/profile');
      return;
    }

    const discard = await confirm({
      title: 'Discard unsaved profile changes?',
      description:
        'You have unsaved edits on your profile. Leaving now will discard them.',
      confirmLabel: 'Discard Changes',
      cancelLabel: 'Keep Editing',
      variant: 'danger',
    });
    if (discard) {
      stagedAvatar.clearAll();
      router.push('/profile');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitAttempted(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    if (!isFormValid) {
      setErrorMessage('Please fix the highlighted fields before saving.');
      return;
    }

    const accepted = await confirm({
      title: 'Save profile changes?',
      description:
        'Your updated name, contact number, locality, avatar, and social links will be saved to your DD oodle account.',
      confirmLabel: 'Save Changes',
      cancelLabel: 'Review Again',
      variant: 'info',
    });
    if (!accepted) return;

    setIsSaving(true);

    const cleanName = fullName.trim();
    const cleanUsername = formatUsername(username);
    const normalizedPhone = phone.trim()
      ? normalizePhoneToE164(phone) || phone.trim()
      : '';
    const socialPayload: Record<string, string> = {};
    for (const key of ['WhatsApp', 'Instagram', 'Facebook', 'Website'] as const) {
      const val = socials[key].trim();
      if (val) socialPayload[key] = val;
    }

    let uploadedAvatarPaths: string[] = [];
    let sessionAccessToken: string | undefined;
    try {
      let nextAvatarUrl = avatarUrl.trim();
      if (isSupabaseConfigured()) {
        const { data: sessionData } = await supabase.auth.getSession();
        sessionAccessToken = sessionData?.session?.access_token;
        const user = sessionData?.session?.user ?? authUser;
        if (!user?.id) {
          throw new Error('You must be signed in to update your profile.');
        }

        if (stagedAvatar.items.length > 0) {
          const uploaded = await stagedAvatar.uploadAll({
            entityType: 'profile',
            entityId: user.id,
            accessToken: sessionAccessToken,
          });
          uploadedAvatarPaths = uploaded.storagePaths;
          if (uploaded.urls[0]) {
            nextAvatarUrl = uploaded.urls[0];
          }
        }

        const resolvedHubUuid = isRealHubUuid(activeHubId)
          ? activeHubId
          : null;
        const { error: dbError } = await guardWrite(supabase
          .from('profiles')
          .update({
            full_name: cleanName,
            username: cleanUsername || null,
            phone: normalizedPhone || null,
            preferred_locality: preferredLocality || null,
            ...(selectedLocalityId
              ? {
                  default_locality_id: selectedLocalityId,
                  locality_id: selectedLocalityId,
                }
              : {}),
            ...(resolvedHubUuid ? { default_hub_id: resolvedHubUuid } : {}),
            bio: bio.trim() || null,
            avatar_url: nextAvatarUrl || null,
            social_links: socialPayload,
            updated_at: new Date().toISOString(),
          })
          .eq('id', user.id).select(), 'Profiles');

        if (dbError) {
          throw new Error(
            dbError.message.includes('username')
              ? 'That @username is already taken. Please choose another.'
              : dbError.message
          );
        }

        // v38b (MEDIA-X2): promote the new avatar so the daily purge-media cron keeps it
        await bindSavedEntityImage(
          'avatar',
          user.id,
          uploadedAvatarPaths[0],
          !nextAvatarUrl
        );

        await supabase.auth.updateUser({
          data: {
            full_name: cleanName,
            avatar_url: nextAvatarUrl || null,
            phone: normalizedPhone || null,
          },
        });
      } else if (stagedAvatar.items[0]?.previewUrl) {
        nextAvatarUrl = stagedAvatar.items[0].previewUrl;
      }

      setAvatarUrl(nextAvatarUrl);
      stagedAvatar.clearAll();

      const optimisticPayload: OptimisticProfilePayload = {
        userId: authUser?.id,
        fullName: cleanName,
        phone: normalizedPhone,
        avatarUrl: nextAvatarUrl,
        socialLinks: socialPayload,
      };
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(
            OPTIMISTIC_PROFILE_STORAGE_KEY,
            JSON.stringify(optimisticPayload)
          );
        } catch {
          // ignore storage errors
        }
        window.dispatchEvent(
          new CustomEvent('printswift:profile-updated', {
            detail: optimisticPayload,
          })
        );
      }

      const savedSnapshot = JSON.stringify({
        fullName,
        username,
        phone,
        preferredLocality,
        selectedLocalityId,
        bio,
        avatarUrl: nextAvatarUrl,
        socials,
      });
      setInitialSnapshot(savedSnapshot);
      setSuccessMessage('Profile saved successfully.');
      showToast({ type: 'success', message: 'Profile saved successfully.' });
    } catch (err) {
      if (uploadedAvatarPaths.length > 0) {
        await stagedAvatar.rollback(uploadedAvatarPaths, sessionAccessToken);
      }
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to save profile changes right now.';
      setErrorMessage(msg);
      showToast({ type: 'error', message: msg });
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoadingProfile) {
    return <ProfileSkeleton />;
  }

  return (
    <main className="w-full max-w-2xl mx-auto px-4 sm:px-6 pt-5 pb-20 lg:pb-12 bg-[var(--ps-bg)] text-[var(--ps-text)] space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => void handleNavigateBack()}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 text-xs font-bold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to Profile</span>
        </button>
        {isDirty && (
          <span className="rounded-lg bg-amber-500/15 px-2.5 py-1 text-[11px] font-bold text-amber-700 dark:text-amber-300">
            Unsaved changes
          </span>
        )}
      </div>

      <form
        onSubmit={handleSaveProfile}
        noValidate
        className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 sm:p-6 space-y-5 shadow-xs"
      >
        <div>
          <h1 className="text-xl font-extrabold tracking-tight text-[var(--ps-text)]">
            Edit Profile
          </h1>
          <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
            Update your photo, Churachandpur locality, +91 mobile number, and
            verified https:// social links.
          </p>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}


        {/* WebP Avatar Upload Section (<= 150 KB, max 512px square) */}
        <AvatarCropModal
          file={cropSourceFile}
          isApplying={isUploadingAvatar}
          onCancel={() => {
            if (!isUploadingAvatar) setCropSourceFile(null);
          }}
          onApply={(cropped) => stageAvatarFile(cropped)}
        />
        <div
          data-testid="profile-avatar-section"
          className="flex flex-row items-center gap-4 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4"
        >
          <div className="relative h-20 w-20 shrink-0">
            {stagedAvatar.items[0]?.previewUrl || avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={stagedAvatar.items[0]?.previewUrl || avatarUrl}
                alt={fullName || 'Avatar preview'}
                referrerPolicy="no-referrer"
                className="h-20 w-20 rounded-full object-cover border-2 border-[var(--ps-accent)]/40"
              />
            ) : (
              <div className="flex h-20 w-20 items-center justify-center rounded-full bg-[var(--ps-accent)]/15 text-[var(--ps-accent)]">
                <User className="h-8 w-8" />
              </div>
            )}
          </div>

          <div className="flex-1 min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleAvatarFileSelected}
                className="hidden"
              />
              <button
                type="button"
                disabled={isUploadingAvatar || isSaving}
                onClick={() => fileInputRef.current?.click()}
                data-testid="profile-avatar-upload-btn"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 disabled:opacity-60 cursor-pointer"
              >
                {isUploadingAvatar ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Optimizing WebP…</span>
                  </>
                ) : (
                  <>
                    <Camera className="h-4 w-4" />
                    <span>Change Photo</span>
                  </>
                )}
              </button>

              {(stagedAvatar.items.length > 0 || avatarUrl) && (
                <button
                  type="button"
                  onClick={() => {
                    stagedAvatar.clearAll();
                    setAvatarUrl('');
                    setAvatarInfo('Photo removed. Click Save Changes to confirm.');
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Remove</span>
                </button>
              )}
            </div>
            <p className="text-[11px] text-[var(--ps-text-muted)]">
              {avatarInfo ||
                'Pick a photo, crop & zoom it, and we compress it to ≤150 KB WebP (512×512).'}
            </p>
          </div>
        </div>

        {/* Identity Fields */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="space-y-1">
            <label
              htmlFor="profile-edit-fullname"
              className="block text-xs font-bold text-[var(--ps-text)]"
            >
              Full Name <span className="text-rose-500">*</span>
            </label>
            <input
              id="profile-edit-fullname"
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              onBlur={() => markTouched('fullName')}
              className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-sm text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-accent)]/25"
            />
            {showError('fullName') && (
              <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                {showError('fullName')}
              </p>
            )}
          </div>

          <div className="space-y-1">
            <label
              htmlFor="profile-edit-username"
              className="block text-xs font-bold text-[var(--ps-text)]"
            >
              Username Handle
            </label>
            <div className="relative">
              <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-[var(--ps-text-muted)]">
                @
              </span>
              <input
                id="profile-edit-username"
                type="text"
                value={username}
                onChange={(e) => setUsername(formatUsername(e.target.value))}
                onBlur={() => markTouched('username')}
                placeholder="lamka_member"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-8 pr-3.5 text-sm font-mono text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-accent)]/25"
              />
            </div>
            {showError('username') && (
              <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                {showError('username')}
              </p>
            )}
          </div>
        </div>

        {/* Contact +91 & Preferred Locality */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <PhoneInput
              label="Mobile Number (+91)"
              value={phone}
              onChange={(val) => {
                setPhone(val);
                markTouched('phone');
              }}
              error={showError('phone') || undefined}
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="profile-edit-locality"
              className="block text-xs font-bold text-[var(--ps-text)]"
            >
              Preferred Locality ({activeHub?.name || 'Churachandpur'})
            </label>
            <LocalityTreeSelect
              id="profile-edit-locality"
              testId="profile-edit-locality"
              label={`Preferred Locality (${activeHub?.name || 'Churachandpur'})`}
              hideLabel
              hubId={isRealHubUuid(activeHubId) ? activeHubId : null}
              hubName={activeHub?.name || 'Lamka'}
              value={preferredLocality}
              valueMode="display_name"
              onChange={(val, node) => {
                setPreferredLocality(node?.display_name || val);
                setSelectedLocalityId(node?.id || null);
              }}
              placeholder="Select preferred area or veng"
              showSuggestCta
            />
            <button
              type="button"
              onClick={() => setSuggestLocalityOpen(true)}
              className="inline-flex min-h-[36px] items-center gap-1 text-[11px] font-semibold text-[var(--ps-accent)] hover:underline cursor-pointer"
            >
              Can&apos;t find your locality? Suggest one
            </button>
          </div>
        </div>

        {/* Short Bio */}
        <div className="space-y-1">
          <label
            htmlFor="profile-edit-bio"
            className="block text-xs font-bold text-[var(--ps-text)]"
          >
            Short Bio (Optional)
          </label>
          <textarea
            id="profile-edit-bio"
            rows={3}
            maxLength={280}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder="Share a short note about yourself or your Churachandpur services…"
            className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 text-sm text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-accent)]/25"
          />
        </div>

        {/* Validated Social & Contact Links */}
        <div
          id="socials"
          className="scroll-mt-20 space-y-3 pt-2 border-t border-[var(--ps-border)]"
        >
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-[var(--ps-accent)]" />
            <h2 className="text-sm font-bold text-[var(--ps-text)]">
              Social &amp; Contact Links
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {(
              [
                {
                  key: 'WhatsApp',
                  placeholder: '+919862000000 or https://wa.me/919862000000',
                },
                {
                  key: 'Instagram',
                  placeholder: '@yourhandle or https://instagram.com/yourhandle',
                },
                {
                  key: 'Facebook',
                  placeholder: '@yourpage or https://facebook.com/yourpage',
                },
                {
                  key: 'Website',
                  placeholder: 'https://yourbusiness.in',
                },
              ] as const
            ).map(({ key, placeholder }) => {
              const errKey = `social_${key}`;
              return (
                <div key={key} className="space-y-1">
                  <label
                    htmlFor={`profile-social-${key}`}
                    className="block text-xs font-bold text-[var(--ps-text-muted)]"
                  >
                    {key}
                  </label>
                  <input
                    id={`profile-social-${key}`}
                    type={key === 'Website' ? 'url' : 'text'}
                    value={socials[key]}
                    onChange={(e) =>
                      setSocials((prev) => ({
                        ...prev,
                        [key]: e.target.value,
                      }))
                    }
                    onBlur={() => markTouched(errKey)}
                    placeholder={placeholder}
                    className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-accent)]/25"
                  />
                  {showError(errKey) && (
                    <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                      {showError(errKey)}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Submit / Cancel Footer */}
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2 border-t border-[var(--ps-border)]">
          <button
            type="button"
            onClick={() => void handleNavigateBack()}
            disabled={isSaving}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving || isUploadingAvatar}
            data-testid="profile-edit-save-btn"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--ps-accent)] px-5 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs hover:opacity-95 disabled:opacity-60 cursor-pointer"
          >
            {isSaving ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Saving…</span>
              </>
            ) : (
              <>
                <Save className="h-4 w-4" />
                <span>Save Profile Changes</span>
              </>
            )}
          </button>
        </div>
      </form>

      {/* Account Password & Connected Google Sign-In (#security) */}
      <form
        id="security"
        onSubmit={handlePasswordUpdate}
        noValidate
        className="scroll-mt-20 mt-6 space-y-4 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 sm:p-6 shadow-xs"
      >
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-[var(--ps-accent)]" />
          <h2 className="text-sm font-bold text-[var(--ps-text)]">
            Password &amp; Security
          </h2>
        </div>

        {/* Connected Google Sign-In */}
        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <GoogleGIcon className="h-4 w-4 shrink-0" />
                <span className="text-xs font-bold text-[var(--ps-text)]">
                  Google Sign-In
                </span>
                {googleIdentity && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                    <ShieldCheck className="h-3 w-3" />
                    Google Connected
                  </span>
                )}
              </div>
              <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
                {googleIdentity
                  ? googleLinkedEmail
                    ? `Linked to ${googleLinkedEmail}. You can sign in using Google or your email password.`
                    : 'Your Google account is linked for 1-tap sign-in.'
                  : 'Connect Google to access this same account with 1-tap Google sign-in.'}
              </p>
            </div>

            {isLoadingIdentities ? (
              <div className="h-11 w-40 rounded-xl dd-shimmer shrink-0" />
            ) : !googleIdentity ? (
              <button
                type="button"
                onClick={() => void handleConnectGoogle()}
                disabled={isLinkingGoogle}
                data-testid="profile-connect-google-btn"
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-60 cursor-pointer"
              >
                {isLinkingGoogle ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-[var(--ps-accent)]" />
                    <span>Connecting…</span>
                  </>
                ) : (
                  <>
                    <GoogleGIcon className="h-4 w-4 shrink-0" />
                    <span>Connect Google Account</span>
                  </>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleUnlinkGoogle()}
                disabled={isUnlinkingGoogle}
                aria-disabled={!canUnlinkGoogle}
                data-testid="profile-unlink-google-btn"
                className={`inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl border px-4 text-xs font-bold disabled:opacity-60 cursor-pointer ${
                  canUnlinkGoogle
                    ? 'border-rose-500/35 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:text-rose-300'
                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                }`}
              >
                {isUnlinkingGoogle ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Unlinking…</span>
                  </>
                ) : (
                  <span>Unlink Google</span>
                )}
              </button>
            )}
          </div>

          {googleIdentity && !isLoadingIdentities && !canUnlinkGoogle && (
            <p
              data-testid="profile-unlink-google-guard"
              className="text-[11px] text-amber-700 dark:text-amber-300"
            >
              Google is your only sign-in method. Set a password below to enable unlinking.
            </p>
          )}

          {googleLinkStatus && (
            <div
              role={googleLinkStatus.type === 'error' ? 'alert' : 'status'}
              className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
                googleLinkStatus.type === 'error'
                  ? 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {googleLinkStatus.type === 'error' ? (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span>{googleLinkStatus.text}</span>
            </div>
          )}
        </div>

        {passwordStatus && (
          <div
            role={passwordStatus.type === 'error' ? 'alert' : 'status'}
            className={`flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
              passwordStatus.type === 'error'
                ? 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            {passwordStatus.type === 'error' ? (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <span>{passwordStatus.text}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label
              htmlFor="profile-new-password"
              className="block text-xs font-bold text-[var(--ps-text)]"
            >
              New Password
            </label>
            <div className="relative">
              <input
                id="profile-new-password"
                type={showNewPassword ? 'text' : 'password'}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                onBlur={() => setPwTouched((p) => ({ ...p, new: true }))}
                placeholder="8+ chars, upper, lower, number, symbol"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-3.5 pr-11 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-accent)]/25"
              />
              <button
                type="button"
                onClick={() => setShowNewPassword((p) => !p)}
                aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                className="absolute right-1 top-1/2 -translate-y-1/2 flex h-10 w-10 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
              >
                {showNewPassword ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
            {(pwTouched.new || pwSubmitAttempted) && pwErrors.new && (
              <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                {pwErrors.new}
              </p>
            )}
          </div>

          <div className="space-y-1">
            <label
              htmlFor="profile-confirm-password"
              className="block text-xs font-bold text-[var(--ps-text)]"
            >
              Confirm New Password
            </label>
            <input
              id="profile-confirm-password"
              type={showNewPassword ? 'text' : 'password'}
              autoComplete="new-password"
              value={confirmNewPassword}
              onChange={(e) => setConfirmNewPassword(e.target.value)}
              onBlur={() => setPwTouched((p) => ({ ...p, confirm: true }))}
              placeholder="Re-enter new password"
              className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-accent)]/25"
            />
            {(pwTouched.confirm || pwSubmitAttempted) && pwErrors.confirm && (
              <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                {pwErrors.confirm}
              </p>
            )}
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isUpdatingPassword}
            data-testid="profile-update-password-btn"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-60 cursor-pointer"
          >
            {isUpdatingPassword ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Updating Password…</span>
              </>
            ) : (
              <>
                <KeyRound className="h-4 w-4 text-[var(--ps-accent)]" />
                <span>Update Password</span>
              </>
            )}
          </button>
        </div>
      </form>

      {confirmDialog}
      <SuggestLocalityModal
        open={suggestLocalityOpen}
        onClose={() => setSuggestLocalityOpen(false)}
        defaultHubId={activeHub?.id || null}
      />
    </main>
  );
}

export default function ProfileEditPage() {
  return <ProfileEditContent />;
}
