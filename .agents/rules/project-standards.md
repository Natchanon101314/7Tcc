# 7ชุมชน (7ChumChon) Project Standards & Architecture Rules

## 1. Project Ownership
- **Project Owner Email**: `natchanon32222@gmail.com`
- All cloud accounts (Supabase, Google Cloud OAuth, Microsoft Entra/OneDrive, Cloudflare Pages, GitHub) and the initial `owner` grant in `access_grants` belong to `natchanon32222@gmail.com`.
- Never bind cloud services or default owner grants to any other personal email.

## 2. Zero-Cost / 100% Free Tier Policy (No Credit Card Required)
- **Mandatory Constraint**: Every service used by this project MUST run on a 100% free tier without requiring a credit card.
- **Forbidden Services**: Do NOT recommend or migrate to services that require billing/credit cards (e.g., Firebase Blaze Plan, Google Cloud Functions v2, Firebase Storage, Cloudflare R2).
- **Approved Stack**:
  - **Hosting**: Cloudflare Pages (unlimited bandwidth, free tier)
  - **Database, Auth, Storage & Edge Functions**: Supabase Free Tier (`ap-southeast-1`)
  - **Scheduled Jobs & Keep-Alive**: GitHub Actions Cron (weekly OneDrive export + 5-day keep-alive ping to prevent Supabase 7-day inactivity pause)

## 3. Authentication & Security (RBAC)
- **Login Providers**: Google OAuth ONLY (`signInWithOAuth({ provider: 'google' })`). Email/Password login is disabled in the UI and Supabase Auth.
- **Default-Deny RBAC**: Newly signed-in users have NO access to data until an Admin/Owner assigns their role and region(s) in `access_grants`.
- **Postgres RLS**: Enforce all permissions at the database and storage layer (`001_initial_schema.sql`).
- **Secrets Isolation**: The `integrations` table (storing encrypted OneDrive refresh tokens) MUST have RLS enabled with zero client policies (accessible only via `service_role` in Edge Functions).

## 4. OneDrive Integration
- Always use Microsoft OAuth **`/common`** endpoint (`https://login.microsoftonline.com/common/oauth2/v2.0/...`) to support both personal Microsoft accounts (Outlook/Hotmail) and corporate Microsoft 365 (Entra ID) accounts.
- Encrypt OneDrive refresh tokens using AES-256-GCM before storing in `integrations`.
- Export weekly Excel reports to `7ChumChon/Weekly Exports` every Thursday at 18:00 ICT (`0 11 * * 4` UTC).

## 5. Frontend 2-Phase Roadmap
- **Phase 1 (Current)**: Keep `index.html` (Vanilla HTML/JS) and swap `backend.js` to the `@supabase/supabase-js` v2 adapter (`window.AppBackend`) for fast, low-risk production launch.
- **Phase 2 (Planned)**: Migrate the frontend to **Vite + React 19 + TypeScript + Tailwind CSS v4 + modular `@supabase/supabase-js`**, reusing the exact same Supabase backend, RLS, and Edge Functions.
