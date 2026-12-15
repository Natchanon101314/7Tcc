import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

export const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

export function handleCors(req: Request): Response | null {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  return null;
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

export function getServiceClient(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!url || !serviceKey) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  }
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
}

export async function requireAdmin(req: Request, serviceClient: SupabaseClient): Promise<AuthenticatedUser> {
  const authHeader = req.headers.get('Authorization') ?? '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    throw new HttpError(401, 'กรุณาเข้าสู่ระบบ');
  }

  const { data: userData, error: userErr } = await serviceClient.auth.getUser(token);
  if (userErr || !userData?.user) {
    throw new HttpError(401, 'เซสชันไม่ถูกต้องหรือหมดอายุ');
  }

  const user = userData.user;
  const { data: grant, error: grantErr } = await serviceClient
    .from('access_grants')
    .select('role, is_owner')
    .eq('id', user.id)
    .maybeSingle();

  if (grantErr || !grant || (!grant.is_owner && grant.role !== 'admin')) {
    throw new HttpError(403, 'ผู้ดูแลระบบเท่านั้น');
  }

  const meta = user.user_metadata || {};
  return {
    id: user.id,
    email: user.email || '',
    name: String(meta.full_name || meta.name || user.email || ''),
  };
}

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
