interface ErrorBannerProps {
  message: string;
  onDismiss: () => void;
  onRetry?: () => void;
}

export function ErrorBanner({ message, onDismiss, onRetry }: ErrorBannerProps) {
  return (
    <div
      role="alert"
      className="mb-6 max-w-3xl w-full mx-auto px-5 py-4 rounded-xl flex items-start gap-3 border"
      style={{
        background: 'var(--color-danger-dim)',
        borderColor: 'rgba(248,113,113,0.25)',
        color: 'var(--color-danger)',
      }}
    >
      <svg className="flex-shrink-0 mt-0.5" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
        <line x1="12" y1="8" x2="12" y2="12" />
        <line x1="12" y1="16" x2="12.01" y2="16" />
      </svg>
      <div className="flex-1 text-sm font-sans leading-relaxed">{message}</div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="flex-shrink-0 px-2.5 py-1 rounded-md border border-red-400/30 bg-red-400/10 hover:bg-red-400/20 text-xs font-sans"
        >
          Retry
        </button>
      )}
      <button
        type="button"
        aria-label="Dismiss error"
        onClick={onDismiss}
        className="flex-shrink-0 p-1.5 -m-1.5 rounded-md opacity-70 hover:opacity-100 hover:bg-red-400/10 transition"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>
    </div>
  );
}
