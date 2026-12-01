/* Admin → «الحسابات»: the money page.
   Data: admin_finance() RPC (Cairo months; staff and test accounts excluded) + finance_expenses / finance_targets tables.
   Reads like a monthly management report: statement of the month, growth vs last month, pace of the running month,
   subscriptions, a comparison table, a diagnosis with numbers and a suggested fix, unit economics and break-even. */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const N = (v) => Number(v || 0);
  const n0 = (v) => Math.round(N(v)).toLocaleString('en-US');
  const egp = (v) => n0(v) + ' ج';
  const k = (v) => { const a = Math.abs(N(v)); return (N(v) < 0 ? '−' : '') + (a >= 1e6 ? (a / 1e6).toFixed(1) + 'M' : a >= 1e4 ? Math.round(a / 1e3) + 'K' : a >= 1e3 ? (a / 1e3).toFixed(1) + 'K' : Math.round(a)); };
  const pc = (v) => (v == null || !isFinite(v) || v === 0 ? '0%' : (Math.abs(v) >= 10 ? Math.round(v) : v.toFixed(1)) + '%');
  const ratio = (a, b) => (N(b) ? (N(a) / N(b)) * 100 : null);
  const grow = (c, p) => (N(p) ? ((N(c) - N(p)) / Math.abs(N(p))) * 100 : null);
  const MON = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  const mName = (m) => MON[+m.slice(5, 7) - 1];
  const mFull = (m) => mName(m) + ' ' + m.slice(0, 4);
  const dim = (m) => new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate();
  const GW = { manual: 'تحويل يدوي (إنستاباي / محفظة)', fawaterk: 'فواتيرك (أونلاين)', paymob: 'Paymob', kashier: 'Kashier', stripe: 'Stripe' };
  const CATS = ['إعلانات ممولة', 'أدوات وسيرفرات', 'رواتب وفريق', 'تصميم ومحتوى', 'تسجيل وتصوير', 'إيجار ومكتب', 'ضرائب ورسوم', 'أخرى'];
  const C0 = { cash: '#c6f84a', earned: '#8ec9ff', profit: '#7ee7c8', loss: '#ff8a7a', cost: '#ff8a7a', muted: '#6c72b0', prev: '#8a8fc0', newc: '#c6f84a', ren: '#8ea2ff', target: '#ffc24d' };
  let C = C0;
  const KEY = 'biosyn.admin.finance';
  const pref = (() => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { return {}; } })();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(pref)); } catch (e) {} };

  // ---------- derived numbers for one month ----------
  function calc(m, data) {
    const cur = m.m === data.today.slice(0, 7);
    const day = cur ? +data.today.slice(8, 10) : dim(m.m);
    const net = N(m.cash) - N(m.fees) - N(m.refunds);
    const cost = N(m.inst) + N(m.other);
    const profit = net - cost;
    const renew = Math.max(0, N(m.subs) - N(m.subs_new));
    return Object.assign({}, m, {
      cur, day, days: dim(m.m), net, cost, profit, renew,
      margin: ratio(profit, m.cash), discPct: ratio(m.disc, m.gross),
      ticket: N(m.orders) ? N(m.cash) / N(m.orders) : 0,
      arpu: N(m.active_end) ? N(m.sub_cash) / N(m.active_end) : 0,
      convV: ratio(m.payers, m.visitors), convS: ratio(m.subs_new, m.signups),
      abandonPct: ratio(m.abandoned, m.attempt_users), manualPct: ratio(m.manual_n, m.orders),
      proj: cur ? project(data, m, 'v', 'cash') : N(m.cash),
      projSubs: cur ? project(data, m, 's', 'subs') : N(m.subs),
    });
  }
  // end-of-month forecast for the running month. First 10 days: what we have + the rest of the month as it went last
  // month (one big day early on would otherwise explode a run-rate). After that: the current daily run-rate.
  function project(data, m, key, field) {
    const day = +data.today.slice(8, 10), len = dim(m.m), have = N(m[field]);
    const pm = prevMonth(m.m), pd = data.days.filter((x) => x.d.slice(0, 7) === pm);
    if (day < 10 && pd.length) {
      const plen = dim(pm), cut = Math.min(day, plen), total = pd.reduce((t, x) => t + N(x[key]), 0);
      const before = pd.filter((x) => +x.d.slice(8, 10) <= cut).reduce((t, x) => t + N(x[key]), 0);
      return have + Math.max(0, total - before);
    }
    return day ? (have / day) * len : have;
  }
  // cumulative daily cash of a month from data.days
  function cum(data, m, key = 'v') {
    const out = Array(dim(m)).fill(0); let run = 0;
    for (let d = 1; d <= dim(m); d++) { const iso = `${m}-${String(d).padStart(2, '0')}`; const x = data.days.find((z) => z.d === iso); run += x ? N(x[key]) : 0; out[d - 1] = run; }
    return out;
  }
  const prevMonth = (m) => { const y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1; return mo ? `${y}-${String(mo).padStart(2, '0')}` : `${y - 1}-12`; };

  // ---------- small pieces ----------
  const gchip = (g, opts = {}) => {
    if (g == null) return `<span class="fn-g is-flat">${opts.empty || 'أول شهر'}</span>`;
    const good = opts.invert ? g <= 0 : g >= 0;
    return `<span class="fn-g ${good ? 'is-up' : 'is-down'}">${g >= 0 ? '▲' : '▼'} ${pc(Math.abs(g))}</span>`;
  };
  const tip = (t) => `<title>${t}</title>`;

  // statement of the month: floating bars from gross price down to net profit
  function statement(f) {
    const top = Math.max(N(f.gross), N(f.cash), 1);
    const rows = [];
    let run = N(f.gross);
    const total = (label, v, cls, note) => rows.push({ label, v, from: 0, to: v, cls, total: true, note });
    const minus = (label, v, note) => { if (!N(v) && !note) return; rows.push({ label, v: -N(v), from: run - N(v), to: run, cls: 'is-cost', note }); run -= N(v); };
    total('قيمة المبيعات بالسعر الأصلي', N(f.gross), 'is-gross', `${n0(f.orders)} عملية`);
    minus('خصومات وكوبونات', f.disc, f.discPct != null ? `${pc(f.discPct)} من السعر` : '');
    run = N(f.cash); total('المحصّل فعليًا', N(f.cash), 'is-cash', f.cur ? `حتى ${f.day} ${mName(f.m)}` : '');
    minus('رسوم بوابات الدفع', f.fees, !N(f.fees) && N(f.orders) - N(f.manual_n) > 0 ? 'غير مسجّلة' : '');
    minus('مبالغ مستردة', f.refunds);
    minus('حصة المحاضرين', f.inst, f.inst_est ? 'تقديري حتى تقفيل الشهر' : '');
    minus('مصروفات تشغيل أخرى', f.other, !N(f.other) ? 'لم تُسجَّل بعد' : '');
    rows.push({ label: 'صافي الربح', v: f.profit, from: Math.min(0, f.profit), to: Math.max(0, f.profit), cls: f.profit >= 0 ? 'is-profit' : 'is-loss', total: true, note: f.margin != null ? `هامش ${pc(f.margin)}` : '' });
    const minV = Math.min(0, f.profit), span = top - minV || 1, x = (v) => ((v - minV) / span) * 100;
    return `<div class="fn-wf" role="table" aria-label="كشف ${mFull(f.m)}">${rows.map((r) => `
      <div class="fn-wf-row ${r.total ? 'is-total' : ''}" role="row">
        <span class="fn-wf-l" role="cell">${r.total ? '' : '− '}${r.label}${r.note ? `<small>${r.note}</small>` : ''}</span>
        <span class="fn-wf-t" role="cell"><i class="${r.cls}" style="inset-inline-start:${x(r.from)}%;width:${Math.max(0.6, x(r.to) - x(r.from))}%"></i></span>
        <b class="fn-wf-v ${r.v < 0 ? 'neg' : ''}" role="cell">${r.v < 0 ? '−' : ''}${egp(Math.abs(r.v))}</b>
      </div>`).join('')}</div>`;
  }

  // monthly bars (cash) + earned step line + profit dots; growth label above each bar
  function trendChart(ms) {
    const W = 640, H = 250, P = { l: 46, r: 12, t: 30, b: 34 };
    const max = Math.max(1, ...ms.map((m) => Math.max(N(m.cash), N(m.earned), m.cur ? m.proj : 0))), min = Math.min(0, ...ms.map((m) => m.profit));
    const iw = W - P.l - P.r, ih = H - P.t - P.b, bw = Math.min(56, (iw / ms.length) * 0.55);
    const X = (i) => P.l + (iw / ms.length) * (i + 0.5), Y = (v) => P.t + ih - ((v - min) / (max - min || 1)) * ih;
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => min + (max - min) * t);
    let s = `<svg viewBox="0 0 ${W} ${H}" class="fn-svg" role="img" aria-label="الإيراد والربح لكل شهر">`;
    s += ticks.map((t) => `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(t)}" y2="${Y(t)}" class="fn-grid"/><text x="${P.l - 6}" y="${Y(t) + 4}" class="fn-ax" text-anchor="end">${k(t)}</text>`).join('');
    s += `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(0)}" y2="${Y(0)}" class="fn-base"/>`;
    ms.forEach((m, i) => {
      const g = i ? grow(m.cur ? m.proj : m.cash, ms[i - 1].cash) : null;
      if (m.cur && m.proj > N(m.cash)) s += `<rect x="${X(i) - bw / 2}" y="${Y(m.proj)}" width="${bw}" height="${Y(N(m.cash)) - Y(m.proj)}" class="fn-proj" rx="4">${tip(`متوقع بنهاية ${mName(m.m)}: ${egp(m.proj)}`)}</rect>`;
      s += `<path d="M${X(i) - bw / 2},${Y(0)} V${Y(N(m.cash)) + 4} q0,-4 4,-4 h${bw - 8} q4,0 4,4 V${Y(0)} Z" fill="${C.cash}">${tip(`${mFull(m.m)}\nالمحصّل: ${egp(m.cash)}\nالمكتسب: ${egp(m.earned)}\nصافي الربح: ${egp(m.profit)}`)}</path>`;
      s += `<text x="${X(i)}" y="${H - 12}" class="fn-ax" text-anchor="middle">${mName(m.m)}${m.cur ? '*' : ''}</text>`;
      if (g != null) s += `<text x="${X(i)}" y="${Y(Math.max(N(m.cash), m.cur ? m.proj : 0)) - 8}" text-anchor="middle" class="fn-gl ${g >= 0 ? 'up' : 'down'}">${g >= 0 ? '+' : '−'}${pc(Math.abs(g))}</text>`;
    });
    if (ms.length > 1) s += `<path d="${ms.map((m, i) => `${i ? 'L' : 'M'}${X(i)},${Y(N(m.earned))}`).join(' ')}" fill="none" stroke="${C.earned}" stroke-width="2"/>`;
    ms.forEach((m, i) => { s += `<circle cx="${X(i)}" cy="${Y(N(m.earned))}" r="4" fill="${C.earned}" stroke="var(--surface)" stroke-width="2">${tip(`المكتسب في ${mName(m.m)}: ${egp(m.earned)}`)}</circle>`;
      s += `<rect x="${X(i) - 5}" y="${Y(m.profit) - 5}" width="10" height="10" transform="rotate(45 ${X(i)} ${Y(m.profit)})" fill="${m.profit >= 0 ? C.profit : C.loss}" stroke="var(--surface)" stroke-width="2">${tip(`صافي الربح في ${mName(m.m)}: ${egp(m.profit)}`)}</rect>`; });
    return s + '</svg>';
  }

  // subscriptions per month: new vs renewals stacked
  function subsChart(ms) {
    const W = 640, H = 210, P = { l: 34, r: 12, t: 24, b: 34 };
    const max = Math.max(1, ...ms.map((m) => Math.max(N(m.subs), m.cur ? m.projSubs : 0))), iw = W - P.l - P.r, ih = H - P.t - P.b, bw = Math.min(56, (iw / ms.length) * 0.55);
    const X = (i) => P.l + (iw / ms.length) * (i + 0.5), Y = (v) => P.t + ih - (v / max) * ih;
    let s = `<svg viewBox="0 0 ${W} ${H}" class="fn-svg" role="img" aria-label="الاشتراكات لكل شهر">`;
    s += [0, 0.5, 1].map((t) => `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(max * t)}" y2="${Y(max * t)}" class="fn-grid"/><text x="${P.l - 6}" y="${Y(max * t) + 4}" class="fn-ax" text-anchor="end">${Math.round(max * t)}</text>`).join('');
    ms.forEach((m, i) => {
      const nw = N(m.subs_new), rn = m.renew, x = X(i) - bw / 2;
      if (m.cur && m.projSubs > N(m.subs)) s += `<rect x="${x}" y="${Y(m.projSubs)}" width="${bw}" height="${Y(N(m.subs)) - Y(m.projSubs)}" class="fn-proj" rx="4">${tip(`متوقع بنهاية الشهر: ${Math.round(m.projSubs)} اشتراك`)}</rect>`;
      s += `<rect x="${x}" y="${Y(nw)}" width="${bw}" height="${Math.max(0, Y(0) - Y(nw))}" fill="${C.newc}" rx="3">${tip(`${mFull(m.m)}: ${nw} اشتراك جديد`)}</rect>`;
      if (rn) s += `<rect x="${x}" y="${Y(nw + rn)}" width="${bw}" height="${Math.max(0, Y(nw) - Y(nw + rn) - 2)}" fill="${C.ren}" rx="3">${tip(`${mFull(m.m)}: ${rn} تجديد`)}</rect>`;
      s += `<text x="${X(i)}" y="${Y(N(m.subs)) - 6}" text-anchor="middle" class="fn-vl">${n0(m.subs)}</text><text x="${X(i)}" y="${H - 12}" class="fn-ax" text-anchor="middle">${mName(m.m)}${m.cur ? '*' : ''}</text>`;
    });
    return s + '</svg>';
  }

  // running month vs previous month, cumulative by day; projection and target
  function paceChart(data, cm, target) {
    const pm = prevMonth(cm.m), a = cum(data, cm.m), b = cum(data, pm), today = cm.day, len = Math.max(a.length, b.length);
    const proj = cm.proj, max = Math.max(1, b[b.length - 1], proj, N(target)), W = 640, H = 240, P = { l: 46, r: 14, t: 18, b: 30 };
    const iw = W - P.l - P.r, ih = H - P.t - P.b, X = (d) => P.l + ((d - 1) / (len - 1)) * iw, Y = (v) => P.t + ih - (v / max) * ih;
    const line = (arr, upto) => arr.slice(0, upto).map((v, i) => `${i ? 'L' : 'M'}${X(i + 1)},${Y(v)}`).join(' ');
    let s = `<svg viewBox="0 0 ${W} ${H}" class="fn-svg" role="img" aria-label="سباق الشهر">`;
    s += [0, 0.5, 1].map((t) => `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(max * t)}" y2="${Y(max * t)}" class="fn-grid"/><text x="${P.l - 6}" y="${Y(max * t) + 4}" class="fn-ax" text-anchor="end">${k(max * t)}</text>`).join('');
    [1, 8, 15, 22, len].forEach((d) => { s += `<text x="${X(d)}" y="${H - 10}" class="fn-ax" text-anchor="middle">${d}</text>`; });
    if (N(target)) s += `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(N(target))}" y2="${Y(N(target))}" stroke="${C.target}" stroke-dasharray="6 5" stroke-width="1.5"/><text x="${W - P.r}" y="${Y(N(target)) - 6}" class="fn-ax" fill="${C.target}" text-anchor="end">الهدف ${k(target)}</text>`;
    s += `<path d="${line(b, b.length)}" fill="none" stroke="${C.prev}" stroke-width="2" opacity=".8"/>`;
    s += `<path d="M${X(today)},${Y(a[today - 1])} L${X(len)},${Y(proj)}" fill="none" stroke="${C.cash}" stroke-width="2" stroke-dasharray="4 5" opacity=".7"/>`;
    s += `<path d="${line(a, today)} L${X(today)},${Y(0)} L${X(1)},${Y(0)} Z" fill="${C.cash}" opacity=".12"/><path d="${line(a, today)}" fill="none" stroke="${C.cash}" stroke-width="2.5"/>`;
    s += `<circle cx="${X(today)}" cy="${Y(a[today - 1])}" r="5" fill="${C.cash}" stroke="var(--surface)" stroke-width="2"/>`;
    s += `<circle cx="${X(len)}" cy="${Y(proj)}" r="4" fill="none" stroke="${C.cash}" stroke-width="2"/>`;
    for (let d = 1; d <= len; d++) s += `<rect x="${X(d) - iw / len / 2}" y="${P.t}" width="${iw / len}" height="${ih}" fill="transparent" class="fn-hit">${tip(`يوم ${d}\n${mName(cm.m)}: ${d <= today ? egp(a[d - 1]) : '—'}\n${mName(pm)}: ${d <= b.length ? egp(b[d - 1]) : '—'}`)}</rect>`;
    return s + '</svg>';
  }

  // ---------- diagnosis: problems with numbers + what to do ----------
  function diagnose(data, ms, f, cm) {
    const out = [], add = (sev, title, num, why, fix) => out.push({ sev, title, num, why, fix });
    const prev = ms[ms.indexOf(f) - 1];
    const exp = data.expiring || {};
    if (N(exp.n) >= 3) add('high', 'اشتراكات هتخلص خلال 30 يوم ولسه ما جددتش', `${n0(exp.n)} اشتراك · ≈ ${egp(exp.v)} شهريًا`,
      `دي فلوس متكررة ممكن تخسرها لو العميل ما جددش. أغلب الاشتراكات الحالية شهرية، فده بيتكرر كل شهر.`,
      ['إيميل + واتساب تذكير قبل الانتهاء بـ 7 و3 أيام ويوم الانتهاء، بزرار تجديد مباشر.', 'عرض ترقية للباقة نصف السنوية قبل الانتهاء (توفير واضح مقابل الشهري).', 'تابع نسبة التجديد هنا الشهر الجاي: الهدف 40% أو أكتر.']);
    if (f.discPct != null && f.discPct >= 30) {
      const top = (f.coupons || [])[0];
      add(f.discPct >= 50 ? 'high' : 'mid', 'الخصومات بتاكل جزء كبير من السعر', `${pc(f.discPct)} من قيمة المبيعات = ${egp(f.disc)}`,
        `كل 100 ج سعر أصلي دخل منها ${n0(100 - f.discPct)} ج بس.${top ? ` أكتر كود استخدامًا: ${top.k} (${n0(top.n)} مرة، خصم ${egp(top.d)}، ودخل منه ${egp(top.v)}).` : ''}`,
        ['حدّد عدد مرات استخدام لكل كود وتاريخ انتهاء قصير.', 'بدل الخصم الكبير في السعر، اعرض قيمة إضافية (شهر مجاني مع نصف السنوي، أو شهادة/جلسة) عشان تحافظ على السعر.', 'خلي الخصوم الكبيرة للباقات الطويلة بس، مش للشهري.']);
    }
    if (f.abandonPct != null && N(f.abandoned) >= 3 && f.abandonPct >= 15) add('mid', 'ناس بدأت تدفع وما كملتش', `${n0(f.abandoned)} محاولة · ${egp(f.abandoned_val)} ما دخلتش`,
      `${pc(f.abandonPct)} من اللي حاولوا يدفعوا في ${mName(f.m)} وقفوا في صفحة الدفع.`,
      ['رسالة متابعة تلقائية بعد ساعة وبعد 24 ساعة من محاولة الدفع (إيميل + واتساب).', 'راجع أخطاء بوابة الدفع ووضّح طرق الدفع البديلة (إنستاباي / محفظة) في نفس الصفحة.', 'اتصال سريع من الفريق للمحاولات الكبيرة (نصف سنوي / سنوي).']);
    if (f.manualPct != null && N(f.orders) >= 5 && f.manualPct >= 40) add('mid', 'معظم الدفع يدوي', `${pc(f.manualPct)} من العمليات (${n0(f.manual_n)} من ${n0(f.orders)})`,
      'الدفع اليدوي بياخد وقت مراجعة، بيأخر تفعيل الاشتراك، وبيزوّد احتمال الأخطاء والنصب.',
      ['خلّي الدفع الأونلاين (فواتيرك) هو الاختيار الأول والأوضح في صفحة الدفع.', 'فعّل الدفع بالمحافظ وفوري من خلال البوابة بدل التحويل اليدوي.', 'لو اليدوي لازم: تأكيد تلقائي برقم العملية بدل المراجعة الكاملة.']);
    const gwOrders = N(f.orders) - N(f.manual_n);
    if (gwOrders > 0 && !N(f.fees)) add('mid', 'رسوم بوابة الدفع مش متسجلة', `${n0(gwOrders)} عملية أونلاين برسوم = 0`,
      'كده صافي الربح الظاهر أعلى من الحقيقي، لأن البوابة بتخصم نسبة من كل عملية.',
      ['راجع كشف حساب فواتيرك للشهر وسجّل إجمالي الرسوم كمصروف «ضرائب ورسوم» هنا.', 'الأفضل نخلي ويبهوك البوابة يسجل الرسوم مع كل عملية تلقائيًا.']);
    const mPlans = (f.plans || []).filter((p) => N(p.dur) === 1 && p.k !== 'استشارة').reduce((s, p) => s + N(p.n), 0);
    if (N(f.subs) >= 5 && mPlans / N(f.subs) >= 0.6) add('mid', 'الاعتماد الأكبر على الباقة الشهرية', `${pc((mPlans / N(f.subs)) * 100)} من الاشتراكات شهرية`,
      'الشهري معناه إن الإيراد لازم يتكسب من جديد كل شهر، وأي شهر ضعيف في التجديد بيبان على طول.',
      ['اعرض الفرق بالجنيه بين الشهري ونصف السنوي بوضوح في صفحة الأسعار.', 'عرض ترقية داخل حساب الطالب بعد أول أسبوعين من الاشتراك الشهري.']);
    if (cm.cur && cm.day >= 1) {
      const pmArr = cum(data, prevMonth(cm.m)), same = pmArr[Math.min(cm.day, pmArr.length) - 1] || 0, g = grow(cm.cash, same);
      if (g != null && g <= -20) add(cm.day >= 7 ? 'high' : 'info', `${mName(cm.m)} ماشي أبطأ من الشهر اللي فات`, `${egp(cm.cash)} مقابل ${egp(same)} في نفس اليوم (${pc(g)})`,
        cm.day < 7 ? 'لسه أول الشهر والرقم ممكن يتغير بسرعة، بس تابعه يوميًا.' : 'الفرق كبير ومكمّل، محتاج حركة تسويقية دلوقتي مش آخر الشهر.',
        ['حدد حملة واحدة واضحة للأسبوع ده (بوست + إيميل للمسجلين اللي ما دفعوش).', 'ركّز على المسجلين الجدد: دول أقرب ناس للدفع.']);
    }
    if (prev && !prev.cur && !f.cur) { const g = grow(f.cash, prev.cash); if (g != null && g <= -10) add('high', 'الإيراد نزل عن الشهر اللي قبله', `${pc(g)} (${egp(f.cash)} مقابل ${egp(prev.cash)})`, 'راجع إيه اللي اتغير: حملة خلصت؟ زيارات أقل؟ تحويل أقل؟ الجدول تحت بيوضح كل بند.', ['قارن الزوار والحسابات الجديدة ونسبة التحويل في جدول المقارنة لمعرفة السبب.']); }
    const top3 = (() => { const ds = data.days.filter((d) => d.d.slice(0, 7) === f.m).map((d) => N(d.v)).sort((a, b) => b - a); const t = ds.slice(0, 3).reduce((s, v) => s + v, 0); return ds.length >= 5 && N(f.cash) ? (t / N(f.cash)) * 100 : null; })();
    if (top3 != null && top3 >= 45) add('info', 'الإيراد متركز في أيام قليلة', `أعلى 3 أيام = ${pc(top3)} من إيراد ${mName(f.m)}`,
      'ده معناه إن البيع بيحصل مع الحملات بس، ومفيش بيع ثابت يومي.', ['جدول محتوى ثابت (3 بوستات أسبوعيًا) وإيميل أسبوعي للمسجلين عشان يبقى فيه بيع يومي.', 'كرر الحملة الناجحة مرة كل شهر بدل مرة واحدة.']);
    if (f.convV != null && N(f.visitors) >= 200 && f.convV < 3) add('info', 'نسبة الزوار اللي بيدفعوا قليلة', `${pc(f.convV)} (${n0(f.payers)} من ${n0(f.visitors)} زائر)`,
      `من الحسابات الجديدة ${pc(f.convS)} اشتركوا، يعني المشكلة الأكبر في تحويل الزائر لحساب.`, ['زرار تسجيل مجاني واضح + محاضرة مجانية مقابل التسجيل.', 'آراء الطلاب وعدد المشتركين في صفحة الأسعار.']);
    if (N(data.deferred) > 0) add('info', 'فلوس محصّلة مقدمًا لشهور جاية', `${egp(data.deferred)}`,
      'دي فلوس الباقات الطويلة اللي اتدفعت كاملة، لكن الخدمة لسه هتتقدم في الشهور الجاية. الإيراد «المكتسب» بيوزعها على مدة الباقة.',
      ['ما تعتبرهاش ربح متاح للصرف كله. سيب جزء منها احتياطي لحصص المحاضرين والتشغيل في الشهور الجاية.']);
    if (!N(f.other)) add('info', 'مفيش مصروفات تشغيل متسجلة للشهر', 'الربح المعروض قبل الإعلانات والأدوات والرواتب',
      'من غير المصروفات دي مش هتعرف ربحك الحقيقي ولا نقطة التعادل.', ['سجّل مصروفات الشهر من قسم «المصروفات والهدف» تحت (إعلانات، سيرفرات، اشتراكات أدوات…).']);
    const order = { high: 0, mid: 1, info: 2 };
    return out.sort((a, b) => order[a.sev] - order[b.sev]);
  }

  // ---------- page ----------
  // platform adapter (admin page). The CRM passes its own with the same shape.
  const PLATFORM = {
    note: 'حسابات الفريق والتجارب مستبعدة',
    load: () => sb.rpc('admin_finance', { p_months: 12 }),
    addExpense: (m, x) => sb.insert('finance_expenses', { month: m + '-01', category: x.cat, amount_egp: x.v, note: x.note || '', recurring: !!x.rec }),
    delExpense: (id) => sb.remove('finance_expenses', { id: 'eq.' + id }),
    saveTarget: async (m, rev, subs) => {
      const row = { revenue_egp: rev || null, subs: subs || null, updated_at: new Date().toISOString() };
      const ex = await sb.one('finance_targets', { select: 'month', month: 'eq.' + m + '-01' });
      if (ex) await sb.update('finance_targets', { month: 'eq.' + m + '-01' }, row); else await sb.insert('finance_targets', Object.assign({ month: m + '-01' }, row));
    },
    toast: (t) => ui.toast(t), err: (e) => arErr(e),
  };
  window.financeDashboard = async function (main, adapter) {
    const A = Object.assign({}, PLATFORM, adapter || {});
    let data = null, sel = null;
    // chart colours can be themed per host through CSS custom properties on the container
    const cs = getComputedStyle(main), cv = (k) => (cs.getPropertyValue('--fn-c-' + k) || '').trim();
    C = Object.fromEntries(Object.entries(C0).map(([k, v]) => [k, cv(k) || v]));
    const load = async () => {
      if (!data) main.innerHTML = '<div class="bx-loading">جارٍ تجهيز الحسابات…</div>';
      try { data = await A.load(); }
      catch (e) { main.innerHTML = `<div class="bx-formmsg err">${esc(A.err(e))}</div>`; return; }
      if (!data || !data.months) { main.innerHTML = `<div class="bx-formmsg">${esc(A.empty || 'لا توجد بيانات بعد.')}</div>`; return; }
      render();
    };
    const render = () => {
      const ms = (data.months || []).map((m) => calc(m, data));
      if (!ms.length) { main.innerHTML = '<p class="bx-hint">لا توجد مدفوعات بعد.</p>'; return; }
      const cm = ms[ms.length - 1];
      if (!sel || !ms.find((m) => m.m === sel)) sel = pref.sel && ms.find((m) => m.m === pref.sel) ? pref.sel : (cm.day < 8 && ms.length > 1 ? ms[ms.length - 2].m : cm.m);
      const f = ms.find((m) => m.m === sel), i = ms.indexOf(f), p = ms[i - 1];
      // same-period comparison when the selected month is still running
      const pmCum = p ? cum(data, p.m) : null, pmCumN = p ? cum(data, p.m, 'n') : null, pmCumS = p ? cum(data, p.m, 's') : null;
      const same = (arr) => (arr ? arr[Math.min(f.day, arr.length) - 1] || 0 : 0);
      const cmpCash = f.cur ? same(pmCum) : p && p.cash, cmpOrders = f.cur ? same(pmCumN) : p && p.orders, cmpSubs = f.cur ? same(pmCumS) : p && p.subs;
      const tgt = cm.target || {};
      const diag = diagnose(data, ms, f, cm);
      const fixedCost = N(f.other) || N(p && p.other);
      const contrib = f.ticket * (1 - N(data.instructor_pct) / 100) - (N(f.orders) ? N(f.fees) / N(f.orders) : 0);
      const breakeven = fixedCost && contrib > 0 ? Math.ceil(fixedCost / contrib) : null;
      const rep = data.repeat || {};
      const kpi = (label, val, g, hint, cls = '', inv) => `<div class="fn-kpi ${cls}"><span>${label}</span><b>${val}</b><div>${gchip(g, { invert: inv, empty: p ? 'لا توجد مقارنة' : 'أول شهر' })}<small>${hint || ''}</small></div></div>`;
      const vsTxt = f.cur ? `مقابل نفس الفترة من ${p ? mName(p.m) : 'الشهر السابق'}` : p ? `مقابل ${mName(p.m)}` : '';

      main.innerHTML = `
      <div class="fn">
        <header class="fn-head">
          <div>
            <p class="bx-hint" style="margin:0">آخر تحديث ${esc(data.at)} بتوقيت القاهرة · ${esc(A.note)}</p>
            <div class="fn-months" role="group" aria-label="اختر الشهر">${ms.map((m) => `<button type="button" class="bx-chip" data-m="${m.m}" aria-pressed="${m.m === sel}">${mFull(m.m)}${m.cur ? ' · الجاري' : ''}</button>`).join('')}</div>
          </div>
          <div class="fn-actions"><button type="button" class="bs-btn bs-btn-secondary bs-btn-sm" id="fn-csv">تصدير CSV</button><button type="button" class="bs-btn bs-btn-secondary bs-btn-sm" id="fn-ref">تحديث</button></div>
        </header>

        <section class="fn-hero">
          <div class="fn-hero-main">
            <p class="fn-eyebrow">صافي الربح · ${mFull(f.m)}${f.cur ? ` (حتى يوم ${f.day})` : ''}</p>
            <div class="fn-big ${f.profit < 0 ? 'neg' : ''}">${f.profit < 0 ? '−' : ''}${egp(Math.abs(f.profit))}</div>
            <p class="fn-sub">من ${egp(f.cash)} محصّلة · هامش ${pc(f.margin)} ${p && !f.cur && N(p.profit) ? gchip(grow(f.profit, p.profit)) : ''}</p>
            <ul class="fn-facts">
              <li><b>${egp(f.earned)}</b><span>إيراد مكتسب فعليًا هذا الشهر</span></li>
              <li><b>${egp(data.deferred)}</b><span>محصّل مقدمًا لشهور جاية</span></li>
              <li><b>${egp(f.inst)}</b><span>حصة المحاضرين${f.inst_est ? ' (تقديري)' : ''}</span></li>
            </ul>
          </div>
          <div class="fn-hero-wf"><h3>كشف الشهر: من السعر لحد الربح</h3>${statement(f)}</div>
        </section>

        <div class="fn-kpis">
          ${kpi('المحصّل', egp(f.cash), grow(f.cash, cmpCash), vsTxt, 'is-lead')}
          ${kpi('الاشتراكات', n0(f.subs), grow(f.subs, cmpSubs), `${n0(f.subs_new)} جديد · ${n0(f.renew)} تجديد`)}
          ${kpi('عمليات الدفع', n0(f.orders), grow(f.orders, cmpOrders), `${n0(f.payers)} عميل دفع`)}
          ${kpi('متوسط قيمة العملية', egp(f.ticket), p && !f.cur ? grow(f.ticket, p.ticket) : null, f.cur ? 'خلال الشهر الجاري' : vsTxt)}
          ${kpi('الاشتراكات السارية', n0(f.active_end), p ? grow(f.active_end, p.active_end) : null, f.cur ? 'الآن' : 'في آخر الشهر')}
          ${kpi('الإيراد لكل مشترك ساري', egp(f.arpu), p && !f.cur ? grow(f.arpu, p.arpu) : null, 'ARPU')}
        </div>

        <div class="fn-grid">
          <section class="bx-panel fn-panel">
            <div class="fn-ph"><h3>سباق ${mName(cm.m)}</h3><div class="fn-legend"><span><i style="background:${C.cash}"></i>${mName(cm.m)}</span><span><i style="background:${C.prev}"></i>${mName(prevMonth(cm.m))}</span><span><i class="dash" style="border-color:${C.cash}"></i>المتوقع</span>${N(tgt.revenue) ? `<span><i class="dash" style="border-color:${C.target}"></i>الهدف</span>` : ''}</div></div>
            ${(() => { const pa = cum(data, prevMonth(cm.m)), sm = pa[Math.min(cm.day, pa.length) - 1] || 0, g = grow(cm.cash, sm);
              return `<p class="fn-pace">يوم ${cm.day} من ${cm.days}: <b>${egp(cm.cash)}</b>${sm ? ` · نفس اليوم في ${mName(prevMonth(cm.m))}: ${egp(sm)} ${gchip(g)}` : ''} · ${cm.day < 10 ? 'لو باقي الشهر مشي زي اللي فات' : 'بالمعدل الحالي'} هيقفل على <b>${egp(cm.proj)}</b>${N(tgt.revenue) ? ` · ${pc(ratio(cm.cash, tgt.revenue))} من الهدف` : ''}</p>`; })()}
            <div class="fn-chart" dir="ltr">${paceChart(data, cm, tgt.revenue)}</div>
            ${cm.day < 10 ? '<p class="bx-hint" style="margin:6px 0 0">في أول 10 أيام التوقع = اللي اتحصّل + باقي الشهر زي الشهر اللي فات، وبعدها بيتحسب بالمعدل اليومي الفعلي.</p>' : ''}
          </section>
          <section class="bx-panel fn-panel">
            <div class="fn-ph"><h3>الإيراد والربح لكل شهر</h3><div class="fn-legend"><span><i style="background:${C.cash}"></i>المحصّل</span><span><i style="background:${C.earned};border-radius:50%"></i>المكتسب</span><span><i style="background:${C.profit};transform:rotate(45deg)"></i>صافي الربح</span></div></div>
            <div class="fn-chart" dir="ltr">${trendChart(ms)}</div>
            <p class="bx-hint" style="margin:6px 0 0">النسبة فوق كل عمود = النمو عن الشهر اللي قبله. * الشهر الجاري، والجزء الفاتح = المتوقع بنهايته.</p>
          </section>
        </div>

        <section class="bx-panel fn-panel fn-diag">
          <div class="fn-ph"><h3>التشخيص: المشاكل بالأرقام وإيه نعمل</h3><small class="bx-muted">${diag.filter((x) => x.sev === 'high').length} عاجل · ${diag.filter((x) => x.sev === 'mid').length} مهم · ${diag.filter((x) => x.sev === 'info').length} للمتابعة</small></div>
          <div class="fn-issues">${diag.map((x, j) => `
            <details class="fn-issue is-${x.sev}" ${j < 2 ? 'open' : ''}>
              <summary><span class="fn-sev">${x.sev === 'high' ? 'عاجل' : x.sev === 'mid' ? 'مهم' : 'للمتابعة'}</span><b>${x.title}</b><span class="fn-num">${x.num}</span></summary>
              <p>${x.why}</p>
              <ol>${x.fix.map((t) => `<li>${t}</li>`).join('')}</ol>
            </details>`).join('') || '<p class="bx-hint">لا توجد مشاكل واضحة هذا الشهر.</p>'}</div>
        </section>

        <div class="fn-grid">
          <section class="bx-panel fn-panel">
            <div class="fn-ph"><h3>الاشتراكات لكل شهر</h3><div class="fn-legend"><span><i style="background:${C.newc}"></i>جديد</span><span><i style="background:${C.ren}"></i>تجديد</span></div></div>
            <div class="fn-chart" dir="ltr">${subsChart(ms)}</div>
            <h4 class="fn-h4">توزيع ${mName(f.m)} حسب الباقة</h4>
            ${(() => { const tot = (f.plans || []).reduce((s, x) => s + N(x.v), 0) || 1; return `<div class="fn-mix">${(f.plans || []).map((x, j) => `<i style="width:${(N(x.v) / tot) * 100}%;background:${['#c6f84a', '#8ea2ff', '#ffc24d', '#7ee7c8', '#ff8a7a'][j % 5]}" title="${esc(x.k)}: ${egp(x.v)}"></i>`).join('')}</div>
              <ul class="fn-list">${(f.plans || []).map((x, j) => `<li><span><i style="background:${['#c6f84a', '#8ea2ff', '#ffc24d', '#7ee7c8', '#ff8a7a'][j % 5]}"></i>${esc(x.k)}</span><span>${n0(x.n)} × ≈ ${egp(N(x.v) / Math.max(1, N(x.n)))}</span><b>${egp(x.v)}</b><small>${pc((N(x.v) / tot) * 100)}</small></li>`).join('') || '<li class="bx-muted">لا يوجد</li>'}</ul>`; })()}
          </section>
          <section class="bx-panel fn-panel">
            <div class="fn-ph"><h3>اقتصاديات الوحدة ونقطة التعادل</h3></div>
            <div class="fn-ue">
              <div><span>متوسط ما يدخل من العملية</span><b>${egp(f.ticket)}</b></div>
              <div><span>بعد حصة المحاضرين (${n0(data.instructor_pct)}%) والرسوم</span><b>${egp(contrib)}</b></div>
              <div><span>المصروفات الثابتة الشهرية</span><b>${fixedCost ? egp(fixedCost) : '<em>سجّلها تحت</em>'}</b></div>
              <div class="is-key"><span>عدد العمليات المطلوب للتعادل</span><b>${breakeven ? n0(breakeven) + ' عملية' : '—'}</b></div>
            </div>
            ${breakeven ? `<div class="fn-prog"><i style="width:${Math.min(100, (N(f.orders) / breakeven) * 100)}%"></i></div><p class="bx-hint" style="margin:6px 0 0">${mName(f.m)}: ${n0(f.orders)} من ${n0(breakeven)} عملية (${pc(ratio(f.orders, breakeven))})${N(f.orders) >= breakeven ? ' · فوق نقطة التعادل ✓' : ''}</p>` : '<p class="bx-hint">سجّل المصروفات الثابتة (إعلانات، سيرفرات، رواتب…) عشان نحسب كام عملية محتاجها كل شهر عشان تغطي التكاليف.</p>'}
            <h4 class="fn-h4">مسار العميل في ${mName(f.m)}</h4>
            ${(() => { const steps = [['زوار', f.visitors], ['حسابات جديدة', f.signups], ['حاولوا يدفعوا', f.attempt_users], ['دفعوا', f.payers]], top = Math.max(1, N(f.visitors));
              return `<div class="fn-funnel">${steps.map(([l, v], j) => `<div><span>${l}</span><i style="width:${Math.max(2, (N(v) / top) * 100)}%"></i><b>${n0(v)}</b>${j ? `<small>${pc(ratio(v, steps[j - 1][1]))}</small>` : ''}</div>`).join('')}</div>`; })()}
            <p class="bx-hint" style="margin:8px 0 0">عملاء اشتركوا أكتر من مرة: ${n0(rep.repeat)} من ${n0(rep.customers)} (${pc(ratio(rep.repeat, rep.customers))}).</p>
          </section>
        </div>

        <section class="bx-panel fn-panel">
          <div class="fn-ph"><h3>مقارنة الشهور</h3><small class="bx-muted">العمود الأخير: ${f.cur ? 'المحصّل والعمليات والاشتراكات مقارنة بنفس الفترة من الشهر السابق' : 'التغير عن الشهر السابق'}</small></div>
          ${table(ms, f, p, { cmpCash, cmpOrders, cmpSubs })}
        </section>

        <div class="fn-grid">
          <section class="bx-panel fn-panel">
            <div class="fn-ph"><h3>مصروفات ${mFull(f.m)}</h3><small class="bx-muted">${egp(f.other)}</small></div>
            <ul class="fn-list fn-exp">${(f.expenses || []).map((x) => `<li><span>${esc(x.cat)}${x.rec ? ' <small class="fn-tag">ثابت</small>' : ''}${x.note ? `<small>${esc(x.note)}</small>` : ''}</span><b>${egp(x.v)}</b>${x.lock ? `<small class="fn-tag" title="${esc(x.lock)}">تلقائي</small>` : `<button type="button" class="bs-btn bs-btn-ghost bs-btn-sm" data-del="${esc(x.id)}" aria-label="حذف">حذف</button>`}</li>`).join('') || '<li class="bx-muted">لا توجد مصروفات مسجلة لهذا الشهر.</li>'}</ul>
            <form class="fn-form" id="fn-exp">
              <select class="bx-select" name="cat" aria-label="البند">${(A.cats || CATS).map((c) => `<option>${esc(c)}</option>`).join('')}</select>
              <input class="bx-input" name="amt" type="number" min="1" step="1" placeholder="المبلغ بالجنيه" required aria-label="المبلغ">
              <input class="bx-input" name="note" maxlength="200" placeholder="ملاحظة (اختياري)" aria-label="ملاحظة">
              <label class="bx-check"><input type="checkbox" name="rec"><span>مصروف ثابت كل شهر</span></label>
              <button class="bs-btn bs-btn-primary bs-btn-sm" type="submit">إضافة مصروف</button>
            </form>
            ${p && (p.expenses || []).some((x) => x.rec && !x.lock) && !(f.expenses || []).some((x) => !x.lock) ? `<button type="button" class="bs-btn bs-btn-secondary bs-btn-sm" id="fn-copy" style="margin-top:10px">نسخ المصروفات الثابتة من ${mName(p.m)}</button>` : ''}
          </section>
          <section class="bx-panel fn-panel">
            <div class="fn-ph"><h3>هدف ${mFull(cm.m)}</h3></div>
            <form class="fn-form" id="fn-tgt">
              <label class="bx-field"><span>هدف الإيراد (ج)</span><input class="bx-input" name="rev" type="number" min="0" step="100" value="${N(tgt.revenue) || ''}" placeholder="${n0(Math.round((ms.length > 1 ? ms[ms.length - 2].cash : cm.proj) * 1.2 / 100) * 100)}"></label>
              <label class="bx-field"><span>هدف عدد الاشتراكات</span><input class="bx-input" name="subs" type="number" min="0" step="1" value="${N(tgt.subs) || ''}"></label>
              <button class="bs-btn bs-btn-primary bs-btn-sm" type="submit">حفظ الهدف</button>
            </form>
            ${N(tgt.revenue) ? `<div class="fn-target"><div class="fn-prog"><i style="width:${Math.min(100, ratio(cm.cash, tgt.revenue))}%"></i><em style="inset-inline-start:${Math.min(100, ratio(cm.proj, tgt.revenue))}%" title="المتوقع"></em></div>
              <p class="bx-hint" style="margin:6px 0 0">${egp(cm.cash)} من ${egp(tgt.revenue)} · المتبقي ${egp(Math.max(0, tgt.revenue - cm.cash))} في ${cm.days - cm.day} يوم = <b>${egp(Math.max(0, tgt.revenue - cm.cash) / Math.max(1, cm.days - cm.day))}</b> يوميًا ${cm.proj >= tgt.revenue ? '· المتوقع يوصّلك ✓' : `· المتوقع ${pc(ratio(cm.proj, tgt.revenue))} من الهدف`}</p></div>` : '<p class="bx-hint">اقتراح: الشهر اللي فات +20% كبداية. الهدف بيظهر كخط في «سباق الشهر».</p>'}
            ${N(tgt.subs) ? `<p class="bx-hint">الاشتراكات: ${n0(cm.subs)} من ${n0(tgt.subs)} (${pc(ratio(cm.subs, tgt.subs))}) · المتوقع ${n0(cm.projSubs)}</p>` : ''}
            <h4 class="fn-h4">طرق الدفع في ${mName(f.m)}</h4>
            <ul class="fn-list">${(f.gateways || []).map((g) => `<li><span>${esc(GW[g.k] || g.k)}</span><span>${n0(g.n)} عملية</span><b>${egp(g.v)}</b><small>${pc(ratio(g.v, f.cash))}</small></li>`).join('') || '<li class="bx-muted">لا يوجد</li>'}</ul>
            ${(f.coupons || []).length ? `<h4 class="fn-h4">أثر الكوبونات في ${mName(f.m)}</h4><ul class="fn-list">${f.coupons.map((c) => `<li><span dir="ltr">${esc(c.k)}</span><span>${n0(c.n)} مرة</span><b>${egp(c.v)}</b><small class="neg">خصم ${egp(c.d)}</small></li>`).join('')}</ul>` : ''}
          </section>
        </div>
      </div>`;
      wire(ms, f, p, cm);
    };

    function table(rows, f, p, cmp) {
      const defs = [
        ['المحصّل', (m) => m.cash, egp, 'cash'], ['الإيراد المكتسب', (m) => m.earned, egp], ['الخصومات', (m) => m.disc, egp, null, true],
        ['حصة المحاضرين', (m) => m.inst, egp, null, true], ['مصروفات أخرى', (m) => m.other, egp, null, true], ['صافي الربح', (m) => m.profit, egp, null, false, true],
        ['هامش الربح', (m) => m.margin, pc], ['الاشتراكات', (m) => m.subs, n0, 'subs'], ['اشتراكات جديدة', (m) => m.subs_new, n0], ['تجديدات', (m) => m.renew, n0],
        ['عمليات الدفع', (m) => m.orders, n0, 'orders'], ['متوسط قيمة العملية', (m) => m.ticket, egp], ['الاشتراكات السارية', (m) => m.active_end, n0],
        ['الزوار', (m) => m.visitors, n0], ['حسابات جديدة', (m) => m.signups, n0], ['تحويل زائر ← عميل', (m) => m.convV, pc], ['تحويل حساب جديد ← مشترك', (m) => m.convS, pc],
        ['محاولات دفع لم تكتمل', (m) => m.abandoned, n0, null, true], ['قيمتها', (m) => m.abandoned_val, egp, null, true],
      ];
      const same = { cash: cmp.cmpCash, orders: cmp.cmpOrders, subs: cmp.cmpSubs };
      return `<div class="fn-tablewrap"><table class="fn-table"><thead><tr><th>البند</th>${rows.map((m) => `<th class="${m.m === f.m ? 'is-sel' : ''}">${mName(m.m)}${m.cur ? ' *' : ''}</th>`).join('')}<th>التغير</th></tr></thead><tbody>
        ${defs.map(([label, get, fmt, sk, inv, strong]) => {
          let g = null;
          if (p) { if (f.cur) g = sk ? grow(get(f), same[sk]) : null; else if (fmt !== pc) g = grow(get(f), get(p)); else if (get(f) != null && get(p) != null) g = get(f) - get(p); }
          const gtxt = g == null ? '<span class="bx-muted">—</span>' : fmt === pc && !f.cur ? `<span class="fn-g ${g >= 0 ? 'is-up' : 'is-down'}">${g >= 0 ? '+' : '−'}${Math.abs(g).toFixed(1)} نقطة</span>` : gchip(g, { invert: inv });
          return `<tr class="${strong ? 'is-strong' : ''}"><th scope="row">${label}</th>${rows.map((m) => `<td class="${m.m === f.m ? 'is-sel' : ''}">${get(m) == null ? fmt(0) : fmt(get(m))}</td>`).join('')}<td>${gtxt}</td></tr>`;
        }).join('')}</tbody></table></div>`;
    }

    function wire(ms, f, p, cm) {
      $$('[data-m]', main).forEach((b) => (b.onclick = () => { sel = b.dataset.m; pref.sel = sel; save(); render(); }));
      $('#fn-ref', main).onclick = () => load();
      $('#fn-csv', main).onclick = () => {
        const cols = ['month', 'cash', 'earned', 'gross', 'discounts', 'fees', 'refunds', 'instructors', 'other_expenses', 'net_profit', 'subscriptions', 'new_subs', 'renewals', 'orders', 'payers', 'active_end', 'visitors', 'signups', 'abandoned', 'abandoned_value'];
        const lines = [cols.join(',')].concat(ms.map((m) => [m.m, m.cash, m.earned, m.gross, m.disc, m.fees, m.refunds, m.inst, m.other, m.profit.toFixed(2), m.subs, m.subs_new, m.renew, m.orders, m.payers, m.active_end, m.visitors, m.signups, m.abandoned, m.abandoned_val].join(',')));
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\n')], { type: 'text/csv' })); a.download = `biosyn-finance-${data.today}.csv`; a.click();
      };
      $$('[data-del]', main).forEach((b) => (b.onclick = async () => {
        b.disabled = true;
        try { await A.delExpense(b.dataset.del); A.toast('تم حذف المصروف.'); load(); } catch (e) { b.disabled = false; A.toast(A.err(e)); }
      }));
      $('#fn-exp', main).onsubmit = async (ev) => {
        ev.preventDefault(); const fd = new FormData(ev.target), amt = N(fd.get('amt'));
        if (!(amt > 0)) return A.toast('اكتب المبلغ.');
        const btn = $('button[type=submit]', ev.target); btn.disabled = true;
        try { await A.addExpense(f.m, { cat: fd.get('cat'), v: amt, note: String(fd.get('note') || '').trim(), rec: !!fd.get('rec') }); A.toast('تمت إضافة المصروف.'); load(); }
        catch (e) { btn.disabled = false; A.toast(A.err(e)); }
      };
      const cp = $('#fn-copy', main);
      if (cp) cp.onclick = async () => {
        cp.disabled = true;
        try { for (const x of p.expenses.filter((z) => z.rec && !z.lock)) await A.addExpense(f.m, { cat: x.cat, v: x.v, note: x.note || '', rec: true }); A.toast('تم نسخ المصروفات الثابتة.'); load(); }
        catch (e) { cp.disabled = false; A.toast(A.err(e)); }
      };
      $('#fn-tgt', main).onsubmit = async (ev) => {
        ev.preventDefault(); const fd = new FormData(ev.target);
        const btn = $('button[type=submit]', ev.target); btn.disabled = true;
        try { await A.saveTarget(cm.m, N(fd.get('rev')), N(fd.get('subs'))); A.toast('تم حفظ الهدف.'); load(); }
        catch (e) { btn.disabled = false; A.toast(A.err(e)); }
      };
    }
    await load();
  };
})();
