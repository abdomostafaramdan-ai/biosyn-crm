// النشر على السوشيال ميديا من الـ CRM عبر Zernio (فيسبوك، إنستجرام، تيك توك، X، سناب شات).
// ops: status · key (حفظ مفتاح Zernio — صلاحية الفريق) · publish · cancel · sync (كرون أو مستخدم)
// جروبات واتساب (وسناب شات لو مش مربوط) تتنشر يدويًا من الـ CRM بنقرة لكل جروب، والدالة دي بتعمل لها مهمة تذكير في موعدها.
import { createClient } from "jsr:@supabase/supabase-js@2";

const API = "https://zernio.com/api/v1";
const AUTO = ["facebook", "instagram", "tiktok", "twitter", "snapchat"];
const MANUAL_OK = ["snapchat", "tiktok"]; // لو مش مربوطين في Zernio: مشاركة يدوية بنقرة من الموبايل (مجانًا)
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const NAMES: Record<string, string> = { facebook: "فيسبوك", instagram: "إنستجرام", tiktok: "تيك توك", twitter: "X", snapchat: "سناب شات", whatsapp: "واتساب" };
const same = (a: string, b: string) => { if (!a || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

type Db = ReturnType<typeof createClient>;
type Acc = { id: string; platform: string; username: string; name: string; active: boolean };

async function z(key: string, path: string, init: RequestInit = {}) {
  const r = await fetch(API + path, { ...init, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(init.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, ok: r.ok, j: j as Record<string, any> };
}
async function accounts(key: string): Promise<Acc[] | { error: string }> {
  const { ok, status, j } = await z(key, "/accounts");
  if (status === 401 || status === 403) return { error: "مفتاح Zernio غير صحيح" };
  if (!ok) return { error: j.error || "تعذر الاتصال بـ Zernio" };
  const list = Array.isArray(j.accounts) ? j.accounts : Array.isArray(j) ? j : [];
  return list.map((a: any) => ({ id: String(a._id || a.id), platform: String(a.platform || ""), username: String(a.username || ""),
    name: String(a.displayName || a.display_name || a.username || ""), active: a.isActive !== false && a.is_active !== false }));
}
const zStatus = (s: string) => ["published", "failed", "partial", "scheduled", "publishing", "cancelled"].includes(s) ? s : s === "pending" ? "scheduled" : "publishing";

function readResults(post: any) {
  const out: Record<string, any> = {};
  for (const p of post?.platforms || []) {
    out[p.platform] = { status: p.status || "pending", url: p.platformPostUrl || p.platform_post_url || "", error: p.errorMessage || p.error_message || "" };
  }
  return out;
}

async function publish(db: Db, key: string, id: string) {
  const { data: p } = await db.from("social_posts").select("*").eq("id", id).maybeSingle();
  if (!p) return { error: "البوست مش موجود" };
  if (p.zid) return { error: "البوست ده اتبعت قبل كده" };
  const accs = key ? await accounts(key) : [];
  if ("error" in accs) return accs;
  const media = (p.media || []) as { url: string; type: string }[];
  const hasVideo = media.some((m) => m.type === "video");
  const auto = (p.nets as string[]).filter((n) => AUTO.includes(n));
  const platforms: any[] = [], skipped: Record<string, any> = {};
  for (const n of auto) {
    const a = accs.find((x) => x.platform === n && x.active);
    if (!a) { const man = MANUAL_OK.includes(n); skipped[n] = { status: man ? "manual" : "failed", error: man ? "" : `حساب ${NAMES[n]} مش مربوط في Zernio` }; continue; }
    const t: any = { platform: n, accountId: a.id };
    if (n === "facebook" && p.kind !== "post") t.platformSpecificData = { contentType: p.kind };
    if (n === "instagram") t.platformSpecificData = p.kind === "story" ? { contentType: "story" } : hasVideo ? { shareToFeed: true } : {};
    if (n === "snapchat") t.platformSpecificData = { contentType: p.kind === "reel" ? "spotlight" : "story" };
    if (n === "tiktok") t.platformSpecificData = { privacyLevel: "PUBLIC_TO_EVERYONE", allowComment: true, allowDuet: hasVideo, allowStitch: hasVideo,
      contentPreviewConfirmed: true, expressConsentGiven: true, ...(hasVideo ? {} : { mediaType: "photo", description: String(p.caption).slice(0, 4000) }) };
    if (n === "twitter" && [...String(p.caption)].length > 280) t.customContent = [...String(p.caption)].slice(0, 279).join("") + "…";
    platforms.push(t);
  }
  const manual = (p.nets as string[]).includes("whatsapp") || Object.values(skipped).some((r: any) => r.status === "manual");
  if (!platforms.length) {
    const later = !!p.when_at && new Date(p.when_at) > new Date();
    const st = manual ? (later ? "scheduled" : "published") : "failed";
    await db.from("social_posts").update({ status: st, results: skipped, task_done: !later, updated_at: new Date().toISOString() }).eq("id", id);
    return { ok: st !== "failed", status: st, results: skipped };
  }
  const future = p.when_at && new Date(p.when_at).getTime() > Date.now() + 60e3;
  const body: any = { content: p.caption || undefined, mediaItems: media.map((m) => ({ url: m.url, type: m.type })), platforms, timezone: "Africa/Cairo",
    externalId: p.id, ...(future ? { scheduledFor: new Date(p.when_at).toISOString() } : { publishNow: true }) };
  await db.from("social_posts").update({ status: "publishing", updated_at: new Date().toISOString() }).eq("id", id);
  const { status, j } = await z(key, "/posts", { method: "POST", body: JSON.stringify(body) });
  if (status >= 400) {
    const err = j.error || j.message || `Zernio رفض الطلب (${status})`;
    const results = { ...skipped, ...Object.fromEntries(platforms.map((t) => [t.platform, { status: "failed", error: String(err).slice(0, 300) }])) };
    await db.from("social_posts").update({ status: "failed", results, updated_at: new Date().toISOString() }).eq("id", id);
    return { error: String(err).slice(0, 300) };
  }
  const post = j.post || j;
  const results = { ...skipped, ...readResults(post) };
  for (const r of j.platformResults || []) if (r.status === "failed" && results[r.platform]) results[r.platform].error ||= String(r.error || "").slice(0, 300);
  const st = zStatus(String(post.status || (future ? "scheduled" : "publishing")));
  await db.from("social_posts").update({ zid: post._id || post.id || null, status: st, results, task_done: !future, updated_at: new Date().toISOString() }).eq("id", id);
  return { ok: true, status: st, results };
}

async function sync(db: Db, key: string | null) {
  const now = new Date().toISOString();
  let n = 0;
  if (key) {
    const { data: rows } = await db.from("social_posts").select("id,zid,results,status").in("status", ["scheduled", "publishing"]).not("zid", "is", null).limit(50);
    for (const r of rows || []) {
      const { ok, j } = await z(key, `/posts/${encodeURIComponent(r.zid)}`);
      if (!ok) continue;
      const post = j.post || j;
      const res = { ...(r.results || {}), ...readResults(post) };
      const st = zStatus(String(post.status || r.status));
      if (st !== r.status || JSON.stringify(res) !== JSON.stringify(r.results)) {
        await db.from("social_posts").update({ status: st, results: res, updated_at: now }).eq("id", r.id); n++;
      }
    }
  }
  // مهام تذكير للنشر اليدوي (جروبات واتساب / سناب شات) لما ييجي ميعاده
  const { data: due } = await db.from("social_posts").select("id,caption,nets,wa_groups,results,created_by,when_at,kind,zid")
    .eq("task_done", false).not("status", "in", "(draft,cancelled)").or(`when_at.is.null,when_at.lte.${now}`).limit(50);
  for (const p of due || []) {
    const wa = (p.nets || []).includes("whatsapp") ? (p.wa_groups || []).length : 0;
    const man = Object.entries(p.results || {}).filter(([, r]: any) => r?.status === "manual").map(([k]) => NAMES[k] || k);
    if (wa || man.length) {
      const what = [wa ? `${wa} جروب واتساب` : "", ...man].filter(Boolean).join(" و");
      const k = p.kind === "story" ? "الستوري" : p.kind === "reel" ? "الريلز" : "البوست";
      await db.from("tasks").insert({ title: `انشر ${k} على ${what}: ${String(p.caption || "").slice(0, 60)}`.slice(0, 200),
        due: new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10), assigned_to: p.created_by, assignees: p.created_by ? [p.created_by] : [] });
    }
    await db.from("social_posts").update({ task_done: true, ...(p.when_at && !p.zid ? { status: "published" } : {}) }).eq("id", p.id);
  }
  return n;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "method" });
  const url = Deno.env.get("SUPABASE_URL")!;
  const db = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  let b: Record<string, any>;
  try { b = await req.json(); } catch { return json(400, { error: "طلب غير صالح" }); }
  const { data: sec } = await db.from("channel_secrets").select("zernio_key,cron_key").eq("id", 1).single();
  const key = (sec?.zernio_key as string) || null;

  const cron = req.headers.get("x-cron-key") || "";
  if (cron) {
    if (!same(cron, String(sec?.cron_key || ""))) return json(401, { error: "bad key" });
    return json(200, { ok: true, updated: await sync(db, key) });
  }

  const uc = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") || "" } }, auth: { persistSession: false } });
  const { data: { user } } = await uc.auth.getUser();
  if (!user) return json(401, { error: "سجّل الدخول أولاً" });
  const perm = async (p: string) => (await uc.rpc("has_perm", { p })).data === true;
  if (!(await perm("camp"))) return json(403, { error: "صفحة السوشيال محتاجة صلاحية الحملات" });

  if (b.op === "status") {
    if (!key) return json(200, { connected: false, accounts: [], admin: await perm("users") });
    const a = await accounts(key);
    if ("error" in a) return json(200, { connected: false, error: a.error, accounts: [], admin: await perm("users") });
    return json(200, { connected: true, accounts: a.map(({ id, platform, username, name, active }) => ({ id, platform, username, name, active })), admin: await perm("users") });
  }
  if (b.op === "key") {
    if (!(await perm("users"))) return json(403, { error: "حفظ المفتاح لمدير النظام فقط" });
    const k = String(b.key || "").trim();
    if (k === "") { await db.from("channel_secrets").update({ zernio_key: null }).eq("id", 1); return json(200, { connected: false, accounts: [] }); }
    if (!/^[A-Za-z0-9_\-.]{16,200}$/.test(k)) return json(400, { error: "شكل المفتاح غير صحيح" });
    const a = await accounts(k);
    if ("error" in a) return json(400, { error: a.error });
    await db.from("channel_secrets").update({ zernio_key: k }).eq("id", 1);
    return json(200, { connected: true, accounts: a });
  }
  if (b.op === "publish") {
    const id = String(b.id || "");
    const { data: own } = await uc.from("social_posts").select("id").eq("id", id).maybeSingle();
    if (!own) return json(404, { error: "البوست مش موجود" });
    if (!key) {
      const { data: p } = await db.from("social_posts").select("nets").eq("id", id).single();
      if ((p?.nets || []).some((n: string) => AUTO.includes(n) && !MANUAL_OK.includes(n))) return json(400, { error: "اربط حسابات السوشيال الأول (مفتاح Zernio من صفحة السوشيال)" });
    }
    const r = await publish(db, key || "", id);
    return "error" in r ? json(400, r) : json(200, r);
  }
  if (b.op === "cancel") {
    const id = String(b.id || "");
    const { data: p } = await uc.from("social_posts").select("id,zid,status").eq("id", id).maybeSingle();
    if (!p) return json(404, { error: "البوست مش موجود" });
    if (p.zid && key && p.status === "scheduled") {
      const { ok, j } = await z(key, `/posts/${encodeURIComponent(p.zid)}`, { method: "DELETE" });
      if (!ok) return json(400, { error: j.error || "تعذر إلغاء الجدولة في Zernio" });
    }
    await db.from("social_posts").update({ status: "cancelled", task_done: true, updated_at: new Date().toISOString() }).eq("id", id);
    return json(200, { ok: true });
  }
  if (b.op === "sync") return json(200, { ok: true, updated: await sync(db, key) });
  return json(400, { error: "أمر غير معروف" });
});
