import { getServiceClient, handleCors, HttpError, jsonResponse, requireAdmin } from '../_shared/auth.ts';

Deno.serve(async (req) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;

  try {
    const service = getServiceClient();
    await requireAdmin(req, service);

    const [{ data: reports }, { data: integration }] = await Promise.all([
      service.from('reports').select('id, data').order('id', { ascending: false }).limit(1),
      service.from('integrations').select('data').eq('id', 'onedrive').maybeSingle(),
    ]);

    const latestRow = reports && reports[0];
    return jsonResponse({
      latest: latestRow ? { date: latestRow.id, ...(latestRow.data || {}) } : null,
      integration: integration?.data
        ? { status: integration.data.status || 'connected', email: integration.data.connectedEmail || '' }
        : { status: 'not-connected' },
    });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    return jsonResponse({ error: e instanceof Error ? e.message : 'เกิดข้อผิดพลาด' }, status);
  }
});
