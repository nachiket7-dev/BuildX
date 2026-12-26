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
import { AlertTriangle, Bell, Check, X } from '../components/ui/icons';

export type ToastVariant = 'success' | 'error' | 'info';

export interface ToastItem {
  id: string;
  message: string;
  variant: ToastVariant;
}

interface ToastContextValue {
  toast: (message: string, variant?: ToastVariant) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);
const TOAST_DURATION_MS = 4200;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());
  const lastToastRef = useRef<{ key: string; at: number } | null>(null);
  const reducedMotion = useReducedMotion();

  const dismiss = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback((message: string, variant: ToastVariant = 'info') => {
    const dedupeKey = `${variant}:${message}`;
    const now = Date.now();
    if (lastToastRef.current?.key === dedupeKey && now - lastToastRef.current.at < 2000) {
      return;
    }
    lastToastRef.current = { key: dedupeKey, at: now };

    const id = crypto.randomUUID();
    setToasts((prev) => [...prev.slice(-3), { id, message, variant }]);
    const timer = window.setTimeout(() => {
      timersRef.current.delete(id);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, TOAST_DURATION_MS);
    timersRef.current.set(id, timer);
  }, []);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);

  const value = useMemo(() => ({ toast }), [toast]);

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
                  : Bell;
            return (
              <motion.div
                key={t.id}
                layout={!reducedMotion}
                initial={reducedMotion ? { opacity: 1 } : { opacity: 0, x: 20, scale: 0.96 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                exit={{ ...(reducedMotion ? { opacity: 0 } : { opacity: 0, x: 20, scale: 0.96 }), transition: timed(reducedMotion, 'fast') }}
                transition={spring(reducedMotion)}
                className={`toast toast--${t.variant}`}
                role="status"
              >
                <span className="toast__icon" aria-hidden="true">
                  <Icon size={14} />
                </span>
                <span className="toast__message">{t.message}</span>
                <button
                  type="button"
                  className="toast__dismiss"
                  aria-label="Dismiss notification"
                  onClick={() => dismiss(t.id)}
                >
                  <X size={14} aria-hidden="true" />
                </button>
                {!reducedMotion && (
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
