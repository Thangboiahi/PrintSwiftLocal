'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  MessageSquare,
  Send,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { useUniversalAction } from '@/components/actions/UniversalActionProvider';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/ToastProvider';
import { PhoneInputWithCountry } from '@/components/ui/PhoneInputWithCountry';
import { isValidCountryPhone } from '@/components/ui/PhoneInput';
import { EMAIL_REGEX } from '@/lib/validators';
import { trackAppEvent } from '@/lib/analytics/track';
import { openAssistantChannel } from '@/lib/assistant/assistant-bus';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';

export interface EnquiryFormProps {
  listingId: string;
  listingTitle?: string;
  /** Compact embedded mode inside Explore drawer, Fullscreen HUD, or UniversalActionModal. */
  embedded?: boolean;
}

export function triggerOpenOwnerMessagingCenter() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('printswift:open-messages'));
  }
}

export function EnquiryForm({
  listingId,
  listingTitle,
  embedded = false,
}: EnquiryFormProps) {
  const { setActionDirty } = useUniversalAction();
  const [senderName, setSenderName] = useState('');
  const [senderContact, setSenderContact] = useState('');
  const [message, setMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const { confirm: confirmEnquiry, dialog: confirmEnquiryDialog } =
    useConfirmDialogState();

  const isDirty =
    !isSubmitted &&
    (senderName.trim().length > 0 ||
      senderContact.trim().length > 0 ||
      message.trim().length > 0);

  useEffect(() => {
    setActionDirty(isDirty);
    return () => setActionDirty(false);
  }, [isDirty, setActionDirty]);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMessage(null);

    const trimmedName = senderName.trim();
    const trimmedContact = senderContact.trim();
    const trimmedMessage = message.trim();

    if (!trimmedName || !trimmedContact || !trimmedMessage) {
      setErrorMessage(
        'Please complete your name, phone or email contact, and enquiry message.'
      );
      return;
    }

    const isEmailContact = trimmedContact.includes('@');
    if (
      (isEmailContact && !EMAIL_REGEX.test(trimmedContact)) ||
      (!isEmailContact && !isValidCountryPhone(trimmedContact))
    ) {
      setErrorMessage(
        isEmailContact
          ? 'Please enter a valid email address.'
          : 'Please enter a valid 10-digit Indian mobile number (+91) or email.'
      );
      return;
    }

    const ok = await confirmEnquiry({
      title: `Send enquiry to ${listingTitle || 'this listing'}?`,
      description: `Your name (${trimmedName}), contact (${trimmedContact}), and message will be shared with the business owner.`,
      confirmLabel: 'Confirm & Send',
      cancelLabel: 'Review',
      variant: 'info',
    });
    if (!ok) return;

    setIsSubmitting(true);

    let isSignedIn = false;
    try {
      if (isSupabaseConfigured()) {
        const { data: sessionData } = await supabase.auth.getSession();
        isSignedIn = Boolean(sessionData?.session?.user?.id);
        const { error } = await supabase.from('enquiries').insert({
          listing_id: listingId,
          sender_name: trimmedName,
          // v38b (L-08): live table has sender_phone / sender_email (no sender_contact)
          sender_phone: isEmailContact ? null : trimmedContact,
          sender_email: isEmailContact ? trimmedContact : null,
          message: trimmedMessage,
          status: 'new',
        });

        if (error) {
          throw new Error(error.message);
        }
      }

      trackAppEvent({
        event_type: 'enquiry_submit',
        feature_area: 'listings',
        target_id: listingId,
      });
      emitBadgesRefresh('enquiry_created');

      setIsSubmitted(true);
      toast.success(
        isSignedIn
          ? `Enquiry delivered to ${listingTitle || 'the listing owner'}. Track replies in Pocket Hub → Enquiries.`
          : `Enquiry delivered to ${listingTitle || 'the listing owner'}. The owner will contact you on the phone or email you shared.`
      );
      setSenderName('');
      setSenderContact('');
      setMessage('');
    } catch (err) {
      const nextErr =
        err instanceof Error
          ? err.message
          : 'Unable to send your enquiry right now. Please try again.';
      setErrorMessage(nextErr);
      toast.error(nextErr);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <section
      data-testid="listing-enquiry-form-section"
      className={
        embedded
          ? 'relative w-full min-w-0 max-w-none overflow-x-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 sm:p-4 shadow-xs space-y-3'
          : 'relative rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-6 shadow-xs space-y-4'
      }
    >

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ps-border)] pb-3">
        <div className="flex items-center gap-2 min-w-0">
          <MessageSquare className="h-4 w-4 sm:h-5 sm:w-5 shrink-0 text-[var(--ps-accent)]" />
          <h2 className="text-sm sm:text-base font-bold text-[var(--ps-text)]">
            Send an Enquiry to the Listing Owner
          </h2>
        </div>
        {!embedded && listingTitle && (
          <span className="text-xs font-medium text-[var(--ps-text-muted)] truncate max-w-xs">
            Re: {listingTitle}
          </span>
        )}
      </div>

      {isSubmitted ? (
        <div
          role="status"
          data-testid="enquiry-success-banner"
          className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-5 text-xs space-y-3"
        >
          <div className="flex items-center gap-2 font-bold text-emerald-700 dark:text-emerald-300 text-sm">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>Enquiry Sent Successfully</span>
          </div>
          <p className="text-[var(--ps-text-muted)] leading-relaxed">
            Your message has been delivered to the listing owner. They will
            reach out to you via the contact details you provided.
          </p>
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() =>
                openAssistantChannel({
                  channel: 'enquiries',
                })
              }
              data-testid="enquiry-open-pocket-hub-btn"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 py-2 text-xs font-bold text-[var(--ps-accent-fg)] shadow-2xs transition hover:opacity-95 cursor-pointer"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              <span>Track in Pocket Hub</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <Link
              href="/messages"
              data-testid="enquiry-view-messages-link"
              onClick={() => triggerOpenOwnerMessagingCenter()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-2 text-xs font-semibold text-[var(--ps-text)] transition hover:bg-[var(--ps-surface-alt)]"
            >
              <span>All Messages</span>
            </Link>
            <button
              type="button"
              onClick={() => setIsSubmitted(false)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-2 text-xs font-semibold text-[var(--ps-text)] transition hover:bg-[var(--ps-surface-alt)] cursor-pointer"
            >
              <span>Send Another Message</span>
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4 text-xs" noValidate>
          {errorMessage && (
            <div
              role="alert"
              data-testid="enquiry-error-banner"
              className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs font-medium text-rose-700 dark:text-rose-300"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          <div className={embedded ? 'grid grid-cols-1 gap-3' : 'grid grid-cols-1 gap-4 sm:grid-cols-2'}>
            <div className="space-y-1.5">
              <label
                htmlFor="enquiry-sender-name"
                className="block font-bold text-[var(--ps-text)]"
              >
                Your Name <span className="text-rose-500">*</span>
              </label>
              <input
                id="enquiry-sender-name"
                type="text"
                required
                value={senderName}
                onChange={(e) => setSenderName(e.target.value)}
                placeholder="e.g., Thangboi Haokip"
                disabled={isSubmitting}
                className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)] disabled:opacity-60"
              />
            </div>

            <div className="space-y-1.5">
              <PhoneInputWithCountry
                id="enquiry-sender-contact"
                label="Phone / WhatsApp Number"
                required
                value={senderContact}
                onChange={(next) => setSenderContact(next)}
                disabled={isSubmitting}
                testId="enquiry-phone-input"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="enquiry-message"
              className="block font-bold text-[var(--ps-text)]"
            >
              Message <span className="text-rose-500">*</span>
            </label>
            <textarea
              id="enquiry-message"
              rows={4}
              required
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Write your question about availability, pricing, or inspection timings..."
              disabled={isSubmitting}
              className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)] disabled:opacity-60"
            />
          </div>

          <div className="flex items-center justify-end pt-1">
            <button
              type="submit"
              disabled={isSubmitting}
              data-testid="enquiry-submit-btn"
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--ps-accent)] px-5 py-2.5 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs transition hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)] disabled:opacity-60"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Sending Enquiry...</span>
                </>
              ) : (
                <>
                  <Send className="h-3.5 w-3.5" />
                  <span>Send Enquiry</span>
                </>
              )}
            </button>
          </div>
        </form>
      )}
      {confirmEnquiryDialog}
    </section>
  );
}

export default EnquiryForm;
