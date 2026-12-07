import express from 'express';
import { Pool } from 'pg';
import { createApp } from './http/app.ts';
import { R2ObjectStore } from './storage/r2.ts';
import { ClamdScanner } from './files/checks/clamd-scanner.ts';

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}
const pool = new Pool({ connectionString: required('DATABASE_URL') });
const port = Number(process.env.PORT ?? 3000);
const server = express().use(createApp({
  pool,
  publicBaseUrl: required('R2_PUBLIC_BASE_URL'),
  cronSecret: required('CRON_SECRET'),
  gatewaySecret: required('GATEWAY_SECRET'),
  // No scanner setting means no uploads could ever become Active, so a missing CLAMAV_HOST stops the service from starting.
  scanner: new ClamdScanner({ host: required('CLAMAV_HOST'), port: Number(process.env.CLAMAV_PORT ?? 3310), timeoutMs: Number(process.env.CLAMAV_TIMEOUT_MS ?? 30_000) }),
  store: new R2ObjectStore({
    accountId: required('R2_ACCOUNT_ID'), accessKeyId: required('R2_ACCESS_KEY_ID'), secretAccessKey: required('R2_SECRET_ACCESS_KEY'),
    publicBucket: required('R2_PUBLIC_BUCKET'), privateBucket: required('R2_PRIVATE_BUCKET'),
  }),
}));
server.listen(port, () => { console.log(`file-storage listening on :${port}`); });
