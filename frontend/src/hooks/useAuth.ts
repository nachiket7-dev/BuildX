import { useQueryClient } from '@tanstack/react-query';
import { useState, useEffect, useCallback, useRef, createContext, useContext } from 'react';
import { fetchAccount, type SignedIn } from '../lib/account';
import { queryKeys } from '../lib/queryKeys';
import { messageOf, Refusal } from '../lib/request';
import { clearSession, forgetDrafts, onSessionEnd, savedSession, savedToken, saveSession, TOKEN_KEY, type User } from '../lib/session';

export type { User };

interface AuthState {
  user: User | null;
  token: string | null;
  /** True once the server has said whether the sign-in of this browser still counts. */
  authReady: boolean;
  /** Why it could not say so. */
  sessionError: string | null;
  retrySession: () => void;
  /** The server has ended the sign-in. Pages stay as they are, so that nothing in them gets lost. */
  ended: boolean;
  /** Came back from GitHub a moment ago, which counts as much as the password. */
  confirmed: boolean;
  /** Takes over what the server says about the account, and the new sign-in if there is one. */
  accept: (answer: SignedIn) => void;
  logout: () => void;
}

export const AuthContext = createContext<AuthState | null>(null);

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

export function useAuthProvider(): AuthState {
  const queryClient = useQueryClient();
  const [{ token, user }, setSession] = useState(savedSession);
  const [authReady, setAuthReady] = useState(!token);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [ended, setEnded] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  /** A sign-in that the server has just given or accepted, so there is no need to ask about it. */
  const accepted = useRef<string | null>(null);
  /** Whose drafts this tab holds: also after a sign-in has ended, until somebody signs in again or out. */
  const latest = useRef({ id: user?.id, ended });
  latest.current = { id: user?.id ?? latest.current.id, ended };

  const accept = useCallback((answer: SignedIn) => {
    const current = answer.token ?? savedToken();
    if (!current) return;
    if (latest.current.id && latest.current.id !== answer.user.id) forgetDrafts();
    accepted.current = current;
    saveSession(current, answer.user);
    setSession({ token: current, user: answer.user });
    // A new sign-in is only as good as the way it came about.
    if (answer.token || answer.confirmed !== undefined) setConfirmed(Boolean(answer.confirmed));
    setEnded(false);
    setAuthReady(true);
  }, []);

  /** Shows this browser as signed out, without touching anything else. */
  const leave = useCallback(() => {
    clearSession();
    setSession({ token: null, user: null });
    setConfirmed(false);
    queryClient.removeQueries({ queryKey: queryKeys.blueprints.all });
  }, [queryClient]);

  const logout = useCallback(() => {
    forgetDrafts();
    leave();
    setEnded(false);
    latest.current = { id: undefined, ended: false };
  }, [leave]);

  // An unavailable server is not evidence that a sign-in is invalid.
  useEffect(() => {
    setSessionError(null);
    if (!token || token === accepted.current) {
      setAuthReady(true);
      return;
    }
    const controller = new AbortController();
    setAuthReady(false);
    fetchAccount(controller.signal).then(
      (answer) => { if (!controller.signal.aborted) accept(answer); },
      (error) => {
        if (controller.signal.aborted) return;
        if (error instanceof Refusal && error.status === 401) leave();
        else setSessionError(messageOf(error));
      },
    );
    return () => controller.abort();
  }, [token, attempt, accept, leave]);

  useEffect(() => onSessionEnd(() => setEnded(true)), []);

  // What happens in one tab counts for all of them.
  useEffect(() => {
    const onChange = ({ key }: StorageEvent) => {
      if (key !== TOKEN_KEY && key !== null) return;
      const next = savedSession();
      if (!next.token) {
        // Work that could not be saved waits here until somebody signs in again.
        if (!latest.current.ended) logout();
        return;
      }
      // The same person with a newer sign-in: nothing on the page has to change.
      if (next.user && next.user.id === latest.current.id) accepted.current = next.token;
      else queryClient.removeQueries({ queryKey: queryKeys.blueprints.all });
      setSession(next);
      setEnded(false);
    };
    window.addEventListener('storage', onChange);
    return () => window.removeEventListener('storage', onChange);
  }, [logout, queryClient]);

  const retrySession = useCallback(() => setAttempt((count) => count + 1), []);
  return { user, token, authReady, sessionError, retrySession, ended, confirmed, accept, logout };
}
