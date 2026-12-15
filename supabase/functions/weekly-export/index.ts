import { getServiceClient, handleCors, HttpError, jsonResponse, requireAdmin } from '../_shared/auth.ts';
import { decrypt, encrypt } from '../_shared/crypto.ts';
import { makeWorkbook, readExportData } from '../_shared/report.ts';

// deno-lint-ignore no-explicit-any
async function graphRequest(url: string, token: string, options?: RequestInit): Promise<any> {
  const response = await fetch(url, {
    ...(options || {}),
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options?.headers || {}),
    },
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Microsoft Graph ${response.status}: ${body.slice(0, 500)}`);
  }
  return response.status === 204 ? null : response.json().catch(() => null);
}

async function ensureFolder(token: string, parent: string | null, name: string): Promise<string> {
  const childrenUrl = parent
    ? `https://graph.microsoft.com/v1.0/me/drive/items/${parent}/children`
    : 'https://graph.microsoft.com/v1.0/me/drive/root/children';
  const children = await graphRequest(`${childrenUrl}?$select=id,name,folder`, token);
  // deno-lint-ignore no-explicit-any
  const found = (children?.value || []).find((item: any) => item.name === name && item.folder);
  if (found) return found.id;
  const created = await graphRequest(childrenUrl, token, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }),
  });
  return created.id;
}

function bangkokDateKey(): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

Deno.serve(async (req) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;

  try {
    const service = getServiceClient();
    const cronSecret = Deno.env.get('CRON_SECRET') ?? '';
    const reqCronSecret = req.headers.get('x-cron-secret') ?? '';
    const isCron = Boolean(cronSecret && reqCronSecret && reqCronSecret === cronSecret);

    if (!isCron) {
      await requireAdmin(req, service);
    }

    const url = new URL(req.url);
    if (url.searchParams.get('ping') === '1') {
      // Lightweight keep-alive query to keep Supabase Free tier active
      await service.from('app_config').select('id').limit(1);
      return jsonResponse({ ok: true, mode: 'keep-alive', at: new Date().toISOString() });
    }

    const clientId = Deno.env.get('MICROSOFT_CLIENT_ID') ?? '';
    const clientSecret = Deno.env.get('MICROSOFT_CLIENT_SECRET') ?? '';
    const tokenKey = Deno.env.get('ONEDRIVE_TOKEN_ENCRYPTION_KEY') ?? '';
    if (!clientId || !clientSecret || !tokenKey) {
      throw new HttpError(500, 'ยังไม่ได้ตั้งค่า OneDrive Secrets');
    }

    const dateKey = bangkokDateKey();
    const fileName = `7chumchon-weekly-${dateKey}.xlsx`;
    await service.from('reports').upsert({
      id: dateKey,
      data: { status: 'running', startedAt: new Date().toISOString(), fileName },
    });

    try {
      const { data: intRow } = await service.from('integrations').select('data').eq('id', 'onedrive').maybeSingle();
      if (!intRow?.data?.refreshToken) {
        throw new Error('ยังไม่ได้เชื่อม OneDrive');
      }

      const refreshToken = await decrypt(intRow.data.refreshToken, tokenKey);
      const tokenRes = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          scope: 'offline_access User.Read Files.ReadWrite',
        }),
      });
      const token = await tokenRes.json();
      if (!tokenRes.ok || !token.access_token) {
        await service.from('integrations').upsert({
          id: 'onedrive',
          data: {
            ...intRow.data,
            status: 'reauthorization-required',
            lastError: token.error_description || 'Refresh token ใช้ไม่ได้',
            updatedAt: new Date().toISOString(),
          },
        });
        throw new Error('OneDrive ต้องเชื่อมต่อใหม่');
      }

      if (token.refresh_token) {
        await service.from('integrations').upsert({
          id: 'onedrive',
          data: {
            ...intRow.data,
            refreshToken: await encrypt(token.refresh_token, tokenKey),
            status: 'connected',
            updatedAt: new Date().toISOString(),
          },
        });
      }

      const exportData = await readExportData(service);
      const workbook = makeWorkbook(exportData);

      const folder = await ensureFolder(token.access_token, null, '7ChumChon');
      const subfolder = await ensureFolder(token.access_token, folder, 'Weekly Exports');
      const uploadUrl = `https://graph.microsoft.com/v1.0/me/drive/items/${subfolder}:/${encodeURIComponent(fileName)}:/content`;
      await graphRequest(uploadUrl, token.access_token, {
        method: 'PUT',
        headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
        body: workbook,
      });

      const counts = {
        branches: exportData.branches.length,
        locks: exportData.locks.length,
        units: exportData.units.length,
        partners: exportData.partners.length,
        plans: exportData.plans.length,
      };
      await service.from('reports').upsert({
        id: dateKey,
        data: { status: 'success', finishedAt: new Date().toISOString(), fileName, recordCounts: counts },
      });

      return jsonResponse({ fileName, counts });
    } catch (innerErr) {
      const msg = innerErr instanceof Error ? innerErr.message : String(innerErr);
      await service.from('reports').upsert({
        id: dateKey,
        data: { status: 'failed', finishedAt: new Date().toISOString(), fileName, lastError: msg },
      });
      throw innerErr;
    }
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    return jsonResponse({ error: e instanceof Error ? e.message : 'เกิดข้อผิดพลาด' }, status);
  }
});
