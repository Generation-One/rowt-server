// Settings for the e2e suite. They must be in place before the app's modules are imported,
// because `src/rowtconfig.ts` reads some of them when it is first loaded.
//
// The suite fills and changes the database it is given, so it has no default one: set
// ROWT_E2E_DATABASE_URL to a throwaway PostgreSQL (see "Run it on your own computer" in
// docs/technical.md). The secrets below are made up fresh for every run.
import { randomBytes } from 'crypto';

const databaseUrl = process.env.ROWT_E2E_DATABASE_URL;
if (!databaseUrl) {
  throw new Error(
    'ROWT_E2E_DATABASE_URL is not set. The e2e suite fills and changes the database it is given: ' +
      'point it at a throwaway PostgreSQL, for example postgresql://rowt@localhost:55432/rowt ' +
      '(docs/technical.md, "Run it on your own computer").',
  );
}

process.env.ROWT_DATABASE_URL = databaseUrl;
process.env.ROWT_DB_TYPE = 'postgres';
process.env.ROWT_DB_SSL = 'false';
process.env.ROWT_DB_SYNC = 'true';
process.env.ROWT_JWT_SECRET = randomBytes(32).toString('hex');
process.env.ROWT_TENANT_MODE = 'single-tenant';
process.env.ROWT_ADMIN_EMAIL = 'e2e-admin@example.com';
process.env.ROWT_ADMIN_PASSWORD = randomBytes(16).toString('hex');
process.env.ROWT_ADMIN_UUID = '00000000-0000-4000-8000-0000000000e2';
process.env.NODE_ENV = 'test';
