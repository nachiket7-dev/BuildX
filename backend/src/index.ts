import 'dotenv/config';
import dns from 'dns';
import app from './app';
import { getProviderHealth } from './lib/llm/router';
import { mailService } from './lib/mailer';
import { closeDb } from './lib/db';
import { abortAllActiveAgentRuns } from './lib/agent/activeRuns';
import { stopAllPreviewSessions } from './lib/preview/runner';

// Force Node to prefer IPv4 over IPv6 when resolving Supabase database URLs
// This fixes the ENETUNREACH error on networks without IPv6 support (like Render Free)
dns.setDefaultResultOrder('ipv4first');

const PORT = parseInt(process.env.PORT || '3001', 10);

const server = app.listen(PORT, () => {
  const providers = getProviderHealth();
  console.log(`\n⚡ BuildX API running on http://localhost:${PORT}`);
  console.log(`   ENV:        ${process.env.NODE_ENV || 'development'}`);
  console.log(`   Gemini:     ${providers.gemini.configured ? '✓ set' : '○ optional — GEMINI_API_KEY'}`);
  console.log(`   OpenRouter: ${providers.openrouter.configured ? '✓ set' : '○ optional — OPENROUTER_API_KEY'}`);
  console.log(`   Z.ai:       ${providers.zai.configured ? '✓ set' : '○ optional — ZAI_API_KEY'}`);
  console.log(`   Groq:       ${providers.groq.configured ? '✓ set' : '○ optional — GROQ_API_KEY'}`);
  console.log(`   NVIDIA NIM: ${providers.nvidia.configured ? '✓ set (prototype)' : '○ optional — NVIDIA_API_KEY'}`);
  console.log(`   Mistral:    ${providers.mistral.configured ? '✓ set (prototype)' : '○ optional — MISTRAL_API_KEY'}`);
  if (providers.custom.configured) {
    console.log(`   Custom LLM: ✓ set (${process.env.CUSTOM_LLM_MODEL || 'custom'})`);
  }
  console.log(`   Email:      ${mailService() ? `✓ set (${mailService()})` : '○ optional — MAIL_FROM with BREVO_API_KEY or RESEND_API_KEY'}`);
  if (!providers.gemini.configured && !providers.openrouter.configured && !providers.zai.configured) {
    console.log(`   Get a free Gemini key at https://aistudio.google.com/app/apikey or OpenRouter key at https://openrouter.ai`);
  }
  console.log('');
});

let shuttingDown = false;
function gracefulShutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[Server] ${signal} received — closing HTTP server and active agent runs...`);
  abortAllActiveAgentRuns();
  void stopAllPreviewSessions();
  const forceExit = setTimeout(() => {
    console.error('[Server] Forced exit after graceful shutdown timeout.');
    void closeDb().finally(() => process.exit(1));
  }, 10_000);
  forceExit.unref();
  server.close(async () => {
    clearTimeout(forceExit);
    await closeDb().catch(() => {});
    console.log('[Server] Shutdown complete.');
    process.exit(0);
  });
}

process.once('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.once('SIGINT', () => gracefulShutdown('SIGINT'));
