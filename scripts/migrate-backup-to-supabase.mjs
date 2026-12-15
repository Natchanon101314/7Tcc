#!/usr/bin/env node
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const TABLE_MAP = { access: 'access_grants', config: 'app_config' };
const [, , backupPath] = process.argv;
const SUPABASE_URL = process.env.SUPABASE_URL || '';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

if (!backupPath || !SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Usage: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/migrate-backup-to-supabase.mjs <backup.json>');
  process.exit(1);
}

const raw = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
if (raw.format !== '7chumchon-backup' || raw.version !== 1 || !Array.isArray(raw.docs) || !Array.isArray(raw.blobs)) {
  console.error('Invalid 7chumchon-backup v1 file');
  process.exit(1);
}

const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const grouped = new Map();
for (const entry of raw.docs) {
  if (!Array.isArray(entry) || entry.length !== 2) continue;
  const [path, payload] = entry;
  const [col, id] = String(path).split('/');
  if (!col || !id || !payload || typeof payload !== 'object') continue;
  const table = TABLE_MAP[col] || col;
  if (!grouped.has(table)) grouped.set(table, []);

  if (table === 'access_grants') {
    const email = String(payload.email || '').trim().toLowerCase();
    const role = String(payload.role || 'viewer');
    const regions = Array.isArray(payload.regions) ? payload.regions : [];
    grouped.get(table).push({
      id,
      email,
      role,
      regions,
      is_owner: Boolean(payload.owner),
      data: { ...payload, uid: payload.uid || id, email, role, regions },
    });
  } else {
    grouped.get(table).push({ id, data: payload });
  }
}

for (const [table, rows] of grouped.entries()) {
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    const { error } = await sb.from(table).upsert(chunk, { onConflict: 'id' });
    if (error) {
      console.error(`Failed upserting ${table}:`, error.message);
      process.exit(1);
    }
  }
  console.log(`Imported ${rows.length} rows -> ${table}`);
}

let blobCount = 0;
for (const entry of raw.blobs) {
  if (!Array.isArray(entry) || entry.length !== 2) continue;
  const [id, meta] = entry;
  if (!id || !meta?.buf64) continue;
  const buf = Buffer.from(meta.buf64, 'base64');
  const { error } = await sb.storage.from('assets').upload(`assets/${id}`, buf, {
    contentType: meta.type || 'application/octet-stream',
    upsert: true,
  });
  if (error) {
    console.error(`Failed uploading blob ${id}:`, error.message);
    process.exit(1);
  }
  blobCount += 1;
}

console.log(`Imported ${blobCount} blobs -> storage bucket 'assets'`);
