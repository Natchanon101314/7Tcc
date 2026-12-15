import * as XLSX from 'npm:xlsx@0.18.5';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

const exportCollections = ['branches', 'locks', 'units', 'partners', 'plans'] as const;

const defaultFields = [
  { key: 'lockType', label: 'ประเภทล็อค' },
  { key: 'bizFormat', label: 'รูปแบบธุรกิจ' },
  { key: 'area', label: 'ขนาดพื้นที่ล็อค (ตร.ม.)' },
  { key: 'saleStart', label: 'วันที่เริ่มขาย' },
  { key: 'rentMonths', label: 'ระยะเวลาการเช่า (เดือน)' },
  { key: 'rentPerMonth', label: 'อัตราค่าเช่าเดือนละ (บาท)' },
  { key: 'contractType', label: 'รูปแบบสัญญา' },
  { key: 'contractStart', label: 'วันที่เริ่มสัญญา' },
  { key: 'contractEnd', label: 'วันสิ้นสุดสัญญา' },
  { key: 'advanceRent', label: 'อัตราค่าเช่าล่วงหน้า 1 เดือน (บาท)' },
  { key: 'damageDeposit', label: 'เงินประกันความเสียหาย 2 เดือน (บาท)' },
  { key: 'utilDeposit', label: 'เงินประกันน้ำไฟ (บาท)' },
  { key: 'waterFlat', label: 'ค่าน้ำแบบเหมา' },
  { key: 'waterRate', label: 'อัตราค่าน้ำ' },
  { key: 'elecFlat', label: 'ค่าไฟแบบเหมา' },
  { key: 'elecRate', label: 'อัตราค่าไฟ' },
  { key: 'amp', label: 'กำลังไฟเบรคเกอร์ (AMP)' },
];

// deno-lint-ignore no-explicit-any
export function makeWorkbook(data: Record<string, any>): Uint8Array {
  const wb = XLSX.utils.book_new();
  // deno-lint-ignore no-explicit-any
  function add(name: string, aoa: any[][]) {
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = (aoa[0] || []).map((h) => ({
      wch: Math.min(42, Math.max(14, String(h || '').length + 4)),
    }));
    XLSX.utils.book_append_sheet(wb, ws, name);
  }

  const branchFields = data.branchFields || [];
  const partnerFields = data.partnerFields || [];
  const unitFields = data.unitFields || [];

  const branchBase = [
    ['code', 'รหัสสาข'], ['name', 'ชื่อสาข'], ['region', 'ภาค'],
    ['tambon', 'ตำบล'], ['amphoe', 'อำเภอ'], ['province', 'จังหวัด'],
    ['is7', 'มี 7ชุมชน'], ['reg7', 'ลงทะเบียน 7ชุมชน'], ['rentable', 'ปล่อยเช่าตามสัญญา'],
    ['total', 'พื้นที่เช่าทั้งหมด (ตร.ม.)'], ['rent', 'ค่าเช่า (บาท)'],
    ['store', 'พื้นที่ร้าน 7+Stock (ตร.ม.)'], ['park', 'พื้นที่ระยะร่น/จอดรถ (ตร.ม.)'],
    ['evCompany', 'บริษัท EV'], ['evHub', 'มี EV Hub'], ['evSlots', 'จำนวนช่อง EV'],
    ['adName', 'ป้ายโฆษณา'], ['water', 'ค่าน้ำ'], ['power', 'ค่าไฟ'],
    ['eaves', 'ผู้เช่าใต้ชายคา'], ['openDate', 'วันที่เปิดร้าน'], ['closeDate', 'วันที่ปิดร้าน'],
  ];

  // deno-lint-ignore no-explicit-any
  const branchHeaders = branchBase.map((x) => x[1]).concat(branchFields.map((x: any) => x.label));
  // deno-lint-ignore no-explicit-any
  const branchRows = (data.branches || []).map((b: any) => {
    const loc = b.loc || {}, extra = b.extra || {}, ev = extra.ev || {}, ad = extra.ad || {}, ut = extra.ut || {};
    return [
      b.code || '', b.name || '', b.region || '', b.tambon || '', b.amphoe || '', b.province || '',
      b.is7 === true ? 'มี' : b.is7 === false ? 'ไม่มี' : '',
      b.is7 === true ? (b.reg7 ? 'ลงทะเบียนแล้ว' : 'ยังไม่ลงทะเบียน') : '',
      loc.rentable === 'yes' ? 'ได้' : loc.rentable === 'no' ? 'ไม่ได้' : '',
      loc.total ?? '', loc.rent ?? '', loc.store ?? '', loc.park ?? '',
      ev.company || '', ev.hub === true ? 'มี' : ev.hub === false ? 'ไม่มี' : '', ev.slots ?? '',
      ad.name || '', ut.water ?? '', ut.power ?? '',
      // deno-lint-ignore no-explicit-any
      (b.eaves || []).map((x: any) => x.business || '').filter(Boolean).join('; '),
      b.openDate || '', b.closeDate || '',
      // deno-lint-ignore no-explicit-any
      ...branchFields.map((f: any) => (b.xvals || {})[f.key] ?? ''),
    ];
  });
  add('ข้อมูลร้าน', [branchHeaders, ...branchRows]);

  add('ข้อมูลล็อค', [
    ['รหัสสาข', 'ประเภทล็อค', 'จำนวนล็อค', 'ขนาดล็อค (ตร.ม.)'],
    // deno-lint-ignore no-explicit-any
    ...(data.locks || []).map((x: any) => [x.branchCode || '', x.type || '', x.count ?? '', x.area ?? '']),
  ]);

  // deno-lint-ignore no-explicit-any
  const branchMap = Object.fromEntries((data.branches || []).map((b: any) => [b.code, b]));
  // deno-lint-ignore no-explicit-any
  const partnerMap = Object.fromEntries((data.partners || []).map((p: any) => [p.id, p]));

  add('รายละเอียดล็อค', [
    // deno-lint-ignore no-explicit-any
    ['รหัสสาข', 'ชื่อสาขา', 'ธุรกิจ', 'คู่ค้า', 'ประเภทล็อค', 'ขนาดล็อค (ตร.ม.)', 'จำนวนล็อคที่ใช้', 'เลขล็อค', ...unitFields.map((f: any) => f.label)],
    // deno-lint-ignore no-explicit-any
    ...(data.units || []).map((u: any) => {
      const b = branchMap[u.branchCode] || {}, p = partnerMap[u.partnerId] || u;
      const partner = p.ptInfo ? Object.values(p.ptInfo).filter(Boolean).join(' ') : '';
      return [
        u.branchCode || '', b.name || '', u.business || '', partner,
        u.lockRef || '', u.lockArea ?? '', u.lockUse ?? '', (u.lockNos || []).join(', '),
        // deno-lint-ignore no-explicit-any
        ...unitFields.map((f: any) => (u.values || {})[f.key] ?? ''),
      ];
    }),
  ]);

  const partnerBase = [
    ['ptType', 'ประเภทคู่ค้า'], ['first', 'ชื่อ'], ['last', 'นามสกุล'],
    ['idNo', 'เลขบัตรประชาชน'], ['phone', 'เบอร์โทรศัพท์'], ['company', 'ชื่อบริษัท'],
    ['taxId', 'เลขทะเบียนนิติบุคคล'], ['cFirst', 'ชื่อผู้ติดต่อ'],
    ['cLast', 'นามสกุลผู้ติดต่อ'], ['cPhone', 'เบอร์ผู้ติดต่อ'],
    ['createdAt', 'วันที่สร้าง'], ['updatedAt', 'แก้ไขล่าสุด'],
  ];
  // deno-lint-ignore no-explicit-any
  const partnerRows = (data.partners || []).map((p: any) => {
    const info = p.ptInfo || {};
    return [
      p.ptType || '', info.first || '', info.last || '', info.idNo || '', info.phone || '',
      info.company || '', info.taxId || '', info.cFirst || '', info.cLast || '', info.cPhone || '',
      p.createdAt || '', p.updatedAt || '',
      // deno-lint-ignore no-explicit-any
      ...partnerFields.map((f: any) => (p.xvals || {})[f.key] ?? ''),
    ];
  });
  // deno-lint-ignore no-explicit-any
  add('ทะเบียนคู่ค้า', [partnerBase.map((x) => x[1]).concat(partnerFields.map((x: any) => x.label)), ...partnerRows]);

  add('ไฟล์ผังสาขา', [
    ['รหัสสาข', 'ชื่อไฟล์', 'วันที่อัปโหลด', 'ผู้เพิ่ม'],
    // deno-lint-ignore no-explicit-any
    ...(data.plans || []).map((p: any) => [p.branchCode || '', p.name || '', p.uploadedAt || '', p.by || '']),
  ]);

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return new Uint8Array(out);
}

// deno-lint-ignore no-explicit-any
export async function readExportData(client: SupabaseClient): Promise<Record<string, any>> {
  // deno-lint-ignore no-explicit-any
  const out: Record<string, any> = {};
  for (const name of exportCollections) {
    const { data, error } = await client.from(name).select('id, data');
    if (error) throw new Error(`Failed reading ${name}: ${error.message}`);
    out[name] = (data || []).map((row) => ({ ...(row.data || {}), id: row.id }));
  }
  const { data: cfgRows, error: cfgErr } = await client
    .from('app_config')
    .select('id, data')
    .in('id', ['xfields', 'fields']);
  if (cfgErr) throw new Error(`Failed reading app_config: ${cfgErr.message}`);
  const byId = Object.fromEntries((cfgRows || []).map((r) => [r.id, r.data || {}]));
  const x = byId.xfields || {};
  const f = byId.fields || {};
  out.branchFields = x.branch || [];
  out.partnerFields = x.partner || [];
  // deno-lint-ignore no-explicit-any
  out.unitFields = (f.list || defaultFields).filter((v: any) => v.key !== 'lockType' && String(v.label || '').trim() !== 'เลขล็อค');
  return out;
}
