import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { BrandMark, Logo } from './Logo';
import { PageHead } from './PageHead';
import { Button } from './ui/Button';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { timed } from '../lib/motion';
import { Check, AlertTriangle, ArrowRight } from './ui/icons';

interface SyncStep {
  id: string;
  label: string;
  status: 'done' | 'active' | 'pending';
}

const INITIAL_STEPS: SyncStep[] = [
  { id: 'oauth',    label: 'Validate OAuth 2.0 state',         status: 'done'    },
  { id: 'exchange', label: 'Exchange authorization code',      status: 'active'  },
  { id: 'token',    label: 'Provision access token',           status: 'pending' },
  { id: 'session',  label: 'Initialize BuildX workspace',      status: 'pending' },
];

export function GithubCallbackPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, loginWithGithub, linkGithub } = useAuth();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [steps, setSteps] = useState<SyncStep[]>(INITIAL_STEPS);
  const reduceMotion = useReducedMotion();

  // Progress steps forward as auth runs
  function advanceStep(id: string) {
    setSteps(prev =>
      prev.map((s, i, arr) => {
        if (s.id === id) return { ...s, status: 'active' };
        const prevDone = arr.slice(0, i).every(p => p.status === 'done');
        if (prevDone && s.status === 'active') return { ...s, status: 'done' };
        return s;
      })
    );
  }

  function completeAllSteps() {
    setSteps(prev => prev.map(s => ({ ...s, status: 'done' })));
  }

  useEffect(() => {
    const code = searchParams.get('code');
    const returnedState = searchParams.get('state');
    const expectedState = sessionStorage.getItem('buildx_github_oauth_state');

    if (!returnedState || returnedState !== expectedState) {
      sessionStorage.removeItem('buildx_github_oauth_state');
      setErrorMsg('GitHub session validation failed. Please try again.');
      return;
    }
    sessionStorage.removeItem('buildx_github_oauth_state');

    if (!code) {
      setErrorMsg('No authorization code received from GitHub.');
      return;
    }

    const doneKey = `buildx_github_done_${code}`;
    const lockKey = `buildx_github_lock_${code}`;
    const redirectPath = sessionStorage.getItem('buildx_auth_redirect') || '/create';

    if (sessionStorage.getItem(doneKey)) {
      sessionStorage.removeItem('buildx_auth_redirect');
      navigate(redirectPath, { replace: true });
      return;
    }

    if (sessionStorage.getItem(lockKey)) return;
    sessionStorage.setItem(lockKey, '1');

    const isLinkMode = sessionStorage.getItem('buildx_github_link') === 'true';
    const canLink = Boolean(user);

    async function processLogin() {
      try {
        advanceStep('token');
        if (isLinkMode && canLink) {
          await linkGithub(code!);
          sessionStorage.removeItem('buildx_github_link');
        } else {
          sessionStorage.removeItem('buildx_github_link');
          await loginWithGithub(code!);
        }
        advanceStep('session');
        completeAllSteps();

        await new Promise(r => setTimeout(r, 400)); // let animation finish
        sessionStorage.setItem(doneKey, '1');
        sessionStorage.removeItem('buildx_auth_redirect');
        navigate(redirectPath, { replace: true });
      } catch (err) {
        sessionStorage.removeItem(lockKey);
        setErrorMsg(err instanceof Error ? err.message : 'Failed to authenticate with GitHub.');
      }
    }

    void processLogin();
  }, [searchParams, loginWithGithub, linkGithub, navigate, user]);

  return (
    <main className="page-grid min-h-screen flex items-center justify-center relative overflow-hidden px-4 bg-surface-0">
      <PageHead title="Authenticating with GitHub — BuildX" description="Processing your GitHub OAuth session" />

      <div
        aria-hidden
        className="pointer-events-none absolute top-[-180px] left-1/2 -translate-x-1/2 w-[560px] h-[360px] rounded-full opacity-25 blur-[90px]"
        style={{ background: 'radial-gradient(circle, rgba(124,124,244,0.35), transparent 70%)' }}
      />

      <motion.div
        initial={reduceMotion ? false : { opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={timed(reduceMotion, 'slow')}
        className="relative z-10 w-full max-w-md"
      >
        <div className="rounded-2xl border border-default bg-bg-surface/95 shadow-2xl backdrop-blur-xl overflow-hidden">
          {/* Header stripe */}
          <div className="px-7 pt-7 pb-5 border-b border-default text-center">
            <div className="flex justify-center mb-4">
              <Logo size="md" />
            </div>
            <p className="font-mono text-2xs tracking-[0.14em] text-zinc-400 uppercase">
              00 / GITHUB AUTHENTICATION
            </p>
          </div>

          <div className="px-7 py-6">
            <AnimatePresence mode="wait">
              {errorMsg ? (
                /* ── Error State ── */
                <motion.div
                  key="error"
                  initial={reduceMotion ? false : { opacity: 0, scale: 0.98 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={reduceMotion ? undefined : { opacity: 0 }}
                  className="text-center space-y-4"
                >
                  <div className="w-12 h-12 rounded-2xl bg-red-500/10 border border-red-500/25 inline-flex items-center justify-center text-red-400 mx-auto">
                    <AlertTriangle size={22} aria-hidden />
                  </div>
                  <div role="alert">
                    <h1 className="text-lg font-semibold text-white mb-1">
                      Authentication Failed
                    </h1>
                    <p className="font-sans text-xs text-zinc-300 leading-relaxed">{errorMsg}</p>
                  </div>
                  <Button
                    type="button"
                    variant="primary"
                    size="lg"
                    className="w-full"
                    onClick={() => navigate('/login', { replace: true })}
                  >
                    Back to Login
                    <ArrowRight size={15} />
                  </Button>
                </motion.div>
              ) : (
                /* ── Syncing State ── */
                <motion.div
                  key="syncing"
                  initial={reduceMotion ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="space-y-6"
                >
                  {/* Node Connection Graphic: BUILDX <---> GITHUB */}
                  <div className="flex items-center justify-center gap-4">
                    {/* BuildX node */}
                    <div className="flex flex-col items-center gap-1.5">
                      <div className="w-10 h-10 rounded-xl bg-accent-muted border border-accent/35 inline-flex items-center justify-center text-accent-hover">
                        <BrandMark className="w-5 h-5" />
                      </div>
                      <span className="text-2xs font-mono text-zinc-400 uppercase tracking-wider">BUILDX</span>
                    </div>

                    {/* Connection line */}
                    <div className="flex-1 flex items-center gap-1 relative h-4" aria-hidden>
                      {Array.from({ length: 8 }).map((_, i) =>
                        reduceMotion ? (
                          <span key={i} className="flex-1 h-px bg-accent/50 rounded-full" />
                        ) : (
                          <motion.span
                            key={i}
                            className="flex-1 h-px bg-accent/55 rounded-full"
                            animate={{ opacity: [0.25, 1, 0.25] }}
                            transition={{ duration: 1.4, repeat: Infinity, delay: i * 0.12, ease: 'easeInOut' }}
                          />
                        )
                      )}
                    </div>

                    {/* GitHub node */}
                    <div className="flex flex-col items-center gap-1.5">
                      <div className="w-10 h-10 rounded-xl bg-surface-2 border border-default inline-flex items-center justify-center">
                        <svg className="w-5 h-5 fill-white" viewBox="0 0 24 24" aria-label="GitHub">
                          <path fillRule="evenodd" clipRule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.531 1.032 1.531 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
                        </svg>
                      </div>
                      <span className="text-2xs font-mono text-zinc-400 uppercase tracking-wider">GITHUB</span>
                    </div>
                  </div>

                  {/* Title */}
                  <div className="text-center">
                    <h1 className="text-lg font-semibold text-white tracking-tight">Connecting GitHub Session</h1>
                    <p className="font-sans text-xs text-zinc-300 mt-1">
                      Authenticating OAuth token &amp; provisioning workspace…
                    </p>
                  </div>

                  {/* Live Monospace Sync Terminal */}
                  <div className="p-4 rounded-xl bg-surface-0 border border-default font-mono text-xs space-y-2.5" role="status">
                    {steps.map((step) => (
                      <div
                        key={step.id}
                        className="flex items-center justify-between gap-2"
                      >
                        <span className={`flex items-center gap-2 ${
                          step.status === 'done'    ? 'text-emerald-400' :
                          step.status === 'active'  ? 'text-accent-hover' :
                          'text-zinc-400'
                        }`}>
                          {step.status === 'done' ? (
                            <Check size={12} className="flex-shrink-0" aria-hidden />
                          ) : step.status === 'active' ? (
                            reduceMotion ? (
                              <span className="w-2 h-2 rounded-full bg-accent flex-shrink-0" aria-hidden />
                            ) : (
                              <motion.span
                                className="w-2 h-2 rounded-full bg-accent flex-shrink-0"
                                animate={{ opacity: [1, 0.35, 1] }}
                                transition={{ duration: 0.9, repeat: Infinity }}
                                aria-hidden
                              />
                            )
                          ) : (
                            <span className="w-2 h-2 rounded-full bg-zinc-600 flex-shrink-0" aria-hidden />
                          )}
                          {step.label}
                        </span>
                        <span className={`text-2xs uppercase tracking-wider ${
                          step.status === 'done'   ? 'text-emerald-400' :
                          step.status === 'active' ? 'text-accent-hover' :
                          'text-zinc-400'
                        }`}>
                          {step.status === 'done' ? 'OK' : step.status === 'active' ? 'Active' : '—'}
                        </span>
                      </div>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </motion.div>
    </main>
  );
}
