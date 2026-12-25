import { startServer } from './app';
import { verifyLinyan } from './linyan';
import { ApiError } from './domain';

if (process.argv.includes('--verify-linyan')) {
  try {
    await verifyLinyan();
    console.info('star-realm provider credentials verified');
  } catch (error) {
    console.error('star-realm verification failed', error instanceof ApiError ? error.code : 'INVALID_CONFIGURATION');
    process.exitCode = 1;
  }
} else if (process.argv.includes('--migrate')) {
  await import('./migrate');
} else try {
  const { app } = await startServer();
  let closing = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (closing) return;
    closing = true;
    app.log.info({ signal }, 'Shutting down gracefully');
    const timeout = setTimeout(() => { process.exit(1); }, 25_000);
    timeout.unref();
    try { await app.close(); process.exitCode = 0; }
    catch { app.log.error('Graceful shutdown failed'); process.exitCode = 1; }
    finally { clearTimeout(timeout); }
  };
  process.once('SIGTERM', () => { void shutdown('SIGTERM'); });
  process.once('SIGINT', () => { void shutdown('SIGINT'); });
} catch {
  // Connection errors can contain credentials: do not print raw startup exceptions.
  console.error('Backend startup failed; verify database connectivity, schema migrations, and production configuration');
  process.exitCode = 1;
}
