import { getServiceClient, handleCors, HttpError, jsonResponse, requireAdmin } from '../_shared/auth.ts';
import { signState } from '../_shared/crypto.ts';

Deno.serve(async (req) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;

  try {
    const service = getServiceClient();
    const adminUser = await requireAdmin(req, service);

    const clientId = Deno.env.get('MICROSOFT_CLIENT_ID') ?? '';
    const redirectUri = Deno.env.get('ONEDRIVE_REDIRECT_URI') ?? '';
    const stateSecret = Deno.env.get('ONEDRIVE_STATE_SECRET') ?? '';
    if (!clientId || !redirectUri || !stateSecret) {
      throw new HttpError(500, 'ยังไม่ได้ตั้งค่า OneDrive Secrets ใน Supabase');
    }

    const state = await signState(adminUser.id, stateSecret);
    const params = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: redirectUri,
      response_mode: 'query',
      scope: 'offline_access User.Read Files.ReadWrite',
      state,
      prompt: 'consent',
    });

    // /common supports both Personal Microsoft accounts and Corporate M365 / Entra ID
    return jsonResponse({
      url: `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?${params.toString()}`,
    });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    return jsonResponse({ error: e instanceof Error ? e.message : 'เกิดข้อผิดพลาด' }, status);
  }
});
