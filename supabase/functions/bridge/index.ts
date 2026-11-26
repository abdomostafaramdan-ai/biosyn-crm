// Biosyn CRM ↔ المنصة: أوامر على اشتراك الطالب، كود خصم شخصي، ومساعد AI يجيب عن بيانات الـ CRM.
// المستخدم لازم يكون مسجّل دخول؛ أوامر الاشتراك والكوبون تحتاج صلاحية الحسابات (fin)، والمساعد يرى فقط ما يسمح به RLS للمستخدم.
// الطلب للمنصة موقّع HMAC-SHA256 بنفس سر الربط (channel_secrets.woo_secret) مع ختم وقت ضد إعادة الإرسال.
import { createClient } from "jsr:@supabase/supabase-js@2";

const PLATFORM = "https://qdlvvwwlsofcngedoaya.supabase.co/functions/v1/crm-bridge";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const clip = (v: unknown, n: number) => String(v ?? "").replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, n);

async function hmac(secret: string, raw: string) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(raw)))));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "method" });
  const url = Deno.env.get("SUPABASE_URL")!;
  const auth = req.headers.get("Authorization") || "";
  const uc = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const sc = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: { user } } = await uc.auth.getUser();
  if (!user) return json(401, { error: "سجّل الدخول أولاً" });
  const perm = async (p: string) => (await uc.rpc("has_perm", { p })).data === true;
  if (!(await perm("read"))) return json(403, { error: "حسابك غير مفعّل" });
  let b: Record<string, any>;
  try { b = await req.json(); } catch { return json(400, { error: "طلب غير صالح" }); }
  const { data: me } = await sc.from("profiles").select("name,email").eq("id", user.id).maybeSingle();
  const who = clip(me?.name || me?.email || "", 60);

  const { data: sec } = await sc.from("channel_secrets").select("woo_secret").eq("id", 1).single();
  const call = async (body: Record<string, unknown>) => {
    const raw = JSON.stringify({ ...body, ts: Date.now() });
    const r = await fetch(PLATFORM, { method: "POST", headers: { "Content-Type": "application/json", "x-crm-signature": await hmac(sec?.woo_secret || "", raw) }, body: raw });
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok, j };
  };

  // ---------- أوامر على اشتراك الطالب / كود خصم ----------
  if (b.op === "sub" || b.op === "coupon") {
    if (!(await perm("fin"))) return json(403, { error: "الأمر ده محتاج صلاحية الحسابات" });
    const { data: row } = await uc.from("contacts").select("id,data").eq("id", clip(b.contact_id, 80)).maybeSingle();
    const email = String(row?.data?.email || "").trim();
    if (!row || !email) return json(400, { error: "العميل ملوش بريد إلكتروني مسجّل" });
    let body: Record<string, unknown>, label = "";
    if (b.op === "sub") {
      const action = clip(b.action, 10), days = Math.round(Number(b.days) || 0);
      if (!["extend", "pause", "resume", "cancel"].includes(action)) return json(400, { error: "أمر غير معروف" });
      if (action === "extend" && !(days >= 1 && days <= 365)) return json(400, { error: "عدد الأيام بين 1 و365" });
      body = { op: "sub", email, action, days: action === "extend" ? days : null, note: [who, clip(b.note, 200)].filter(Boolean).join(" · ") };
      label = { extend: `تمديد الاشتراك ${days} يوم`, pause: "إيقاف الاشتراك مؤقتًا", resume: "استئناف الاشتراك", cancel: "إلغاء الاشتراك" }[action]!;
    } else {
      const pct = Math.round(Number(b.pct) || 0), days = Math.round(Number(b.days) || 7);
      if (!(pct >= 5 && pct <= 90)) return json(400, { error: "نسبة الخصم بين 5 و90" });
      body = { op: "coupon", email, pct, days, by: who };
    }
    const { ok, j } = await call(body);
    if (!ok) return json(400, { error: j.error || "المنصة رفضت الطلب" });
    if (b.op === "coupon") label = `كود خصم شخصي ${j.code} (${j.pct}%، صالح حتى ${j.expires})`;
    const today = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);
    const d = row.data || {};
    const upd: Record<string, unknown> = { ...d, log: [...(d.log || []), { t: today, x: `${label} من الـ CRM${who ? " بواسطة " + who : ""}` }].slice(-100) };
    if (b.op === "sub" && j.status) { upd.subStatus = j.status; if (j.ends_at && j.status === "active") upd.exp = j.ends_at; }
    await sc.from("contacts").update({ data: upd }).eq("id", row.id);
    return json(200, { ...j, label });
  }

  // ---------- مساعد AI ----------
  if (b.op === "ai") {
    const q = clip(b.question, 1500);
    if (!q) return json(400, { error: "اكتب سؤالك" });
    const fin = await perm("fin");
    const [cs, ts, tk, pm] = await Promise.all([
      uc.from("contacts").select("id,data"),
      fin ? uc.from("txns").select("id,data") : Promise.resolve({ data: [] as any[] }),
      uc.from("tasks").select("title,due,done,contact_id").eq("done", false),
      fin ? uc.from("platform_metrics").select("data,updated_at").maybeSingle() : Promise.resolve({ data: null }),
    ]);
    const nameOf: Record<string, string> = {};
    const contacts = (cs.data || []).map((r: any) => {
      const d = r.data || {}, pa = d.pa || {};
      nameOf[r.id] = d.name || "";
      return [d.name, d.type, d.stage, d.src || "", d.course || "", d.exp || "", d.nxt || "", d.subStatus || "", d.blocked ? 1 : 0,
        pa.wm ?? "", pa.w30 ?? "", pa.lw || "", pa.ll || "", pa.cs ?? "", pa.ce ?? "", pa.su || "", (d.log || []).slice(-1)[0]?.t || "", d.lostWhy || "", d.deal ?? "", d.ps || ""];
    });
    const txns = (ts.data || []).map((r: any) => { const t = r.data || {}; return [t.date, t.kind, Number(t.amt) || 0, t.cat || "", t.item || "", t.method || "", t.status || "paid", nameOf[t.con] || ""]; });
    const context = JSON.stringify({
      contacts_columns: ["name", "type(student|instructor|partner)", "stage(lead|interested|member|renew|lost)", "source", "course_or_plan", "subscription_ends", "next_followup", "platform_sub_status", "blocked", "watch_min_total", "watch_min_30d", "last_watch", "last_login", "courses_started", "certificates", "signup_date", "last_activity", "loss_reason", "deal_value", "pipeline_stage"],
      contacts,
      ...(fin ? { txns_columns: ["date", "kind(in=income,out=expense)", "amount_egp", "category", "item", "method", "status", "customer"], txns } : { note: "المستخدم ليس لديه صلاحية رؤية الحسابات" }),
      open_tasks: (tk.data || []).map((t: any) => [t.title, t.due, nameOf[t.contact_id] || ""]),
      ...(pm.data ? { subscription_metrics: pm.data.data } : {}),
    });
    const history = (Array.isArray(b.history) ? b.history : []).slice(-6).map((m: any) => ({ role: m?.role === "assistant" ? "assistant" : "user", content: clip(m?.content, 1500) }));
    const { ok, j } = await call({ op: "ai", question: q, context, history });
    if (!ok) return json(502, { error: j.error || "المساعد غير متاح الآن" });
    return json(200, { reply: j.reply });
  }

  return json(400, { error: "أمر غير معروف" });
});
