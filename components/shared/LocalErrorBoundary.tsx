'use client';

import React, { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';

export interface LocalErrorBoundaryProps {
  children: ReactNode;
  /** Short label used in the fallback heading, e.g. "Image editor". */
  contextLabel?: string;
  /** Called when the user dismisses the fallback (e.g. close the modal). */
  onReset?: () => void;
  /** Optional custom fallback. When omitted a compact inline card renders. */
  fallback?: (reset: () => void) => ReactNode;
}

interface LocalErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

/**
 * Scoped error boundary for self-contained widgets (modals, editors, panels).
 * Unlike GlobalErrorBoundary it never reloads the page: a failure inside the
 * wrapped subtree is contained and the surrounding workspace stays usable.
 */
export class LocalErrorBoundary extends Component<
  LocalErrorBoundaryProps,
  LocalErrorBoundaryState
> {
  state: LocalErrorBoundaryState = { hasError: false, errorMessage: null };

  static getDerivedStateFromError(error: Error): LocalErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected error.',
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error(
      `[LocalErrorBoundary${this.props.contextLabel ? `:${this.props.contextLabel}` : ''}]`,
      error,
      errorInfo
    );
  }

  reset = (): void => {
    this.setState({ hasError: false, errorMessage: null });
    this.props.onReset?.();
  };

  render(): ReactNode {
    if (!this.state.hasError) return this.props.children;
    if (this.props.fallback) return this.props.fallback(this.reset);

    return (
      <div
        role="alert"
        data-testid="local-error-boundary-fallback"
        className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-4 text-[var(--ps-text)]"
      >
        <div className="flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 shrink-0 text-rose-500" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold">
              {this.props.contextLabel
                ? `${this.props.contextLabel} hit a snag`
                : 'Something went wrong'}
            </p>
            <p className="mt-1 text-xs text-[var(--ps-text-muted)] break-words">
              {this.state.errorMessage}
            </p>
            <button
              type="button"
              onClick={this.reset}
              className="mt-3 inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 text-xs font-semibold cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      </div>
    );
  }
}

export default LocalErrorBoundary;
