import { getServiceClient } from '../_shared/auth.ts';
import { encrypt, verifyState } from '../_shared/crypto.ts';

function htmlPage(status: number, title: string, heading: string, body: string): Response {
  return new Response(
    `<!doctype html><meta charset="utf-8"><title>${title}</title><main style="font:16px sans-serif;max-width:560px;margin:12vh auto;padding:24px">${heading}${body}</main>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  );
}

function escapeHtml(s: string): string {
  return String(s || '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c
  ));
}

Deno.serve(async (req) => {
  try {
    const url = new URL(req.url);
    const errParam = url.searchParams.get('error');
    if (errParam) {
      throw new Error(url.searchParams.get('error_description') || errParam);
    }

    const clientId = Deno.env.get('MICROSOFT_CLIENT_ID') ?? '';
    const clientSecret = Deno.env.get('MICROSOFT_CLIENT_SECRET') ?? '';
    const redirectUri = Deno.env.get('ONEDRIVE_REDIRECT_URI') ?? '';
    const stateSecret = Deno.env.get('ONEDRIVE_STATE_SECRET') ?? '';
    const tokenKey = Deno.env.get('ONEDRIVE_TOKEN_ENCRYPTION_KEY') ?? '';
    if (!clientId || !clientSecret || !redirectUri || !stateSecret || !tokenKey) {
      throw new Error('ยังไม่ได้ตั้งค่า OneDrive Secrets');
    }

    const state = await verifyState(url.searchParams.get('state') ?? '', stateSecret);
    const service = getServiceClient();

    const { data: grant } = await service
      .from('access_grants')
      .select('role, is_owner, email')
      .eq('id', state.uid)
      .maybeSingle();

    if (!grant || (!grant.is_owner && grant.role !== 'admin')) {
      throw new Error('ผู้ใช้ไม่มีสิทธิ์เชื่อม OneDrive');
    }

    const tokenRes = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'authorization_code',
        code: url.searchParams.get('code') ?? '',
        redirect_uri: redirectUri,
        scope: 'offline_access User.Read Files.ReadWrite',
      }),
    });

    const payload = await tokenRes.json();
    if (!tokenRes.ok || !payload.refresh_token) {
      throw new Error(payload.error_description || 'Microsoft ไม่ส่ง refresh token กลับมา');
    }

    const encrypted = await encrypt(payload.refresh_token, tokenKey);
    await service.from('integrations').upsert({
      id: 'onedrive',
      data: {
        refreshToken: encrypted,
        connectedBy: state.uid,
        connectedEmail: grant.email || '',
        connectedAt: new Date().toISOString(),
        status: 'connected',
      },
    });

    return htmlPage(
      200,
      '7ชุมชน',
      '<h2>เชื่อม OneDrive สำเร็จ</h2>',
      '<p>กลับไปที่เว็บ 7ชุมชนได้เลย ระบบจะวางรายงานรายสัปดาห์ในโฟลเดอร์ 7ChumChon/Weekly Exports</p><button onclick="window.close()">ปิดหน้าต่าง</button>',
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'เกิดข้อผิดพลาด';
    return htmlPage(
      400,
      'เชื่อม OneDrive ไม่สำเร็จ',
      '<h2>เชื่อม OneDrive ไม่สำเร็จ</h2>',
      `<p>${escapeHtml(msg)}</p>`,
    );
  }
});
