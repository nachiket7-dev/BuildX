import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useEventCallback } from '../hooks/useEventCallback';
import { useToast } from '../hooks/useToast';
import { onServerState, serverState, wakeServer, watchServer } from '../lib/serverWake';
import { onSessionEnd } from '../lib/session';

/**
 * Says that the server is starting while a page waits for it, and then loads what failed meanwhile.
 * It also says when the server has ended the sign-in.
 */
export function ServerNotice() {
  const state = useSyncExternalStore(onServerState, serverState, serverState);
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const { toast, dismiss } = useToast();
  const { sessionError, retrySession, ended } = useAuth();
  const queryClient = useQueryClient();

  useEffect(watchServer, []);

  // The home page needs nothing from the server. Opening it only wakes the server up early.
  const shown = pathname === '/' ? 'ready' : state;
  useEffect(() => {
    if (shown === 'ready') return;
    const notice = shown === 'starting'
      ? toast('BuildX is starting up. This can take up to a minute.', 'progress')
      : toast('BuildX can’t be reached. Check your connection, then try again.', 'error', {
          label: 'Try again',
          onClick: () => void wakeServer(),
        });
    return () => dismiss(notice);
  }, [shown, toast, dismiss]);

  // The sign-in page says it itself. Everywhere else, people decide when to leave what they are doing.
  const mentionsEnd = ended && pathname !== '/login';
  // Whoever has closed the notice and goes on gets to see it again.
  const [refusals, setRefusals] = useState(0);
  useEffect(() => onSessionEnd(() => setRefusals((count) => count + 1)), []);
  const signInAgain = useEventCallback(() => navigate('/login', { state: { from: pathname + search } }));
  useEffect(() => {
    if (!mentionsEnd) return;
    const notice = toast('Your session has ended. Sign in again to go on.', 'info', { label: 'Sign in', onClick: signInAgain });
    return () => dismiss(notice);
  }, [mentionsEnd, refusals, toast, dismiss, signInAgain]);

  const wasAway = useRef(false);
  useEffect(() => {
    if (state !== 'ready') {
      wasAway.current = true;
    } else if (wasAway.current) {
      wasAway.current = false;
      if (sessionError) retrySession();
      void queryClient.refetchQueries({ type: 'active', predicate: (query) => query.state.status === 'error' });
    }
  }, [state, sessionError, retrySession, queryClient]);

  return null;
}
