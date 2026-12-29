import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { spring, timed } from '../lib/motion';
import { AlertTriangle, Bell, Check, Loader2, X } from '../components/ui/icons';

/** `progress` stays until it is dismissed, and so does a message with an action. */
export type ToastVariant = 'success' | 'error' | 'info' | 'progress';

interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: string;
  message: string;
  variant: ToastVariant;
  action?: ToastAction;
}

interface ToastContextValue {
  /** Shows a message and gives its id, for `dismiss`. */
  toast: (message: string, variant?: ToastVariant, action?: ToastAction) => string;
  dismiss: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);
const TOAST_DURATION_MS = 4200;
/** A longer message takes the whole width, with its button below. */
const BESIDE_A_BUTTON = 60;

const staysOpen = ({ variant, action }: Pick<ToastItem, 'variant' | 'action'>) =>
  variant === 'progress' || Boolean(action);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());
  const lastToastRef = useRef<{ key: string; at: number; id: string } | null>(null);
  const reducedMotion = useReducedMotion();

  const dismiss = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback((message: string, variant: ToastVariant = 'info', action?: ToastAction) => {
    const id = crypto.randomUUID();
    if (staysOpen({ variant, action })) {
      setToasts((prev) => [...prev.slice(-3), { id, message, variant, action }]);
      return id;
    }

    const dedupeKey = `${variant}:${message}`;
    const now = Date.now();
    if (lastToastRef.current?.key === dedupeKey && now - lastToastRef.current.at < 2000) {
      return lastToastRef.current.id;
    }
    lastToastRef.current = { key: dedupeKey, at: now, id };

    setToasts((prev) => [...prev.slice(-3), { id, message, variant }]);
    const timer = window.setTimeout(() => {
      timersRef.current.delete(id);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, TOAST_DURATION_MS);
    timersRef.current.set(id, timer);
    return id;
  }, []);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);

  const value = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className="toast-stack"
        role="region"
        aria-live="polite"
        aria-label="Notifications"
      >
        <AnimatePresence initial={false} mode="popLayout">
          {toasts.map((t) => {
            const Icon =
              t.variant === 'success'
                ? Check
                : t.variant === 'error'
                  ? AlertTriangle
                  : t.variant === 'progress'
                    ? Loader2
                    : Bell;
            return (
              <motion.div
                key={t.id}
                layout={!reducedMotion}
                initial={reducedMotion ? { opacity: 1 } : { opacity: 0, x: 20, scale: 0.96 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                exit={{ ...(reducedMotion ? { opacity: 0 } : { opacity: 0, x: 20, scale: 0.96 }), transition: timed(reducedMotion, 'fast') }}
                transition={spring(reducedMotion)}
                className={`toast toast--${t.variant}${t.action && t.message.length > BESIDE_A_BUTTON ? ' toast--long' : ''}`}
                role="status"
              >
                <span className="toast__icon" aria-hidden="true">
                  <Icon size={14} className={t.variant === 'progress' ? 'animate-spin' : undefined} />
                </span>
                <span className="toast__message">{t.message}</span>
                {t.action && (
                  <button
                    type="button"
                    className="ui-button ui-button--secondary ui-button--sm"
                    onClick={() => {
                      dismiss(t.id);
                      t.action!.onClick();
                    }}
                  >
                    {t.action.label}
                  </button>
                )}
                <button
                  type="button"
                  className="toast__dismiss"
                  aria-label="Dismiss notification"
                  onClick={() => dismiss(t.id)}
                >
                  <X size={14} aria-hidden="true" />
                </button>
                {!reducedMotion && !staysOpen(t) && (
                  <motion.span
                    className="toast__timer"
                    aria-hidden="true"
                    initial={{ scaleX: 1 }}
                    animate={{ scaleX: 0 }}
                    transition={{ duration: TOAST_DURATION_MS / 1000, ease: 'linear' }}
                  />
                )}
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
