import { getApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore, collection, query, where, onSnapshot, doc, deleteDoc } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

/* إضافات التطبيق: تقرير الأصناف + زرار مسح الموظف (ملف منفصل عشان التطبيق الأساسي يفضل آمن) */
try {
  const $ = id => document.getElementById(id);
  const ADMIN = 'admin@cashier.com';
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const num = n => Math.round((Number(n) || 0) * 100) / 100;
  const fmt = ts => new Date(ts).toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' });
  const app = getApp(), auth = getAuth(app);

  let S = [], P = {}, E = [], unsubs = [], per = 'month', sortBy = 'qty', emp = '', q = '', limit = 60, timer;
  let lastRows = [];
  const nameOf = u => u === ADMIN ? 'المدير' : ((E.find(e => e.email === u) || {}).name || String(u || '').split('@')[0]);
  const visible = () => $('repItems') && $('repItems').style.display !== 'none';
  const later = () => { clearTimeout(timer); timer = setTimeout(() => { if (visible()) render(); }, 150); };

  /* ---------- تحميل البيانات (للمدير بس) ---------- */
  function fillEmp() {
    const s = $('iEmp'); if (!s) return;
    s.innerHTML = '<option value="">كل الموظفين</option>' +
      [ADMIN, ...E.map(e => e.email)].map(u => `<option value="${esc(u)}">${esc(nameOf(u))}</option>`).join('');
    s.value = emp; if (s.value !== emp) { emp = ''; s.value = ''; }
  }
  onAuthStateChanged(auth, user => {
    unsubs.forEach(f => f()); unsubs = []; S = []; P = {}; E = [];
    if (!user || user.email !== ADMIN) return;
    const db = getFirestore(app);
    const since = new Date(new Date().getFullYear() - 1, 0, 1).getTime(); // نفس استعلام التطبيق (مش بيزوّد قراءات)
    unsubs.push(onSnapshot(query(collection(db, 'sales'), where('ts', '>=', since)), snap => {
      S = []; snap.forEach(d => S.push({ id: d.id, ...d.data() })); later();
    }, () => {}));
    unsubs.push(onSnapshot(collection(db, 'products'), snap => {
      P = {}; snap.forEach(d => { const x = d.data(); P[d.id] = { name: x.name, stock: x.stock, cost: x.cost, price: x.price }; }); later();
    }, () => {}));
    unsubs.push(onSnapshot(collection(db, 'employees'), snap => {
      E = []; snap.forEach(d => E.push(d.data())); fillEmp(); later();
    }, () => {}));
  });

  /* ---------- الحساب ---------- */
  function range() {
    const n = new Date(), y = n.getFullYear(), m = n.getMonth(), end = Date.now() + 1;
    if (per === 'day') return [new Date(y, m, n.getDate()).getTime(), end];
    if (per === 'week') return [Date.now() - 7 * 864e5, end];
    if (per === 'month') return [new Date(y, m, 1).getTime(), end];
    if (per === 'year') return [new Date(y, 0, 1).getTime(), end];
    return [0, end];
  }
  function compute() {
    const [from, to] = range(), agg = new Map();
    S.forEach(s => {
      if (s.returned || s.ts < from || s.ts >= to) return;
      if (emp && s.user !== emp) return;
      const isRet = s.type === 'return';
      (s.items || []).forEach(i => {
        const key = i.id || ('n:' + i.name);
        let a = agg.get(key);
        if (!a) { a = { key, id: i.id, name: i.name, q: 0, v: 0, p: 0, ret: 0, inv: new Set() }; agg.set(key, a); }
        a.q += i.qty; a.v += i.price * i.qty; a.p += (i.price - (i.cost || 0)) * i.qty;
        if (isRet) a.ret += Math.abs(i.qty); else a.inv.add(s.id);
      });
    });
    const ql = q.trim().toLowerCase();
    if (sortBy === 'zero') {
      const rows = Object.entries(P)
        .filter(([id, p]) => !agg.has(id) && (!ql || (p.name || '').toLowerCase().includes(ql)))
        .map(([id, p]) => ({ key: id, id, name: p.name, q: 0, v: (p.stock || 0) * (p.cost || 0), p: 0, ret: 0, n: 0, stock: p.stock || 0 }))
        .sort((a, b) => b.v - a.v);
      return { rows, zero: true, tot: { cnt: rows.length, cap: rows.reduce((x, r) => x + r.v, 0) } };
    }
    let rows = [...agg.values()].map(a => {
      const p = a.id && P[a.id];
      return { ...a, n: a.inv.size, name: (p && p.name) || a.name, stock: p ? (p.stock || 0) : null };
    });
    if (ql) rows = rows.filter(r => (r.name || '').toLowerCase().includes(ql));
    rows = rows.filter(r => r.q !== 0 || r.ret > 0 || r.n > 0);
    rows.sort(sortBy === 'val' ? (a, b) => b.v - a.v
      : sortBy === 'profit' ? (a, b) => b.p - a.p
      : sortBy === 'low' ? (a, b) => a.q - b.q
      : (a, b) => b.q - a.q);
    return { rows, zero: false, tot: { cnt: rows.length, q: rows.reduce((x, r) => x + r.q, 0), v: rows.reduce((x, r) => x + r.v, 0), p: rows.reduce((x, r) => x + r.p, 0) } };
  }

  /* ---------- الرسم ---------- */
  function render() {
    if (!visible()) return;
    const { rows, zero, tot } = compute();
    lastRows = rows;
    $('itSum').innerHTML = zero
      ? `<div class="cd">أصناف ما اتباعتش<b class="rd">${tot.cnt}</b></div><div class="cd">رأس المال المحبوس<b style="color:#b06000">${num(tot.cap)} ج.م</b></div>`
      : `<div class="cd">أصناف اتباعت<b class="bl">${tot.cnt}</b></div><div class="cd">إجمالي القطع<b class="bl">${tot.q}</b></div><div class="cd">إجمالي المبيعات<b>${num(tot.v)} ج.م</b></div><div class="cd">إجمالي الربح<b class="bl">${num(tot.p)} ج.م</b></div>`;
    const show = rows.slice(0, limit);
    $('itList').innerHTML = show.length
      ? show.map((r, i) => zero
        ? `<div class="row" data-k="${esc(r.key)}" style="cursor:pointer"><span class="rk" style="background:#80868b">${i + 1}</span><div class="info">${esc(r.name)}<small>المتبقي ${r.stock} قطعة</small></div><b style="color:#b06000">${num(r.v)} ج.م</b></div>`
        : `<div class="row" data-k="${esc(r.key)}" style="cursor:pointer"><span class="rk">${i + 1}</span><div class="info">${esc(r.name)}<small>${r.q} قطعة | ${r.n} فاتورة | ربح ${num(r.p)} ج.م${r.ret ? ' | مرتجع ' + r.ret : ''}${r.stock != null ? ' | المتبقي ' + r.stock : ''}</small></div><b style="color:${r.v < 0 ? '#c5221f' : '#137333'}">${num(r.v)} ج.م</b></div>`).join('')
        + (rows.length > show.length ? `<button id="itMore" class="gray full">عرض المزيد (${rows.length - show.length})</button>` : '')
      : '<p class="mut">لا توجد بيانات في الفترة دي</p>';
  }

  function openDetail(key) {
    const [from, to] = range(), lines = [];
    S.forEach(s => {
      if (s.returned || s.ts < from || s.ts >= to) return;
      if (emp && s.user !== emp) return;
      (s.items || []).forEach(i => { if ((i.id || ('n:' + i.name)) === key) lines.push({ s, i }); });
    });
    lines.sort((a, b) => b.s.ts - a.s.ts);
    const p = P[key];
    let tq = 0, tv = 0, tp = 0, ret = 0; const inv = new Set();
    lines.forEach(({ s, i }) => {
      tq += i.qty; tv += i.price * i.qty; tp += (i.price - (i.cost || 0)) * i.qty;
      if (s.type === 'return') ret += Math.abs(i.qty); else inv.add(s.id);
    });
    $('itTitle').textContent = '🧸 ' + ((p && p.name) || (lines[0] && lines[0].i.name) || 'صنف');
    $('itBody').innerHTML =
      `<div class="cards">
        <div class="cd">المباع (صافي)<b class="bl">${tq} قطعة</b></div>
        <div class="cd">المبيعات<b>${num(tv)} ج.م</b></div>
        <div class="cd">الربح<b class="bl">${num(tp)} ج.م</b></div>
        <div class="cd">متوسط سعر البيع<b>${tq ? num(tv / tq) : 0} ج.م</b></div>
        <div class="cd">عدد الفواتير<b class="bl">${inv.size}</b></div>
        <div class="cd">مرتجع<b class="rd">${ret} قطعة</b></div>
      </div>`
      + (p ? `<div class="note" style="margin:6px 0 10px">المتبقي في المخزن: <b>${p.stock || 0}</b> | سعر الشراء (متوسط): <b>${num(p.cost)}</b> | سعر البيع الحالي: <b>${num(p.price)}</b> | رأس المال: <b>${num((p.stock || 0) * (p.cost || 0))} ج.م</b></div>` : '')
      + '<h2>الفواتير</h2>'
      + (lines.length ? lines.slice(0, 100).map(({ s, i }) =>
        `<div class="row"><div class="info">${fmt(s.ts)}${s.type === 'return' ? ' <span class="tag">↩️ مرتجع</span>' : ''}<small>#${esc(s.no || '-')} | ${esc(nameOf(s.user))} | ${Math.abs(i.qty)} × ${num(i.price)}</small></div><b style="color:${s.type === 'return' ? '#c5221f' : '#137333'}">${num(i.price * i.qty)} ج.م</b></div>`).join('')
        : '<p class="mut">ما اتباعش في الفترة دي</p>');
    $('itModal').style.display = 'flex';
  }

  /* ---------- ربط الأزرار ---------- */
  if ($('repItems')) {
    const views = ['repOv', 'repSales', 'repInv'], btns = ['vOv', 'vSales', 'vInv'];
    $('vItems').onclick = () => {
      views.forEach(v => $(v).style.display = 'none');
      btns.forEach(b => $(b).className = '');
      $('repItems').style.display = 'block'; $('vItems').className = 'sel';
      fillEmp(); render();
    };
    btns.forEach(b => $(b).addEventListener('click', () => { $('repItems').style.display = 'none'; $('vItems').className = ''; }));

    const PB = { day: 'iDay', week: 'iWeek', month: 'iMonth', year: 'iYear', all: 'iAll' };
    Object.entries(PB).forEach(([k, id]) => $(id).onclick = () => {
      per = k; limit = 60;
      Object.entries(PB).forEach(([k2, id2]) => $(id2).className = k2 === k ? 'sel' : '');
      render();
    });
    $('iSort').onchange = () => { sortBy = $('iSort').value; limit = 60; render(); };
    $('iEmp').onchange = () => { emp = $('iEmp').value; limit = 60; render(); };
    let st; $('iSearch').oninput = () => { clearTimeout(st); st = setTimeout(() => { q = $('iSearch').value; limit = 60; render(); }, 180); };
    $('itList').onclick = e => {
      if (e.target.id === 'itMore') { limit += 60; render(); return; }
      const r = e.target.closest('[data-k]'); if (r) openDetail(r.dataset.k);
    };
    $('itClose').onclick = () => $('itModal').style.display = 'none';
    $('itCsv').onclick = () => {
      const rows = [['الصنف', 'الكمية', 'المبيعات', 'الربح', 'عدد الفواتير', 'مرتجع', 'المتبقي'],
        ...lastRows.map(r => [r.name, r.q, num(r.v), num(r.p), r.n, r.ret, r.stock ?? ''])];
      const t = '\ufeff' + rows.map(r => r.map(c => '"' + String(c ?? '').replace(/"/g, '""') + '"').join(',')).join('\r\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([t], { type: 'text/csv;charset=utf-8' }));
      a.download = 'تقرير-الأصناف.csv';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    };
  }

  /* ---------- زرار مسح الموظف ---------- */
  const list = $('empList');
  function addDel() {
    list.querySelectorAll('.row[data-id]').forEach(r => {
      if (r.querySelector('.xdel')) return;
      const b = document.createElement('button');
      b.className = 'gray sm xdel'; b.textContent = '🗑️ مسح';
      b.onclick = ev => {
        ev.stopPropagation();
        const info = r.querySelector('.info');
        const name = info && info.firstChild ? info.firstChild.textContent.trim() : '';
        if (!confirm('مسح الموظف ' + name + ' نهائيًا؟\nمش هيقدر يدخل ولا يبيع تاني، وفواتيره القديمة هتفضل في التقارير.')) return;
        deleteDoc(doc(getFirestore(app), 'employees', r.dataset.id)).catch(e => alert('تعذر المسح: ' + (e.code || e.message)));
      };
      r.appendChild(b);
    });
  }
  if (list) { new MutationObserver(addDel).observe(list, { childList: true }); addDel(); }
} catch (e) { console.error('ext.js', e); }
// END

