// يستقبل أحداث منصة Biosyn Eg (biosyneg.com) وطلبات WooCommerce القديمة، موقّعة بـ HMAC-SHA256:
//   - طلب دفع (الشكل القديم: status + line_items)  ← عميل + عملية دخل
//   - biosyn_event = "subscription"  ← حالة الاشتراك (شغال / موقوف / ملغي / منتهي) وتاريخ انتهائه
//   - biosyn_event = "optout"        ← العميل ألغى الاشتراك في إيميلات المنصة
//   - biosyn_event = "lead"          ← طلب تواصل أو تقديم محاضر من المنصة (بدون حد الطلبات العام)
//   - biosyn_event = "expense"       ← تكلفة تشغيل من المنصة (حصة المحاضرين الفعلية أو التقديرية)
//   - biosyn_event = "activity"      ← نشاط الطالب (دقائق المشاهدة، آخر دخول، الكورسات) ومصدره، والطلاب الجدد كعملاء محتملين
//   - biosyn_event = "finance"       ← التحليل المالي الشهري (صفحة الحسابات)
//   - biosyn_event = "metrics"       ← مؤشرات الاشتراكات (MRR، التسرب، التجديد، القيمة الدائمة)
import { createClient } from "jsr:@supabase/supabase-js@2";

const ok = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
const last10 = (s: string) => (s || "").replace(/\D/g, "").slice(-10);
const MONTHS: [RegExp, number][] = [[/شهري|monthly|month/i, 1], [/ربع|quarter/i, 3], [/نصف|half|semi/i, 6], [/سنوي|annual|year|yearly/i, 12]];
// أسماء الباقات كما في المنصة
const PLAN_NAME: Record<number, string> = { 1: "الباقة الشهرية", 3: "الباقة ربع السنوية", 6: "الباقة نصف السنوية", 12: "الباقة السنوية" };
const CATS = ["باقة اشتراك", "كورس مسجل", "كورس تفاعلي", "دورة تفاعلية", "استشارة", "فعالية / ورشة"];
const clip = (v: unknown, n: number) => String(v ?? "").replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, n);

async function sign(secret: string, raw: string) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(raw)));
  return btoa(String.fromCharCode(...sig));
}
const same = (a: string, b: string) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const addMonths = (iso: string, n: number) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };
const cairoToday = () => new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);

type Db = ReturnType<typeof createClient>;
async function findContact(db: Db, email: string, phone: string) {
  const { data: all } = await db.from("contacts").select("id,data");
  const p10 = last10(phone), em = email.toLowerCase();
  return (all || []).find((c: { data: Record<string, unknown> }) => {
    const d = c.data || {};
    return (em && String(d.email || "").toLowerCase() === em) || (p10.length >= 9 && [d.phone, d.wa].some((x) => last10(String(x || "")) === p10));
  }) as { id: string; data: Record<string, any> } | undefined;
}
const newId = (p: string) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

Deno.serve(async (req) => {
  if (req.method !== "POST") return ok({ error: "method" }, 405);
  const raw = await req.text();
  if (raw.length > 64_000) return ok({ error: "too large" }, 413);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: sec } = await db.from("channel_secrets").select("woo_secret").eq("id", 1).single();
  const secret = sec?.woo_secret as string | undefined;
  const got = req.headers.get("x-wc-webhook-signature") || "";
  if (!secret || !got || !same(got, await sign(secret, raw))) return ok({ error: "bad signature" }, 401);

  let o: Record<string, any>;
  try { o = JSON.parse(raw); } catch { return ok({ ok: true, ping: true }); } // رسالة الاختبار عند إنشاء الويب هوك
  if (!o || o.id == null) return ok({ ok: true, ping: true });
  const ev = String(o.biosyn_event || "");
  const today = cairoToday();

  // ---------- حالة الاشتراك ----------
  if (ev === "subscription") {
    const email = /^\S+@\S+\.\S+$/.test(clip(o.email, 120)) ? clip(o.email, 120) : "";
    const phone = clip(o.phone, 30);
    if (!email && !phone) return ok({ ok: true, skipped: "no contact info" });
    const st = clip(o.status, 20);                 // active | paused | cancelled | expired
    const ends = /^\d{4}-\d{2}-\d{2}$/.test(clip(o.ends_at, 10)) ? clip(o.ends_at, 10) : "";
    const plan = clip(o.plan, 80);
    const found = await findContact(db, email, phone);
    const prev = found?.data || {};
    const live = st === "active" && (!ends || ends >= today);
    const daysLeft = ends ? Math.round((Date.parse(ends) - Date.parse(today)) / 864e5) : 99;
    const stage = live ? (daysLeft <= 7 ? "renew" : "member") : st === "paused" ? (prev.stage === "lead" ? "lead" : "lost") : (prev.stage === "lead" || prev.stage === "interested" ? prev.stage : "lost");
    const label: Record<string, string> = { active: "شغال", paused: "موقوف مؤقتًا", cancelled: "ملغي", expired: "منتهي" };
    const note = `اشتراك المنصة: ${label[st] || st}${plan ? " · " + plan : ""}${ends ? " · ينتهي " + ends : ""}`;
    const lastLog = (prev.log || []).slice(-1)[0];
    const log = lastLog && lastLog.x === note ? prev.log : [...(prev.log || []), { t: today, x: note }].slice(-100);
    const contact = {
      type: "student", okM: !!email, okW: false, src: "الموقع", stage, ...prev,
      name: prev.name || clip(o.name, 80) || "مشترك المنصة",
      phone: prev.phone || phone, email: prev.email || email,
      stage, exp: ends || prev.exp || "", subStatus: st, ...(plan ? { course: prev.course && !/باقة|اشتراك/.test(prev.course) ? prev.course : plan } : {}), log,
    };
    const { error } = await db.from("contacts").upsert({ id: found?.id || newId("s"), data: contact });
    if (error) return ok({ error: "contact: " + error.message }, 500);
    return ok({ ok: true, stage });
  }

  // ---------- إلغاء الاشتراك في الإيميلات ----------
  if (ev === "optout") {
    const email = /^\S+@\S+\.\S+$/.test(clip(o.email, 120)) ? clip(o.email, 120) : "";
    if (!email) return ok({ ok: true, skipped: "no email" });
    const found = await findContact(db, email, "");
    if (!found) return ok({ ok: true, skipped: "unknown contact" });
    const d = found.data;
    const log = [...(d.log || []), { t: today, x: "ألغى استقبال إيميلات المنصة" }].slice(-100);
    const { error } = await db.from("contacts").update({ data: { ...d, okM: false, unsub: d.okW ? d.unsub : true, log } }).eq("id", found.id);
    if (error) return ok({ error: "contact: " + error.message }, 500);
    return ok({ ok: true });
  }

  // ---------- طلب تواصل / تقديم محاضر ----------
  if (ev === "lead") {
    const name = clip(o.name, 80) || "زائر المنصة";
    const email = /^\S+@\S+\.\S+$/.test(clip(o.email, 120)) ? clip(o.email, 120) : "";
    const phoneRaw = clip(o.phone, 30), phone = last10(phoneRaw).length >= 8 ? phoneRaw : "";
    if (!email && !phone) return ok({ ok: true, skipped: "no contact info" });
    const course = clip(o.course, 120), message = clip(o.message, 500);
    const type = ["student", "instructor", "partner"].includes(clip(o.type, 20)) ? clip(o.type, 20) : (/محاضر/.test(course) ? "instructor" : /مؤسسي|شراكة/.test(course) ? "partner" : "student");
    const note = `طلب من المنصة${course ? " — " + course : ""}${message ? ": " + message : ""}`;
    const found = await findContact(db, email, phone);
    let id: string;
    if (found) {
      id = found.id;
      const d = found.data;
      const nd = { ...d, phone: d.phone || phone, email: d.email || email, course: d.course || course,
        type: d.type === "student" && type !== "student" ? type : d.type || type, log: [...(d.log || []), { t: today, x: note }].slice(-100) };
      const { error } = await db.from("contacts").update({ data: nd }).eq("id", id);
      if (error) return ok({ error: "contact: " + error.message }, 500);
    } else {
      id = newId("p");
      const { error } = await db.from("contacts").insert({ id, data: { name, phone, wa: "", email, type, stage: "lead", src: "الموقع", course, okM: false, okW: false, log: [{ t: today, x: note }] } });
      if (error) return ok({ error: "contact: " + error.message }, 500);
    }
    const title = (type === "instructor" ? "راجع تقديم المحاضر " : "رد على ") + name + (course ? ` (${course.slice(0, 60)})` : "");
    await db.from("tasks").insert({ title: title.slice(0, 200), due: today, contact_id: id });
    return ok({ ok: true, contact: id });
  }

  // ---------- نشاط الطالب على المنصة + مصدره ----------
  if (ev === "activity") {
    const email = /^\S+@\S+\.\S+$/.test(clip(o.email, 120)) ? clip(o.email, 120) : "";
    const phone = clip(o.phone, 30);
    if (!email) return ok({ ok: true, skipped: "no email" });
    const n = (x: unknown) => Math.max(0, Math.round(Number(x) || 0));
    const dt = (x: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(clip(x, 10)) ? clip(x, 10) : "";
    const pa = { su: dt(o.signup), ll: dt(o.last_login), wm: n(o.wmin), w30: n(o.w30), lw: dt(o.last_watch), cs: n(o.courses),
      ld: n(o.lec_done), ce: n(o.certs), s1: clip(o.src_first, 60), s2: clip(o.src_signup, 60), ref: clip(o.ref, 80), ban: !!o.banned, at: today };
    const src = pa.s2 || pa.s1;
    const found = await findContact(db, email, phone);
    if (found) {
      const d = found.data;
      const nd = { ...d, pa, phone: d.phone || phone, ...(o.role === "instructor" && (d.type || "student") === "student" ? { type: "instructor", ps: d.ps || "apply" } : {}), ...(src && (!d.src || d.src === "الموقع") ? { src } : {}), ...(pa.ref && !d.refBy ? { refBy: pa.ref } : {}),
        ...(o.optout ? { okM: false } : {}) };
      const { error } = await db.from("contacts").update({ data: nd }).eq("id", found.id);
      if (error) return ok({ error: "contact: " + error.message }, 500);
      return ok({ ok: true, contact: found.id });
    }
    if (o.banned) return ok({ ok: true, skipped: "banned" });
    const inst = o.role === "instructor";
    const id = newId("a");
    const { error } = await db.from("contacts").insert({ id, data: {
      name: clip(o.name, 80) || email.split("@")[0], phone, wa: "", email, type: inst ? "instructor" : "student", stage: "lead", src: src || "الموقع",
      course: "", okM: !o.optout, okW: false, pa, ...(pa.ref ? { refBy: pa.ref } : {}), ...(inst ? { ps: "apply" } : {}),
      log: [{ t: pa.su || today, x: (inst ? "سجّل حساب محاضر على المنصة" : "أنشأ حسابًا على المنصة") + (src ? " · المصدر: " + src : "") }] } });
    if (error) return ok({ error: "contact: " + error.message }, 500);
    return ok({ ok: true, contact: id, created: true });
  }

  // ---------- مؤشرات الاشتراكات ----------
  if (ev === "metrics") {
    const data = o.data && typeof o.data === "object" ? o.data : null;
    if (!data || JSON.stringify(data).length > 20000) return ok({ error: "bad metrics" }, 400);
    const { error } = await db.from("platform_metrics").upsert({ id: 1, data, updated_at: new Date().toISOString() });
    if (error) return ok({ error: "metrics: " + error.message }, 500);
    return ok({ ok: true });
  }

  // ---------- التحليل المالي (نفس بيانات صفحة الحسابات في لوحة المنصة) ----------
  if (ev === "finance") {
    const data = o.data && typeof o.data === "object" ? o.data : null;
    if (!data || JSON.stringify(data).length > 150000) return ok({ error: "bad finance" }, 400);
    const { error } = await db.from("platform_metrics").upsert({ id: 2, data, updated_at: new Date().toISOString() });
    if (error) return ok({ error: "finance: " + error.message }, 500);
    return ok({ ok: true });
  }

  // ---------- تكلفة تشغيل من المنصة (حصة المحاضرين الفعلية أو التقديرية) ----------
  if (ev === "expense") {
    const id = clip(o.id, 80);
    if (!/^pe-[A-Za-z0-9-]+$/.test(id)) return ok({ error: "bad id" }, 400);
    const amt = Math.round((Number(o.amt) || 0) * 100) / 100;
    if (o.delete || !(amt > 0)) {
      const { error } = await db.from("txns").delete().eq("id", id);
      if (error) return ok({ error: "txn: " + error.message }, 500);
      return ok({ ok: true, removed: id });
    }
    const date = /^\d{4}-\d{2}-\d{2}$/.test(clip(o.date, 10)) ? clip(o.date, 10) : today;
    const status = clip(o.status, 10) === "paid" ? "paid" : "pending";
    const data = { kind: "out", amt, date, cat: clip(o.cat, 60) || "رواتب ومحاضرين", method: clip(o.method, 40) || "تحويل بنكي",
      item: clip(o.item, 200), qty: 1, status, ref: clip(o.ref, 60), note: clip(o.note, 160) || "منصة Biosyn · تكلفة تشغيل", src: "platform" };
    const { error } = await db.from("txns").upsert({ id, data });
    if (error) return ok({ error: "txn: " + error.message }, 500);
    return ok({ ok: true, txn: id });
  }

  // ---------- طلب دفع ----------
  const status = String(o.status || "");
  const oid = String(o.id);
  const txId = "woo-" + oid;

  if (status === "refunded") {
    const { data: t } = await db.from("txns").select("data").eq("id", txId).maybeSingle();
    if (t && t.data.status !== "refund") await db.from("txns").update({ data: { ...t.data, status: "refund" } }).eq("id", txId);
    return ok({ ok: true, refunded: !!t });
  }
  if (status !== "completed" && status !== "processing") return ok({ ok: true, skipped: status });

  const fromPlatform = String(o.biosyn_note || "").startsWith("منصة Biosyn");
  const b = o.billing || {};
  const name = `${b.first_name || ""} ${b.last_name || ""}`.trim() || "عميل الموقع";
  const email = /^\S+@\S+\.\S+$/.test(String(b.email || "")) ? String(b.email).trim() : "";
  const phone = String(b.phone || "").trim().slice(0, 30);
  const date = String(o.date_created || o.date_paid || new Date().toISOString()).slice(0, 10);
  const items = (Array.isArray(o.line_items) ? o.line_items : []) as { name?: string; quantity?: number }[];
  let itemName = items.map((i) => i.name).filter(Boolean).join(" + ").slice(0, 200);
  const qty = Math.max(1, items.reduce((s, i) => s + (Number(i.quantity) || 1), 0));
  const amt = Number(o.total) || 0;
  const cpn = (Array.isArray(o.coupon_lines) ? o.coupon_lines : []).map((x: { code?: string }) => String(x.code || "")).filter(Boolean).join(", ").slice(0, 80);
  const givenCat = CATS.includes(String(o.biosyn_cat || "")) ? String(o.biosyn_cat) : "";

  const found = await findContact(db, email, phone);
  const isPlan = givenCat ? givenCat === "باقة اشتراك" : true;
  const months = isPlan ? (MONTHS.find(([re]) => re.test(itemName)) || [null, 0])[1] as number : 0;
  if (months && PLAN_NAME[months] && /اشتراك|باقة/.test(itemName)) itemName = PLAN_NAME[months];
  const prev = found?.data || {};
  const exp = months ? addMonths(prev.exp && prev.exp > date ? prev.exp : date, months) : prev.exp || "";
  const log = [...(prev.log || []), { t: date, x: `طلب من الموقع #${oid}: ${itemName || "—"} (${amt} ج)` }].slice(-100);
  const cid = found?.id || newId("w");
  const contact = {
    type: "student", okM: fromPlatform && !!email, okW: false, ...prev, name: prev.name || name,
    phone: prev.phone || phone, wa: prev.wa || "", email: prev.email || email,
    stage: months ? "member" : (prev.stage === "lead" || !prev.stage ? "member" : prev.stage),
    src: prev.src || "الموقع", course: itemName || prev.course || "", exp, log,
  };
  const { error: ce } = await db.from("contacts").upsert({ id: cid, data: contact });
  if (ce) return ok({ error: "contact: " + ce.message }, 500);

  if (amt > 0) {
    const cat = givenCat || (/workshop|event|فعالية|ورشة/i.test(itemName) ? "فعالية / ورشة" : months || /باقة|plan|membership|subscription/i.test(itemName) ? "باقة اشتراك" : "كورس مسجل");
    const pm = String(o.biosyn_method || o.payment_method_title || o.payment_method || "");
    const method = /vodafone|فودافون/i.test(pm) ? "فودافون كاش" : /insta|إنستا|انستا/i.test(pm) ? "إنستاباي" : /paypal/i.test(pm) ? "PayPal" : /bank|تحويل/i.test(pm) ? "تحويل بنكي" : /cod|cash|كاش|الدفع عند/i.test(pm) ? "كاش" : "كارت / بوابة دفع";
    const { error: te } = await db.from("txns").upsert({
      id: txId,
      data: { kind: "in", amt, date, cat, method, item: itemName, qty, status: "paid", ref: "#" + oid, con: cid, note: o.biosyn_note ? String(o.biosyn_note).slice(0, 120) : "WooCommerce", ...(cpn ? { cpn } : {}) },
    });
    if (te) return ok({ error: "txn: " + te.message }, 500);
  }
  return ok({ ok: true, contact: cid, txn: amt > 0 ? txId : null });
});
