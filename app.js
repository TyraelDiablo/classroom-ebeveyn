// ClasssRoom ebeveyn paneli (PWA). Bağımlılıksız: Supabase REST + Auth doğrudan fetch ile.
(function () {
  "use strict";
  const CFG = window.CR_CONFIG;
  const $app = document.getElementById("app");
  const $sheet = document.getElementById("sheet");
  const LS = "cr.parent.session";

  const KIND = { konu: "Konu", ornek: "Örnek", test: "Test", tekrar: "Tekrar", deneme: "Deneme" };
  const STATUS = { bekliyor: "Bekliyor", basladi: "Başladı", bitti: "Bitti", atlandi: "Atlandı" };
  const DAYS = ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"];

  const S = {
    session: null, me: null, student: null, data: null,
    tab: "ozet", weekStart: monday(new Date()), monthRef: new Date(), progView: "hafta",
    reportDays: 7, seen: null,
  };

  // ------------------------------------------------------------ yardımcılar
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  function ymd(d) { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); }
  function parseYmd(s) { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); }
  function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
  function monday(d) { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); const w = (x.getDay() + 6) % 7; return addDays(x, -w); }
  const today = () => ymd(new Date());
  const fmtDay = (s) => parseYmd(s).toLocaleDateString("tr-TR", { weekday: "long", day: "numeric", month: "long" });
  const fmtShort = (s) => parseYmd(s).toLocaleDateString("tr-TR", { day: "numeric", month: "short" });
  function ago(iso) {
    if (!iso) return "hiç";
    const s = Math.round((Date.now() - new Date(iso)) / 1000);
    if (s < 90) return "az önce";
    if (s < 3600) return `${Math.round(s / 60)} dk önce`;
    if (s < 86400) return `${Math.round(s / 3600)} saat önce`;
    return new Date(iso).toLocaleString("tr-TR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  }
  const mins = (sec) => Math.round((sec || 0) / 60);
  function toast(msg, bad) {
    const t = document.getElementById("toast");
    t.textContent = msg; t.className = "toast" + (bad ? " bad" : "");
    clearTimeout(toast.h); toast.h = setTimeout(() => (t.className = "toast hidden"), 2600);
  }
  const subjName = (subj) => S.data.curricula.find((c) => c.subject === subj && c.grade === S.student?.grade)?.subject_name || subj;
  function outcome(code) {
    for (const c of S.data.curricula) for (const t of c.themes) for (const o of t.outcomes) if (o.code === code) return { ...o, subject: c.subject, theme: t.name };
    return null;
  }

  // ------------------------------------------------------------ sunucu
  async function auth(grant, body) {
    const r = await fetch(`${CFG.url}/auth/v1/token?grant_type=${grant}`, {
      method: "POST", headers: { apikey: CFG.anonKey, "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error_description || j.msg || "Giriş başarısız");
    S.session = { access: j.access_token, refresh: j.refresh_token, uid: j.user.id, exp: Date.now() + (j.expires_in - 60) * 1000 };
    localStorage.setItem(LS, JSON.stringify(S.session));
  }
  async function token() {
    if (!S.session) throw new Error("oturum yok");
    if (Date.now() > S.session.exp) {
      try { await auth("refresh_token", { refresh_token: S.session.refresh }); }
      catch (e) { logout(); throw e; }
    }
    return S.session.access;
  }
  async function rest(path, { method = "GET", body, prefer } = {}) {
    const h = { apikey: CFG.anonKey, Authorization: `Bearer ${await token()}` };
    if (body !== undefined) h["Content-Type"] = "application/json";
    if (prefer) h.Prefer = prefer;
    const r = await fetch(`${CFG.url}/rest/v1/${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    if (r.status === 401) { logout(); throw new Error("Oturum sona erdi"); }
    const txt = await r.text();
    const j = txt ? JSON.parse(txt) : null;
    if (!r.ok) throw new Error(j?.message || `Sunucu hatası ${r.status}`);
    return j;
  }
  function logout() { localStorage.removeItem(LS); S.session = null; S.me = null; render(); }

  // ------------------------------------------------------------ başlangıç
  async function boot() {
    try { S.data = await (await fetch("data.json")).json(); } catch (_) { S.data = { curricula: [], ready: {}, plans: [] }; }
    try { S.session = JSON.parse(localStorage.getItem(LS)); } catch (_) {}
    S.seen = JSON.parse(localStorage.getItem("cr.parent.seen") || "null") || new Date().toISOString();
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
    const rec = recoveryFromHash();
    if (rec) return renderNewPassword(rec);
    if (S.session) await loadMe().catch(() => logout());
    render();
    setInterval(checkEvents, 60_000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) { checkEvents(); if (S.tab === "ozet") render(); } });
  }
  // Sunucu taraflı Web Push aboneliği (panel kapalıyken de bildirim)
  async function subscribePush() {
    try {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || Notification.permission !== "granted") return;
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        const { publicKey } = await (await fetch(`${CFG.url}/functions/v1/push`)).json();
        const raw = Uint8Array.from(atob(publicKey.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(publicKey.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
      }
      const j = sub.toJSON();
      await rest("push_subscriptions?on_conflict=endpoint", { method: "POST", prefer: "resolution=merge-duplicates,return=minimal",
        body: { endpoint: j.endpoint, user_id: S.me.id, p256dh: j.keys.p256dh, auth: j.keys.auth } });
    } catch (e) { console.warn("push aboneliği:", e); }
  }

  async function loadMe() {
    const rows = await rest(`profiles?select=id,role,display_name,grade,family_id`);
    S.me = rows.find((r) => r.id === S.session.uid);
    if (!S.me || S.me.role !== "parent") { logout(); throw new Error("Bu panel yalnız ebeveyn hesapları içindir."); }
    S.student = rows.find((r) => r.role === "student") || null;
    subscribePush();
  }

  // ------------------------------------------------------------ çatı
  async function render() {
    if (!S.session || !S.me) return renderLogin();
    if (!S.student) { $app.innerHTML = `<div class="center"><div class="card">Ailede öğrenci hesabı bulunamadı.</div></div>`; return; }
    const tab = (id, ico, label) => `<button class="tabbtn ${S.tab === id ? "on" : ""}" data-tab="${id}"><span>${ico}</span>${label}</button>`;
    $app.innerHTML = `
      <header class="top"><div><b>Classs<span class="accent">Room</span></b><div class="muted small">${esc(S.student.display_name)} · ${S.student.grade}. sınıf</div></div>
        <button class="icon" id="rf" title="Yenile">⟳</button></header>
      <main id="view" class="view"><div class="muted center">Yükleniyor…</div></main>
      <nav class="tabbar">${tab("ozet", "🏠", "Özet")}${tab("program", "📅", "Program")}${tab("rapor", "📊", "Rapor")}${tab("ayar", "⚙️", "Kontrol")}</nav>`;
    $app.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => { S.tab = b.dataset.tab; render(); }));
    document.getElementById("rf").onclick = () => render();
    const v = document.getElementById("view");
    try {
      await ({ ozet: viewOzet, program: viewProgram, rapor: viewRapor, ayar: viewAyar }[S.tab])(v);
    } catch (e) {
      v.innerHTML = `<div class="card err">${esc(e.message)}</div>`;
    }
  }

  function renderLogin() {
    $app.innerHTML = `
      <div class="center"><div class="card login">
        <h1>Classs<span class="accent">Room</span></h1>
        <p class="muted">Ebeveyn girişi</p>
        <form id="f">
          <label>E-posta<input name="e" type="email" autocomplete="username" required></label>
          <label>Parola<input name="p" type="password" autocomplete="current-password" required></label>
          <p class="err" id="er"></p>
          <button class="btn primary wide">Giriş yap</button>
        </form>
        <p class="center-t"><button class="link" id="fg">Şifremi unuttum</button></p>
      </div></div>`;
    document.getElementById("f").onsubmit = async (ev) => {
      ev.preventDefault();
      const f = new FormData(ev.target);
      try { await auth("password", { email: f.get("e").trim(), password: f.get("p") }); await loadMe(); render(); }
      catch (e) { document.getElementById("er").textContent = e.message; }
    };
    document.getElementById("fg").onclick = async () => {
      const email = document.querySelector("input[name=e]").value.trim();
      const er = document.getElementById("er");
      if (!email) { er.textContent = "Önce e-posta adresini yaz."; return; }
      const redirect = location.origin + location.pathname;
      const r = await fetch(`${CFG.url}/auth/v1/recover?redirect_to=${encodeURIComponent(redirect)}`, {
        method: "POST", headers: { apikey: CFG.anonKey, "Content-Type": "application/json" }, body: JSON.stringify({ email }),
      });
      if (r.ok) { er.style.color = "var(--ok)"; er.textContent = "Sıfırlama bağlantısı e-postana gönderildi. Gelen kutunu (ve spam klasörünü) kontrol et."; }
      else { const j = await r.json().catch(() => ({})); er.textContent = j.msg || j.error_description || "Gönderilemedi, birkaç dakika sonra tekrar dene."; }
    };
  }

  // E-postadaki sıfırlama bağlantısı: #access_token=...&type=recovery
  function recoveryFromHash() {
    const h = new URLSearchParams(location.hash.slice(1));
    if (h.get("type") !== "recovery" || !h.get("access_token")) {
      if (h.get("error_description")) toast(h.get("error_description").replace(/\+/g, " "), true);
      return null;
    }
    history.replaceState(null, "", location.pathname);
    return h.get("access_token");
  }
  function renderNewPassword(tok) {
    $app.innerHTML = `
      <div class="center"><div class="card login">
        <h1>Yeni şifre</h1>
        <form id="np">
          <label>Yeni şifre (en az 8 karakter)<input name="p1" type="password" autocomplete="new-password" minlength="8" required></label>
          <label>Yeni şifre (tekrar)<input name="p2" type="password" autocomplete="new-password" minlength="8" required></label>
          <p class="err" id="er"></p>
          <button class="btn primary wide">Şifreyi kaydet</button>
        </form>
      </div></div>`;
    document.getElementById("np").onsubmit = async (ev) => {
      ev.preventDefault();
      const f = ev.target, er = document.getElementById("er");
      if (f.p1.value !== f.p2.value) { er.textContent = "Şifreler aynı değil."; return; }
      const r = await fetch(`${CFG.url}/auth/v1/user`, {
        method: "PUT", headers: { apikey: CFG.anonKey, Authorization: `Bearer ${tok}`, "Content-Type": "application/json" },
        body: JSON.stringify({ password: f.p1.value }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { er.textContent = j.msg || j.error_description || "Kaydedilemedi."; return; }
      toast("Şifre değişti ✓ Yeni şifrenle giriş yap.");
      renderLogin();
    };
  }

  // ------------------------------------------------------------ veri erişimi
  const sid = () => S.student.id;
  async function tasksBetween(from, to) {
    const tasks = await rest(`tasks?select=id,plan_id,due_date,slot_order,kind,subject,outcome_code,duration_min,question_count,note&student_id=eq.${sid()}&due_date=gte.${from}&due_date=lte.${to}&order=due_date,slot_order`);
    if (!tasks.length) return tasks;
    const prog = await rest(`task_progress?select=task_id,status,spent_sec,finished_at&task_id=in.(${tasks.map((t) => t.id).join(",")})`);
    const pm = Object.fromEntries(prog.map((p) => [p.task_id, p]));
    tasks.forEach((t) => (t.p = pm[t.id] || null));
    return tasks;
  }
  async function presence() {
    try { return (await rest(`presence?select=last_seen,device_name,used_sec_today,usage_day&student_id=eq.${sid()}`))[0] || null; }
    catch (_) { return null; } // 0002 göçü henüz uygulanmadıysa
  }
  async function attemptsSince(iso) {
    return rest(`attempts?select=task_id,outcome_code,question_id,correct,chosen,spent_sec,answered_at&student_id=eq.${sid()}&answered_at=gte.${iso}&order=answered_at.desc&limit=2000`);
  }
  async function ensurePlan(dateStr) {
    const ws = ymd(monday(parseYmd(dateStr))), we = ymd(addDays(parseYmd(ws), 6));
    const ex = await rest(`plans?select=id&student_id=eq.${sid()}&period=eq.week&starts_on=eq.${ws}&limit=1`);
    if (ex.length) return ex[0].id;
    const r = await rest("plans", { method: "POST", prefer: "return=representation", body: {
      family_id: S.me.family_id, student_id: sid(), title: `${fmtShort(ws)} haftası`, period: "week", starts_on: ws, ends_on: we, created_by: S.me.id } });
    return r[0].id;
  }

  // ------------------------------------------------------------ ÖZET
  async function viewOzet(v) {
    const t = today(), ws = ymd(S.weekStart = monday(new Date())), we = ymd(addDays(S.weekStart, 6));
    const [pr, week, att] = await Promise.all([presence(), tasksBetween(ws, we), attemptsSince(new Date(Date.now() - 7 * 864e5).toISOString())]);
    const todays = week.filter((x) => x.due_date === t);
    const doneW = week.filter((x) => x.p?.status === "bitti").length;
    const usedToday = pr && pr.usage_day === t ? mins(pr.used_sec_today) : 0;
    const online = pr && Date.now() - new Date(pr.last_seen) < 5 * 60_000;
    const missed = week.filter((x) => x.due_date < t && x.p?.status !== "bitti");

    // test sonuçları: görev+konu bazında grupla
    const groups = {};
    for (const a of att) {
      const k = (a.task_id || "serbest") + "|" + a.outcome_code + "|" + a.answered_at.slice(0, 10);
      (groups[k] ||= { code: a.outcome_code, day: a.answered_at.slice(0, 10), ok: 0, n: 0, at: a.answered_at });
      groups[k].n++; if (a.correct) groups[k].ok++;
    }
    const results = Object.values(groups).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 6);

    v.innerHTML = `
      <div class="grid2">
        <div class="card stat"><div class="muted small">Son görülme</div><div class="big ${online ? "ok" : ""}">${online ? "● Çevrimiçi" : esc(ago(pr?.last_seen))}</div><div class="muted small">${esc(pr?.device_name || "")}</div></div>
        <div class="card stat"><div class="muted small">Bugün çalışma</div><div class="big">${usedToday} dk</div><div class="muted small">uygulamada aktif süre</div></div>
        <div class="card stat"><div class="muted small">Bu hafta</div><div class="big">${doneW} / ${week.length}</div><div class="bar"><i style="width:${week.length ? (doneW / week.length) * 100 : 0}%"></i></div></div>
        <div class="card stat"><div class="muted small">Bugünkü görev</div><div class="big">${todays.filter((x) => x.p?.status === "bitti").length} / ${todays.length}</div><div class="muted small">tamamlandı</div></div>
      </div>
      ${missed.length ? `<div class="card warn">⚠️ Bu hafta geçmiş günlerde tamamlanmamış <b>${missed.length}</b> görev var. <button class="link" id="gomiss">Programda gör</button></div>` : ""}
      <h2>Bugün · ${esc(fmtDay(t))}</h2>
      <div class="stack">${todays.length ? todays.map(taskRow).join("") : `<div class="card muted">Bugün için görev yok. <button class="link" id="goprog">Program ekle</button></div>`}</div>
      <h2>Son test sonuçları</h2>
      <div class="stack">${results.length ? results.map((r) => {
        const o = outcome(r.code), pct = Math.round((r.ok / r.n) * 100);
        return `<div class="card row"><div class="grow"><b>${esc(o?.title || r.code)}</b><div class="muted small">${esc(subjName(o?.subject))} · ${esc(fmtShort(r.day))}</div></div><span class="pill ${pct >= 70 ? "ok" : pct >= 50 ? "mid" : "bad"}">${r.ok}/${r.n}</span></div>`;
      }).join("") : `<div class="card muted">Son 7 günde test çözülmemiş.</div>`}</div>
      <h2>Bildirimler</h2>
      <div class="card row"><div class="grow small">${notifState()}</div>${"Notification" in window && Notification.permission === "default" ? `<button class="btn" id="nperm">Aç</button>` : ""}</div>`;
    v.querySelector("#gomiss")?.addEventListener("click", () => { S.tab = "program"; render(); });
    v.querySelector("#goprog")?.addEventListener("click", () => { S.tab = "program"; render(); });
    v.querySelector("#nperm")?.addEventListener("click", async () => { if ((await Notification.requestPermission()) === "granted") await subscribePush(); render(); });
    v.querySelectorAll("[data-task]").forEach((el) => (el.onclick = () => editTask(week.find((x) => x.id === el.dataset.task))));
  }
  function notifState() {
    if (!("Notification" in window)) return "Bu tarayıcı bildirim desteklemiyor.";
    if (Notification.permission === "granted") return "✓ Açık. Görev bitince ve test sonucu gelince telefona bildirim gelir (uygulama kapalıyken de).";
    if (Notification.permission === "denied") return "Kapalı. Telefon ayarlarından bu uygulamaya bildirim izni verin.";
    return "Görev ve test bildirimleri için izin verin.";
  }

  function taskRow(x) {
    const o = x.outcome_code ? outcome(x.outcome_code) : null;
    const st = x.p?.status || "bekliyor";
    const late = st !== "bitti" && x.due_date < today();
    const ready = x.outcome_code ? !!S.data.ready[x.outcome_code] : true;
    return `<div class="card task ${st}" data-task="${x.id}">
      <span class="kind ${x.kind}">${KIND[x.kind]}</span>
      <div class="grow"><div class="title">${esc(o?.title || subjName(x.subject))}</div>
        <div class="muted small">${esc(subjName(x.subject))}${x.outcome_code ? " · " + esc(x.outcome_code) : ""} · ${x.duration_min} dk${x.question_count ? ` · ${x.question_count} soru` : ""}${ready ? "" : " · <span class='badtext'>içerik yok</span>"}</div>
        ${x.note ? `<div class="small">📝 ${esc(x.note)}</div>` : ""}</div>
      <span class="pill ${st === "bitti" ? "ok" : late ? "bad" : st === "basladi" ? "mid" : ""}">${late && st !== "bitti" ? "Yapılmadı" : STATUS[st]}${x.p?.spent_sec ? `<br><span class="small">${mins(x.p.spent_sec)} dk</span>` : ""}</span>
    </div>`;
  }

  // ------------------------------------------------------------ PROGRAM
  async function viewProgram(v) {
    v.innerHTML = `<div class="seg wide"><button data-pv="hafta" class="${S.progView === "hafta" ? "on" : ""}">Haftalık</button><button data-pv="ay" class="${S.progView === "ay" ? "on" : ""}">Aylık</button></div><div id="pv"></div>`;
    v.querySelectorAll("[data-pv]").forEach((b) => (b.onclick = () => { S.progView = b.dataset.pv; viewProgram(v); }));
    const box = v.querySelector("#pv");
    box.innerHTML = `<div class="muted center">Yükleniyor…</div>`;
    return S.progView === "hafta" ? viewWeek(box) : viewMonth(box);
  }

  async function viewWeek(box) {
    const ws = ymd(S.weekStart), we = ymd(addDays(S.weekStart, 6));
    const tasks = await tasksBetween(ws, we);
    const school = schoolWeek(ws);
    box.innerHTML = `
      <div class="row nav"><button class="icon" id="pw">‹</button><div class="grow center-t"><b>${esc(fmtShort(ws))} – ${esc(fmtShort(we))}</b>
        <div class="muted small">${school.length ? `Okulun ${school[0].week}. haftası` : "Okul tatili / plan dışı"}</div></div><button class="icon" id="nw">›</button></div>
      ${school.length ? `<details class="card"><summary><b>Okulda bu hafta</b></summary>${school.map((s) => `<div class="small"><b>${esc(subjName(s.subject))}:</b> ${esc(s.topics.join(", "))} <span class="muted">${esc(s.codes.join(" "))}</span></div>`).join("")}</details>` : ""}
      <div class="row gap"><button class="btn primary grow" id="auto">✨ Yıllık plandan oluştur</button><button class="btn" id="copy" title="Geçen haftayı kopyala">⧉</button></div>
      ${[0, 1, 2, 3, 4, 5, 6].map((i) => {
        const d = ymd(addDays(S.weekStart, i)), list = tasks.filter((t) => t.due_date === d);
        const mins_ = list.reduce((a, t) => a + t.duration_min, 0);
        return `<div class="day ${d === today() ? "today" : ""}"><div class="row dayhead"><b class="grow">${esc(fmtDay(d))}</b><span class="muted small">${list.length ? `${mins_} dk` : ""}</span><button class="icon sm" data-add="${d}">＋</button></div>
          <div class="stack">${list.map(taskRow).join("") || `<div class="muted small empty">Görev yok</div>`}</div></div>`;
      }).join("")}`;
    box.querySelector("#pw").onclick = () => { S.weekStart = addDays(S.weekStart, -7); viewWeek(box); };
    box.querySelector("#nw").onclick = () => { S.weekStart = addDays(S.weekStart, 7); viewWeek(box); };
    box.querySelectorAll("[data-add]").forEach((b) => (b.onclick = () => editTask({ due_date: b.dataset.add, kind: "konu", subject: "matematik", duration_min: 25 })));
    box.querySelectorAll("[data-task]").forEach((el) => (el.onclick = () => editTask(tasks.find((t) => t.id === el.dataset.task))));
    box.querySelector("#auto").onclick = () => autoPlan(ws, tasks);
    box.querySelector("#copy").onclick = () => copyLastWeek(ws, tasks);
  }

  async function viewMonth(box) {
    const ref = S.monthRef, first = new Date(ref.getFullYear(), ref.getMonth(), 1), last = new Date(ref.getFullYear(), ref.getMonth() + 1, 0);
    const gs = monday(first), ge = addDays(monday(last), 6);
    const tasks = await tasksBetween(ymd(gs), ymd(ge));
    let cells = "";
    for (let d = gs; d <= ge; d = addDays(d, 1)) {
      const k = ymd(d), list = tasks.filter((t) => t.due_date === k), done = list.filter((t) => t.p?.status === "bitti").length;
      const cls = !list.length ? "" : done === list.length ? "ok" : k < today() ? "bad" : done ? "mid" : "has";
      cells += `<button class="mcell ${d.getMonth() !== ref.getMonth() ? "out" : ""} ${k === today() ? "today" : ""}" data-d="${k}">
        <span class="dn">${d.getDate()}</span>${list.length ? `<span class="dot ${cls}">${done}/${list.length}</span>` : ""}</button>`;
    }
    const total = tasks.filter((t) => parseYmd(t.due_date).getMonth() === ref.getMonth());
    const done = total.filter((t) => t.p?.status === "bitti");
    box.innerHTML = `
      <div class="row nav"><button class="icon" id="pm">‹</button><b class="grow center-t">${ref.toLocaleDateString("tr-TR", { month: "long", year: "numeric" })}</b><button class="icon" id="nm">›</button></div>
      <div class="card"><div class="mgrid">${DAYS.map((d) => `<span class="mh">${d}</span>`).join("")}${cells}</div></div>
      <div class="card row"><div class="grow">Ay toplamı: <b>${done.length} / ${total.length}</b> görev · ${mins(done.reduce((a, t) => a + (t.p?.spent_sec || 0), 0))} dk çalışma</div></div>
      <p class="muted small">Bir güne dokunun → o haftanın programı açılır.</p>`;
    box.querySelector("#pm").onclick = () => { S.monthRef = new Date(ref.getFullYear(), ref.getMonth() - 1, 1); viewMonth(box); };
    box.querySelector("#nm").onclick = () => { S.monthRef = new Date(ref.getFullYear(), ref.getMonth() + 1, 1); viewMonth(box); };
    box.querySelectorAll("[data-d]").forEach((b) => (b.onclick = () => { S.weekStart = monday(parseYmd(b.dataset.d)); S.progView = "hafta"; render(); }));
  }

  function schoolWeek(ws) {
    const out = [];
    for (const p of S.data.plans) {
      if (p.grade !== S.student.grade) continue;
      const w = p.weeks.find((w) => w.start <= ymd(addDays(parseYmd(ws), 4)) && w.end >= ws);
      if (w && w.codes?.length) out.push({ subject: p.subject, ...w });
    }
    return out;
  }

  // Okulun o haftaki konularından görev üretir: hazır içerik → konu + örnek + test; diğerleri atlanır
  async function autoPlan(ws, existing) {
    const school = schoolWeek(ws);
    const drafts = [], skipped = [];
    for (const s of school) {
      for (const code of s.codes) {
        const r = S.data.ready[code];
        if (!r) { skipped.push(code); continue; }
        if (existing.some((t) => t.outcome_code === code)) continue;
        drafts.push([{ kind: "konu", subject: s.subject, outcome_code: code, duration_min: r.sure_dk },
                     { kind: "ornek", subject: s.subject, outcome_code: code, duration_min: 15 },
                     { kind: "test", subject: s.subject, outcome_code: code, duration_min: 20, question_count: Math.min(10, r.soru) }]);
      }
    }
    if (!drafts.length) return toast(skipped.length ? `Bu haftanın konularının içeriği henüz yok (${skipped.join(", ")}).` : "Eklenecek yeni görev yok.", true);
    // Hafta içine dağıt: her konu kendi içinde sıralı (konu→örnek aynı gün, test ertesi gün)
    const load = [0, 0, 0, 0, 0];
    existing.forEach((t) => { const i = (parseYmd(t.due_date) - parseYmd(ws)) / 864e5; if (i < 5) load[i] += t.duration_min; });
    const rows = [];
    for (const [k, o, te] of drafts) {
      let best = 0;
      for (let i = 0; i < 4; i++) if (load[i] + load[i + 1] < load[best] + load[best + 1]) best = i;
      load[best] += k.duration_min + o.duration_min; load[best + 1] += te.duration_min;
      rows.push({ ...k, d: best }, { ...o, d: best }, { ...te, d: best + 1 });
    }
    const msg = `${drafts.length} konu için ${rows.length} görev eklenecek${skipped.length ? ` (içeriği olmayan ${skipped.length} konu atlandı)` : ""}. Devam?`;
    if (!confirm(msg)) return;
    const planId = await ensurePlan(ws);
    const slot = {};
    existing.forEach((t) => (slot[t.due_date] = Math.max(slot[t.due_date] ?? -1, t.slot_order)));
    const body = rows.map(({ d, ...t }) => {
      const due = ymd(addDays(parseYmd(ws), d));
      slot[due] = (slot[due] ?? -1) + 1;
      return { plan_id: planId, student_id: sid(), due_date: due, slot_order: slot[due], created_by: S.me.id, question_count: null, note: null, ...t };
    });
    await rest("tasks", { method: "POST", body, prefer: "return=minimal" });
    toast(`${body.length} görev eklendi ✓`);
    render();
  }

  async function copyLastWeek(ws, existing) {
    const pws = ymd(addDays(parseYmd(ws), -7)), pwe = ymd(addDays(parseYmd(ws), -1));
    const prev = await tasksBetween(pws, pwe);
    if (!prev.length) return toast("Geçen hafta görev yok.", true);
    if (!confirm(`Geçen haftanın ${prev.length} görevi bu haftaya kopyalansın mı?${existing.length ? " (Mevcut görevler korunur.)" : ""}`)) return;
    const planId = await ensurePlan(ws);
    const body = prev.map((t) => ({ plan_id: planId, student_id: sid(), due_date: ymd(addDays(parseYmd(t.due_date), 7)), slot_order: t.slot_order + 20,
      kind: t.kind, subject: t.subject, outcome_code: t.outcome_code, duration_min: t.duration_min, question_count: t.question_count, note: t.note, created_by: S.me.id }));
    await rest("tasks", { method: "POST", body, prefer: "return=minimal" });
    toast("Kopyalandı ✓"); render();
  }

  // ------------------------------------------------------------ görev düzenleme
  function editTask(t) {
    const isNew = !t.id;
    const subjects = S.data.curricula.filter((c) => c.grade === S.student.grade);
    const optOutcomes = (subj) => {
      const c = subjects.find((x) => x.subject === subj);
      return `<option value="">— Konu seçilmedi —</option>` + (c ? c.themes.map((th) => `<optgroup label="${esc(th.name)}">${th.outcomes.map((o) =>
        `<option value="${o.code}" ${o.code === t.outcome_code ? "selected" : ""}>${S.data.ready[o.code] ? "✓ " : ""}${esc(o.code)} ${esc(o.title)}</option>`).join("")}</optgroup>`).join("") : "");
    };
    $sheet.innerHTML = `<div class="sheet-bg"></div><div class="sheet-body">
      <div class="row"><h2 class="grow">${isNew ? "Görev ekle" : "Görevi düzenle"}</h2><button class="icon" data-x>✕</button></div>
      ${!isNew && t.p ? `<div class="card small">Durum: <b>${STATUS[t.p.status]}</b> · ${mins(t.p.spent_sec)} dk${t.p.finished_at ? ` · bitiş ${esc(ago(t.p.finished_at))}` : ""}</div>` : ""}
      <form id="tf">
        <label>Gün<input type="date" name="due_date" value="${t.due_date}" required></label>
        <label>Tür<select name="kind">${Object.entries(KIND).map(([k, l]) => `<option value="${k}" ${k === t.kind ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        <label>Ders<select name="subject">${subjects.map((c) => `<option value="${c.subject}" ${c.subject === t.subject ? "selected" : ""}>${esc(c.subject_name)}</option>`).join("")}</select></label>
        <label>Konu (✓ = içerik hazır)<select name="outcome_code">${optOutcomes(t.subject)}</select></label>
        <div class="grid2">
          <label>Süre (dk)<input type="number" name="duration_min" min="5" max="240" value="${t.duration_min || 25}" required></label>
          <label>Soru sayısı<input type="number" name="question_count" min="1" max="100" value="${t.question_count ?? ""}" placeholder="tümü"></label>
        </div>
        <label>Not<input name="note" maxlength="200" value="${esc(t.note || "")}" placeholder="ör. Defterine özet çıkar"></label>
        <p class="err" id="te"></p>
        <div class="row gap">${isNew ? "" : `<button type="button" class="btn danger" id="del">Sil</button>`}<span class="grow"></span><button class="btn primary">${isNew ? "Ekle" : "Kaydet"}</button></div>
      </form></div>`;
    $sheet.className = "sheet";
    const close = () => ($sheet.className = "sheet hidden");
    $sheet.querySelector(".sheet-bg").onclick = close;
    $sheet.querySelector("[data-x]").onclick = close;
    const f = $sheet.querySelector("#tf");
    f.subject.onchange = () => (f.outcome_code.innerHTML = optOutcomes(f.subject.value));
    f.outcome_code.onchange = () => { const r = S.data.ready[f.outcome_code.value]; if (r && f.kind.value === "konu") f.duration_min.value = r.sure_dk; };
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      const d = Object.fromEntries(new FormData(f));
      const row = { due_date: d.due_date, kind: d.kind, subject: d.subject, outcome_code: d.outcome_code || null,
        duration_min: +d.duration_min, question_count: d.question_count ? +d.question_count : null, note: d.note.trim() || null };
      try {
        if (isNew || parseYmd(row.due_date) < monday(parseYmd(t.due_date)) || parseYmd(row.due_date) > addDays(monday(parseYmd(t.due_date)), 6)) row.plan_id = await ensurePlan(row.due_date);
        if (isNew) {
          await rest("tasks", { method: "POST", prefer: "return=minimal", body: { ...row, student_id: sid(), slot_order: 50, created_by: S.me.id } });
        } else {
          await rest(`tasks?id=eq.${t.id}`, { method: "PATCH", prefer: "return=minimal", body: row });
        }
        close(); toast("Kaydedildi ✓ · bilgisayara 2 dk içinde gider"); render();
      } catch (e) { $sheet.querySelector("#te").textContent = e.message; }
    };
    $sheet.querySelector("#del")?.addEventListener("click", async () => {
      if (!confirm("Bu görev silinsin mi? Çözülmüş test cevapları raporlarda kalır.")) return;
      await rest(`tasks?id=eq.${t.id}`, { method: "DELETE" });
      close(); toast("Silindi"); render();
    });
  }

  // ------------------------------------------------------------ RAPOR
  async function viewRapor(v) {
    const since = new Date(Date.now() - S.reportDays * 864e5);
    const [att, tasks, sess] = await Promise.all([
      attemptsSince(since.toISOString()),
      tasksBetween(ymd(since), today()),
      rest(`study_sessions?select=started_at,ended_at&student_id=eq.${sid()}&started_at=gte.${since.toISOString()}&limit=2000`),
    ]);
    // ders ve öğrenme çıktısı bazında
    const bySubj = {}, byOut = {};
    for (const a of att) {
      const o = outcome(a.outcome_code), subj = o?.subject || "?";
      (bySubj[subj] ||= { ok: 0, n: 0 }); bySubj[subj].n++; if (a.correct) bySubj[subj].ok++;
      (byOut[a.outcome_code] ||= { ok: 0, n: 0, empty: 0 }); byOut[a.outcome_code].n++; if (a.correct) byOut[a.outcome_code].ok++; if (!a.chosen) byOut[a.outcome_code].empty++;
    }
    const outs = Object.entries(byOut).map(([k, x]) => ({ k, ...x, pct: Math.round((x.ok / x.n) * 100) })).sort((a, b) => a.pct - b.pct);
    const weak = outs.filter((o) => o.pct < 60 && o.n >= 3);

    // günlük çalışma: oturum süreleri
    const perDay = {};
    for (const s of sess) { const d = ymd(new Date(s.started_at)); perDay[d] = (perDay[d] || 0) + (new Date(s.ended_at) - new Date(s.started_at)) / 1000; }
    const days = []; for (let i = S.reportDays - 1; i >= 0; i--) days.push(ymd(addDays(new Date(), -i)));
    const maxSec = Math.max(1, ...days.map((d) => perDay[d] || 0));
    const totalMin = mins(Object.values(perDay).reduce((a, b) => a + b, 0));
    const doneT = tasks.filter((t) => t.p?.status === "bitti").length;
    const pastT = tasks.filter((t) => t.due_date <= today()).length;
    const ok = att.filter((a) => a.correct).length;

    v.innerHTML = `
      <div class="seg wide">${[7, 30, 90].map((n) => `<button data-rd="${n}" class="${S.reportDays === n ? "on" : ""}">${n} gün</button>`).join("")}</div>
      <div class="grid2">
        <div class="card stat"><div class="muted small">Çalışma</div><div class="big">${totalMin} dk</div><div class="muted small">günde ort. ${Math.round(totalMin / S.reportDays)} dk</div></div>
        <div class="card stat"><div class="muted small">Görev</div><div class="big">${doneT} / ${pastT}</div><div class="muted small">tamamlandı</div></div>
        <div class="card stat"><div class="muted small">Çözülen soru</div><div class="big">${att.length}</div></div>
        <div class="card stat"><div class="muted small">Başarı</div><div class="big">%${att.length ? Math.round((ok / att.length) * 100) : 0}</div></div>
      </div>
      <h2>Günlük çalışma (dk)</h2>
      <div class="card"><div class="bars ${S.reportDays > 14 ? "dense" : ""}">${days.map((d) => `<div class="bcol" title="${d}: ${mins(perDay[d])} dk"><i style="height:${((perDay[d] || 0) / maxSec) * 100}%"></i>${S.reportDays <= 14 ? `<span>${DAYS[(parseYmd(d).getDay() + 6) % 7]}</span>` : ""}</div>`).join("")}</div>
        <p class="muted small">Oturumlar 15 dakikada bir gönderilir; bugünkü değer birazdan güncellenir.</p></div>
      <h2>Ders bazında başarı</h2>
      <div class="card stack">${Object.keys(bySubj).length ? Object.entries(bySubj).map(([s, x]) => {
        const p = Math.round((x.ok / x.n) * 100);
        return `<div><div class="row"><b class="grow">${esc(subjName(s))}</b><span class="small">${x.ok}/${x.n} · %${p}</span></div><div class="bar"><i class="${p >= 70 ? "ok" : p >= 50 ? "mid" : "bad"}" style="width:${p}%"></i></div></div>`;
      }).join("") : `<span class="muted">Bu dönemde soru çözülmemiş.</span>`}</div>
      ${weak.length ? `<h2>⚠️ Zayıf konular</h2><div class="stack">${weak.map((o) => outRow(o, true)).join("")}</div>` : ""}
      <h2>Konu bazında</h2>
      <div class="stack">${outs.map((o) => outRow(o)).join("") || `<div class="card muted">Veri yok.</div>`}</div>`;
    v.querySelectorAll("[data-rd]").forEach((b) => (b.onclick = () => { S.reportDays = +b.dataset.rd; viewRapor(v); }));
    v.querySelectorAll("[data-assign]").forEach((b) => (b.onclick = () => {
      const o = outcome(b.dataset.assign);
      editTask({ due_date: ymd(addDays(new Date(), 1)), kind: "tekrar", subject: o.subject, outcome_code: b.dataset.assign, duration_min: 25, note: "Zayıf konu tekrarı" });
    }));
  }
  function outRow(o, weak) {
    const x = outcome(o.k);
    return `<div class="card row ${weak ? "warn" : ""}"><div class="grow"><b>${esc(x?.title || o.k)}</b><div class="muted small">${esc(subjName(x?.subject))} · ${esc(o.k)}${o.empty ? ` · ${o.empty} boş` : ""}</div></div>
      <span class="pill ${o.pct >= 70 ? "ok" : o.pct >= 50 ? "mid" : "bad"}">${o.ok}/${o.n}</span>${weak ? `<button class="icon sm" data-assign="${o.k}" title="Tekrar görevi ver">＋</button>` : ""}</div>`;
  }

  // ------------------------------------------------------------ KONTROL
  async function viewAyar(v) {
    const c = (await rest(`controls?select=*&student_id=eq.${sid()}`))[0];
    const hm = (t) => t.slice(0, 5);
    v.innerHTML = `
      <h2>Öğrenci bilgisayarı kontrolleri</h2>
      <form class="card stack" id="cf">
        <label>Günlük süre sınırı (dk, 0 = sınırsız)<input type="number" name="daily_limit_min" min="0" max="600" step="5" value="${c.daily_limit_min}"></label>
        <div class="grid2"><label>Başlangıç saati<input type="time" name="allowed_from" value="${hm(c.allowed_from)}"></label>
          <label>Bitiş saati<input type="time" name="allowed_until" value="${hm(c.allowed_until)}"></label></div>
        <label class="sw"><input type="checkbox" name="allow_free_study" ${c.allow_free_study ? "checked" : ""}> Program dışı konu açabilir (serbest çalışma)</label>
        <label class="sw"><input type="checkbox" name="show_answers" ${c.show_answers ? "checked" : ""}> Test sonunda çözümleri göster</label>
        <p class="muted small">Son değişiklik: ${esc(ago(c.updated_at))}. Bilgisayara en geç 2 dakikada ulaşır.</p>
        <button class="btn primary">Kaydet</button>
      </form>
      <h2>Hesap</h2>
      <div class="card row"><div class="grow">${esc(S.me.display_name)}<div class="muted small">ebeveyn</div></div><button class="btn" id="lo">Çıkış</button></div>
      <p class="muted small center-t">İçerik sürümü ${esc(S.data.version || "?")} · ${Object.keys(S.data.ready).length} konu hazır</p>`;
    v.querySelector("#lo").onclick = logout;
    v.querySelector("#cf").onsubmit = async (ev) => {
      ev.preventDefault();
      const f = ev.target;
      try {
        await rest(`controls?student_id=eq.${sid()}`, { method: "PATCH", prefer: "return=minimal", body: {
          daily_limit_min: +f.daily_limit_min.value, allowed_from: f.allowed_from.value, allowed_until: f.allowed_until.value,
          allow_free_study: f.allow_free_study.checked, show_answers: f.show_answers.checked, updated_by: S.me.id } });
        toast("Kaydedildi ✓");
      } catch (e) { toast(e.message, true); }
    };
  }

  // ------------------------------------------------------------ bildirimler (uygulama açık/arka planda iken)
  async function checkEvents() {
    if (!S.student || !S.session || window.Notification?.permission !== "granted") return;
    try {
      const since = S.seen;
      const [done, att] = await Promise.all([
        rest(`task_progress?select=task_id,finished_at&student_id=eq.${sid()}&status=eq.bitti&finished_at=gt.${since}`),
        rest(`attempts?select=outcome_code,correct,answered_at&student_id=eq.${sid()}&answered_at=gt.${since}&order=answered_at`),
      ]);
      S.seen = new Date().toISOString(); localStorage.setItem("cr.parent.seen", JSON.stringify(S.seen));
      const reg = await navigator.serviceWorker?.ready;
      const show = (title, body, tag) => (reg ? reg.showNotification(title, { body, tag, icon: "icon-192.png" }) : new Notification(title, { body }));
      if (done.length) show("Görev tamamlandı ✓", `${S.student.display_name} ${done.length} görevi bitirdi.`, "done");
      const by = {};
      att.forEach((a) => { (by[a.outcome_code] ||= { ok: 0, n: 0 }); by[a.outcome_code].n++; if (a.correct) by[a.outcome_code].ok++; });
      for (const [k, x] of Object.entries(by)) if (x.n >= 3) show("Test sonucu", `${outcome(k)?.title || k}: ${x.ok}/${x.n} doğru`, "test-" + k);
    } catch (_) {}
  }

  boot();
})();
