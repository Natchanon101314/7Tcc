# คู่มือติดตั้งระบบ 7ชุมชน (ฟรี 100% ไม่ต้องผูกบัตรเครดิต)

> **เจ้าของโปรเจกต์ (Project Owner)**: `natchanon32222@gmail.com`  
> ทุกบัญชีบริการด้านล่างควรสมัคร/ล็อกอินด้วย `natchanon32222@gmail.com` เพื่อความเป็นเจ้าของเต็มรูปแบบและไม่เสียค่าใช้จ่าย ($0 ตลอดชีพบน Free Tier)

---

## ภาพรวมสถาปัตยกรรม
- **หน้าเว็บ (Hosting)**: Cloudflare Pages (ฟรี Bandwidth ไม่จำกัด)
- **ฐานข้อมูล + Auth + Storage + Functions**: Supabase Free Tier (`ap-southeast-1` Singapore)
- **ส่งรายงาน Excel ขึ้น OneDrive อัตโนมัติ**: GitHub Actions Cron (พฤหัสฯ 18:00 น. เวลาไทย) + Keep-Alive ทุก 5 วัน
- **OneDrive OAuth**: รองรับทั้งบัญชี Microsoft ส่วนตัว (Outlook/Hotmail) และบัญชีองค์กร (Microsoft 365) ผ่าน `/common`

---

## ขั้นตอนที่ 1: สร้างฐานข้อมูล Supabase (ฟรี ไม่ใช้บัตร)
1. เข้า https://supabase.com และเข้าสู่ระบบด้วยบัญชี **`natchanon32222@gmail.com`**
2. กด **New Project**:
   - Name: `7chumchon`
   - Database Password: ตั้งรหัสผ่านที่ปลอดภัยและจดเก็บไว้
   - Region: **`Southeast Asia (Singapore)`** (`ap-southeast-1`)
3. รอสร้างโปรเจกต์เสร็จ (~2 นาที) แล้วไปที่ **SQL Editor** → **New Query**
4. รันไฟล์ SQL ใน [`supabase/migrations/`](supabase/migrations/) ตามลำดับเลข เริ่มจาก `001_initial_schema.sql`
5. ไปที่ **Project Settings → API** แล้วคัดลอกค่า 2 ตัวนี้:
   - `Project URL` (เช่น `https://xxxxxxxx.supabase.co`)
   - `anon public` key

สำหรับโปรเจกต์ที่รัน migration ถึง `004` แล้ว ให้รัน [`005_export_audit.sql`](supabase/migrations/005_export_audit.sql) ใน SQL Editor ก่อนเผยแพร่หน้าเว็บรุ่นนี้ เพื่อเปิดการส่งออกและแสดงประวัติในเมนู **จัดการข้อมูล → ประวัติการส่งออก** สำหรับผู้ดูแลระบบ

---

## ขั้นตอนที่ 2: เปิดใช้ Google Login
1. เข้า https://console.cloud.google.com ด้วยบัญชี **`natchanon32222@gmail.com`** → สร้าง Project ใหม่ชื่อ `7chumchon-auth`
2. ไปที่ **APIs & Services → OAuth consent screen**:
   - เลือก **External** → กรอก App name: `7ชุมชน`, User support email & Developer email: `natchanon32222@gmail.com`
3. ไปที่ **Credentials → Create Credentials → OAuth client ID**:
   - Application type: **Web application**
   - Authorized redirect URIs: ใส่ `https://<project-ref>.supabase.co/auth/v1/callback` (ดูได้จากหน้า Supabase Auth → Providers → Google)
4. นำ **Client ID** และ **Client Secret** ไปใส่ใน Supabase Dashboard:
   - **Authentication → Providers → Google → Enable** → วาง Client ID / Secret → Save
5. ใน Supabase **Authentication → URL Configuration**:
   - **Site URL**: `https://<your-site>.pages.dev` (โดเมน Cloudflare Pages ของคุณ)
   - **Redirect URLs**: เพิ่ม `https://<your-site>.pages.dev/**` และ `http://localhost:8080` (ไม่มี `/` ท้าย) สำหรับการรันด้วย `node scripts/serve-local.mjs` หากใช้พอร์ตอื่น ให้เพิ่ม `http://localhost:<port>` ตามพอร์ตที่ใช้

---

## ขั้นตอนที่ 3: ตั้งค่า Microsoft Entra (OneDrive รองรับทั้ง Personal & M365)
1. เข้า https://entra.microsoft.com (หรือ Azure Portal → App registrations) → **New registration**:
   - Name: `7ChumChon Weekly Export`
   - Supported account types: เลือก **"Accounts in any organizational directory (Any Microsoft Entra ID tenant - Multitenant) and personal Microsoft accounts (e.g. Skype, Xbox)"** *(สำคัญ: เพื่อให้ใช้ `/common` ได้ทั้งส่วนตัวและองค์กร)*
   - Redirect URI (Web): `https://<project-ref>.supabase.co/functions/v1/onedrive-callback`
2. คัดลอก **Application (client) ID** เก็บไว้เป็น `MICROSOFT_CLIENT_ID`
3. ไปที่ **Certificates & secrets → New client secret** → คัดลอก **Value** เก็บไว้เป็น `MICROSOFT_CLIENT_SECRET`
4. ไปที่ **API permissions → Add a permission → Microsoft Graph → Delegated permissions** → เพิ่ม:
   - `offline_access`
   - `User.Read`
   - `Files.ReadWrite`

---

## ขั้นตอนที่ 4: ตั้งค่า Secrets และ Deploy Edge Functions
รันคำสั่งในโฟลเดอร์โปรเจกต์ (ใช้ Supabase CLI):

```bash
npx supabase login
npx supabase link --project-ref <project-ref>

# ตั้งค่า Secrets (สร้างคีย์สุ่มด้วย openssl rand -hex 32)
npx supabase secrets set \
  MICROSOFT_CLIENT_ID="<client-id>" \
  MICROSOFT_CLIENT_SECRET="<client-secret>" \
  ONEDRIVE_REDIRECT_URI="https://<project-ref>.supabase.co/functions/v1/onedrive-callback" \
  ONEDRIVE_STATE_SECRET="$(openssl rand -hex 32)" \
  ONEDRIVE_TOKEN_ENCRYPTION_KEY="$(openssl rand -hex 32)" \
  CRON_SECRET="$(openssl rand -hex 32)"

# Deploy Edge Functions ทั้ง 5 ตัว
npx supabase functions deploy
```

> จดค่า `CRON_SECRET` ที่ตั้งไว้เพื่อนำไปใส่ใน GitHub Secrets ในขั้นตอนที่ 7

---

## ขั้นตอนที่ 5: ใส่ Config หน้าเว็บและ Deploy ขึ้น Cloudflare Pages
1. เปิดไฟล์ [`supabase-config.js`](supabase-config.js) แล้วใส่ค่าจากขั้นตอนที่ 1:
   ```js
   window.SUPABASE_CONFIG = {
     url: 'https://<project-ref>.supabase.co',
     anonKey: '<your-anon-public-key>'
   };
   ```
2. Push โค้ดขึ้น GitHub Repository ของ `natchanon32222@gmail.com`
3. เข้า https://dash.cloudflare.com → **Workers & Pages → Create → Pages → Connect to Git**:
   - Build command: *(เว้นว่าง)*
   - Build output directory: `.` (root directory)
   - กด **Save and Deploy**

---

## ขั้นตอนที่ 6: กำหนดสิทธิ์ Owner คนแรก (`natchanon32222@gmail.com`)
1. เปิดเว็บ Cloudflare Pages ที่ Deploy เสร็จ แล้วกด **"เข้าสู่ระบบด้วย Google"** ด้วยบัญชี `natchanon32222@gmail.com`
   *(ระบบจะล็อกอินผ่านแต่ยังไม่เห็นข้อมูลจนกว่าจะยืนยัน Owner)*
2. กลับไปที่ **Supabase Dashboard → SQL Editor** แล้วรันคำสั่งเดียว:
   ```sql
   select public.bootstrap_owner('natchanon32222@gmail.com');
   ```
3. รีเฟรชหน้าเว็บ 7ชุมชน → คุณจะเข้าใช้งานในฐานะ **Owner** ได้ทันที และสามารถกด **"เชื่อม OneDrive"** + เพิ่มสิทธิ์ผู้ใช้คนอื่นในแท็บ **"กำหนดสิทธิ์"** ได้เลย

---

## ขั้นตอนที่ 7: เปิดใช้ตั้งเวลาส่ง Excel รายสัปดาห์ (GitHub Actions ฟรี)
1. ใน GitHub Repository ของโปรเจกต์ → **Settings → Secrets and variables → Actions → New repository secret**
2. เพิ่ม 2 Secrets:
   - `SUPABASE_URL` = `https://<project-ref>.supabase.co`
   - `CRON_SECRET` = ค่าเดียวกับที่ตั้งในขั้นตอนที่ 4
3. Workflow [`.github/workflows/weekly-onedrive-export.yml`](.github/workflows/weekly-onedrive-export.yml) จะทำงานอัตโนมัติ:
   - **ทุกวันพฤหัสบดี 18:00 น. เวลาไทย**: สร้างไฟล์ `7chumchon-weekly-YYYY-MM-DD.xlsx` อัปโหลดเข้า `OneDrive > 7ChumChon > Weekly Exports`
   - **ทุก 5 วัน**: ยิง Keep-Alive ping เพื่อไม่ให้ Supabase Free Tier พักการทำงาน

---

## (ตัวเลือก) ขั้นตอนที่ 8: นำเข้าข้อมูลทดลองเดิมขึ้น Supabase
หากต้องการย้ายข้อมูลที่เคยบันทึกไว้ในเครื่อง (หรือไฟล์ `7chumchon-backup-*.json`):
```bash
npm install @supabase/supabase-js
SUPABASE_URL="https://<project-ref>.supabase.co" \
SUPABASE_SERVICE_ROLE_KEY="<service-role-key>" \
node scripts/migrate-backup-to-supabase.mjs path/to/7chumchon-backup.json
```
*(หรือเข้าเว็บในฐานะ Owner แล้วใช้ปุ่ม **กู้คืนข้อมูล / นำเข้าจากเครื่องนี้** ในหน้าจัดการข้อมูลได้เช่นกัน)*
