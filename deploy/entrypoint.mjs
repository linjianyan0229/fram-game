// Encode credentials instead of interpolating unescaped passwords into a URI.
if (!process.env.DATABASE_URL && process.env.PGHOST && process.env.PGDATABASE && process.env.PGUSER && process.env.PGPASSWORD) {
  const url = new URL('postgresql://localhost');
  url.hostname = process.env.PGHOST;
  url.port = process.env.PGPORT ?? '5432';
  url.username = process.env.PGUSER;
  url.password = process.env.PGPASSWORD;
  url.pathname = '/' + process.env.PGDATABASE;
  process.env.DATABASE_URL = url.href;
}
await import('../dist-server/main.mjs');
