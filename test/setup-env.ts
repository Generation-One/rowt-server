// Settings for the e2e suite. They must be in place before the app's modules are imported,
// because `src/rowtconfig.ts` reads some of them when it is first loaded.
//
// The suite needs a PostgreSQL it may fill and change: set ROWT_E2E_DATABASE_URL to a throwaway
// one (the default is the one in docs/technical.md: localhost:55432, user rowt, database rowt).
process.env.ROWT_DATABASE_URL =
  process.env.ROWT_E2E_DATABASE_URL ??
  'postgresql://rowt:rowtlocal@localhost:55432/rowt';
process.env.ROWT_DB_TYPE = 'postgres';
process.env.ROWT_DB_SSL = 'false';
process.env.ROWT_DB_SYNC = 'true';
process.env.ROWT_JWT_SECRET = 'e2e-only-0123456789abcdef0123456789abcdef';
process.env.ROWT_TENANT_MODE = 'single-tenant';
process.env.ROWT_ADMIN_EMAIL = 'e2e-admin@example.com';
process.env.ROWT_ADMIN_PASSWORD = 'E2e-test-1!';
process.env.ROWT_ADMIN_UUID = '00000000-0000-4000-8000-0000000000e2';
process.env.NODE_ENV = 'test';
