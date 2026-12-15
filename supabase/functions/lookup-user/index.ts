import { getServiceClient, handleCors, HttpError, jsonResponse, requireAdmin } from '../_shared/auth.ts';

Deno.serve(async (req) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;

  try {
    const service = getServiceClient();
    await requireAdmin(req, service);
    const body = await req.json().catch(() => ({}));
    const email = String(body?.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse({ error: 'อีเมลไม่ถูกต้อง' }, 400);
    }

    let page = 1;
    const perPage = 200;
    while (true) {
      const { data, error } = await service.auth.admin.listUsers({ page, perPage });
      if (error) {
        return jsonResponse({ error: 'ค้นหาผู้ใช้ไม่สำเร็จ' }, 500);
      }
      const match = (data?.users || []).find((u) => (u.email || '').toLowerCase() === email);
      if (match) {
        const meta = match.user_metadata || {};
        return jsonResponse({
          id: match.id,
          email: match.email || email,
          name: String(meta.full_name || meta.name || match.email || email),
        });
      }
      if (!data?.users || data.users.length < perPage) break;
      page += 1;
    }

    return jsonResponse(null);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    return jsonResponse({ error: e instanceof Error ? e.message : 'เกิดข้อผิดพลาด' }, status);
  }
});
