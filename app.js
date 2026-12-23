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
  const subjName = (subj) => (S.data.curricula.find((c) => c.subject === subj && c.grade === S.student?.grade) || S.data.curricula.find((c) => c.subject === subj))?.subject_name || subj;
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
    if (!r.ok) throw Object.assign(new Error(j.error_description || j.msg || "Giriş başarısız"), { status: r.status });
    S.session = { access: j.access_token, refresh: j.refresh_token, uid: j.user.id, exp: Date.now() + (j.expires_in - 60) * 1000 };
    localStorage.setItem(LS, JSON.stringify(S.session));
  }
  async function token() {
    if (!S.session) throw new Error("oturum yok");
    if (Date.now() > S.session.exp) {
      try { await auth("refresh_token", { refresh_token: S.session.refresh }); }
      catch (e) { if (e.status >= 400 && e.status < 500 && e.status !== 429) logout(); throw e; }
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
  function logout() { localStorage.removeItem(LS); acikSil(); S.session = null; S.me = null; render(); }

  // ------------------------------------------------------------ başlangıç
  async function boot() {
    try { S.data = await (await fetch("data.json")).json(); } catch (_) { S.data = { curricula: [], ready: {}, plans: [] }; }
    try { S.session = JSON.parse(localStorage.getItem(LS)); } catch (_) {}
    S.seen = JSON.parse(localStorage.getItem("cr.parent.seen") || "null") || new Date().toISOString();
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
    const rec = recoveryFromHash();
    if (rec) return renderNewPassword(rec);
    if (S.session) {
      try { await loadMe(); }
      catch (e) { // yalnız bağlantı yoksa oturum korunur
        if (S.session && !e.status) {
          document.body.insertAdjacentHTML("beforeend", `<div class="card" id="noconn" style="position:fixed;inset:35% 20px auto;text-align:center;z-index:99"><b>İnternet bağlantısı yok</b><p class="muted small">Oturumun açık. Bağlanınca kendiliğinden devam eder.</p><button class="btn primary" onclick="location.reload()">Tekrar dene</button></div>`);
          addEventListener("online", () => location.reload()); return;
        }
        logout();
      }
    }
    maybeLock();
    // Aşağı çekip yenileyince bulunulan sekmede kalınır
    if (performance.getEntriesByType?.("navigation")[0]?.type === "reload" && ["program", "dersler", "okul", "rapor", "ayar"].includes(history.state?.tab)) S.tab = history.state.tab;
    const hp = new URLSearchParams(location.hash.slice(1)), th = hp.get("test");
    if (hp.get("tab") && S.me) S.tab = hp.get("tab");
    if (th && S.me) S.tv = th;
    try { history.replaceState({ tab: S.tab, dCode: null, tv: null, d: 0 }, "", th || hp.get("tab") ? location.pathname : undefined); } catch (_) {}
    if (S.tv) navPush();
    render();
    navigator.serviceWorker?.addEventListener("message", (e) => {
      const m = /[#&]test=([^&]+)/.exec(e.data?.open || ""), t = /[#&]tab=([^&]+)/.exec(e.data?.open || "");
      if (!S.me) return;
      if (m) openTest(decodeURIComponent(m[1]));
      else if (t) { S.tab = t[1]; S.tv = null; navPush(); render(); }
    });
    document.addEventListener("click", (e) => {
      const b = e.target.closest?.("[data-tv]"); if (!b) return;
      e.stopPropagation(); e.preventDefault(); openTest(b.dataset.tv);
    }, true);
    setInterval(checkEvents, 60_000);
    addEventListener("pagehide", () => { if (!document.hidden) acikYaz(); });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) { S.hiddenAt = Date.now(); acikYaz(); return; }
      const lc = lockCfg();
      if (lc?.hash && S.me && !S.locked && Date.now() - (S.hiddenAt || 0) >= (lc.after ?? 1) * 60000) { S.locked = true; acikSil(); return render(); }
      if (S.locked) return;
      checkEvents(); if (S.tab === "ozet" && !S.tv) render();
    });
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
    registerDevice();
  }

  // ------------------------------------------------------------ çatı
  // Geri tuşu: sekmeler ve ders sayfaları tarayıcı geçmişine yazılır
  function navPush() { try { history.pushState({ tab: S.tab, dCode: S.dCode || null, tv: S.tv || null, d: (history.state?.d || 0) + 1 }, ""); } catch (_) {} }
  addEventListener("popstate", (e) => {
    if (!e.state || !S.me) return;
    S.tab = e.state.tab || "ozet"; S.dCode = e.state.dCode || null; S.tv = e.state.tv || null;
    document.querySelector(".sheet:not(.hidden)")?.classList.add("hidden");
    render();
  });
  async function render() {
    if (!S.session || !S.me) return renderLogin();
    if (S.locked) return renderLock();
    if (!S.student) { $app.innerHTML = `<div class="center"><div class="card">Ailede öğrenci hesabı bulunamadı.</div></div>`; return; }
    const tab = (id, ico, label) => `<button class="tabbtn ${S.tab === id ? "on" : ""}" data-tab="${id}"><span>${ico}</span>${label}</button>`;
    $app.innerHTML = `
      <header class="top"><div><b>Classs<span class="accent">Room</span></b><div class="muted small">${esc(S.student.display_name)} · ${S.student.grade}. sınıf</div></div>
        <span class="row" style="gap:8px"><button class="icon" id="tm"></button><button class="icon" id="rf" title="Yenile">${ic("refresh-cw")}</button></span></header>
      <main id="view" class="view"><div class="muted center">Yükleniyor…</div></main>
      <nav class="tabbar">${tab("ozet", ic("house"), "Özet")}${tab("program", ic("calendar"), "Program")}${tab("dersler", ic("book-open"), "Dersler")}${tab("okul", ic("backpack"), "Okul")}${tab("rapor", ic("chart-column"), "Rapor")}${tab("ayar", ic("settings"), "Kontrol")}</nav>`;
    $app.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => { if (S.tab === b.dataset.tab && !S.tv) return; S.tab = b.dataset.tab; S.dCode = null; S.tv = null; navPush(); render(); }));
    document.getElementById("rf").onclick = () => render();
    document.getElementById("tm").onclick = () => temaYaz(document.documentElement.dataset.theme === "koyu" ? "acik" : "koyu"); temaUygula();
    const v = document.getElementById("view");
    try {
      if (S.tv) await viewTest(v); else
      await ({ ozet: viewOzet, program: viewProgram, dersler: viewDersler, okul: viewOkul, rapor: viewRapor, ayar: viewAyar }[S.tab])(v);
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
      toast("Şifre değişti. Yeni şifrenle giriş yap.");
      renderLogin();
    };
  }

  // ------------------------------------------------------------ veri erişimi
  const sid = () => S.student.id;
  const LEVELS = ["Çırak", "Meraklı", "Kâşif", "Araştırmacı", "Usta", "Bilge", "Uzman", "Üstat", "Efsane"];
  // Hâkimiyet (0–100): konunun son 10 cevabı, yenisi biraz ağır; 6 cevaptan azsa orantılı (öğrenci uygulamasıyla aynı)
  function masteryMap(attDesc) {
    const by = {};
    for (const a of attDesc) { const v = (by[a.outcome_code] ||= []); if (v.length < 10) v.push(a.correct ? 1 : 0); }
    const out = {};
    for (const [k, v] of Object.entries(by)) {
      let w = 0, sc = 0; v.forEach((ok, i) => { const q = 1 - i * 0.05; w += q; sc += q * ok; });
      out[k] = Math.round((sc / w) * Math.min(1, v.length / 6) * 100);
    }
    return out;
  }
  const mcls = (m) => (m == null ? "none" : m >= 80 ? "hi" : m >= 50 ? "mid" : "lo");
  async function tasksBetween(from, to) {
    const tasks = await rest(`tasks?select=id,plan_id,due_date,slot_order,kind,subject,outcome_code,duration_min,question_count,note&student_id=eq.${sid()}&due_date=gte.${from}&due_date=lte.${to}&order=due_date,slot_order`);
    if (!tasks.length) return tasks;
    const prog = await rest(`task_progress?select=task_id,status,spent_sec,finished_at&task_id=in.(${tasks.map((t) => t.id).join(",")})`);
    const pm = Object.fromEntries(prog.map((p) => [p.task_id, p]));
    tasks.forEach((t) => (t.p = pm[t.id] || null));
    return tasks;
  }
  async function presence() {
    try { return (await rest(`presence?select=last_seen,device_name,app_version,used_sec_today,usage_day,activity&student_id=eq.${sid()}`))[0] || null; }
    catch (_) { return null; } // 0002 göçü henüz uygulanmadıysa
  }
  async function attemptsSince(iso) {
    return rest(`attempts?select=task_id,outcome_code,question_id,correct,chosen,spent_sec,answered_at,hint_used&student_id=eq.${sid()}&answered_at=gte.${iso}&order=answered_at.desc&limit=2000`);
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
    const [pr, week, att, ctl, claims, reports, exams] = await Promise.all([presence(), tasksBetween(ws, we), attemptsSince(new Date(Date.now() - 7 * 864e5).toISOString()),
      rest(`controls?select=reward_goal_tasks,reward_text,vacation_from,vacation_until,vacation_limit_min&student_id=eq.${sid()}`).then((r) => r[0] || {}).catch(() => ({})),
      rest(`reward_claims?select=week_start&student_id=eq.${sid()}&week_start=eq.${ws}`).catch(() => []),
      rest(`question_reports?select=id,question_id,note,created_at&student_id=eq.${sid()}&resolved=eq.false&order=created_at.desc`).catch(() => []),
      rest(`school_exams?select=id,exam_date,subject,title&student_id=eq.${sid()}&exam_date=gte.${t}&order=exam_date&limit=12`).catch(() => [])]);
    const [hwLate, notes, pts, rreq] = await Promise.all([
      rest(`homework?select=title&student_id=eq.${sid()}&done_at=is.null&due_date=lt.${t}&order=due_date`).catch(() => []),
      rest(`parent_notes?select=id,body,created_at,seen_at,author_id&student_id=eq.${sid()}&order=created_at.desc&limit=5`).catch(() => []),
      rest("rpc/points_summary", { method: "POST", body: { p_student: sid() }, read: true }).catch(() => null),
      rest(`reward_requests?select=id,title,cost,status,created_at&student_id=eq.${sid()}&status=eq.bekliyor&order=created_at`).catch(() => [])]);
    const act = pr?.activity, actFresh = act && Date.now() - Date.parse(act.at) < 10 * 60_000;
    const onVac = ctl.vacation_from && t >= ctl.vacation_from && t <= (ctl.vacation_until || ctl.vacation_from);
    const lastBk = JSON.parse(localStorage.getItem("cr.parent.backup") || "null");
    const todays = week.filter((x) => x.due_date === t);
    const doneW = week.filter((x) => x.p?.status === "bitti").length;
    const usedToday = pr && pr.usage_day === t ? mins(pr.used_sec_today) : 0;
    const online = pr && Date.now() - new Date(pr.last_seen) < 5 * 60_000;
    const son3 = ymd(addDays(parseYmd(t), -3)), missed = week.filter((x) => x.due_date < t && x.due_date >= son3 && x.p?.status !== "bitti");
    exams.push(...mebYazili(exams)); exams.sort((a, b) => (a.exam_date < b.exam_date ? -1 : 1));

    // test sonuçları: görev+konu bazında grupla
    const groups = {};
    for (const a of att) {
      const k = (a.task_id || "serbest") + "|" + a.outcome_code + "|" + a.answered_at.slice(0, 10);
      (groups[k] ||= { code: a.outcome_code, task: a.task_id, day: a.answered_at.slice(0, 10), ok: 0, n: 0, at: a.answered_at });
      groups[k].n++; if (a.correct) groups[k].ok++;
    }
    const results = Object.values(groups).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 6);

    v.innerHTML = `
      <div id="pyeni"></div>
      <div class="grid2">
        <div class="card stat"><div class="muted small">Son görülme</div><div class="big ${online ? "ok" : ""}">${online ? "● Çevrimiçi" : esc(ago(pr?.last_seen))}</div><div class="muted small">${esc(pr?.device_name || "")}</div></div>
        <div class="card stat"><div class="muted small">Bugün çalışma</div><div class="big">${usedToday} dk</div><div class="muted small">uygulamada aktif süre</div></div>
        <div class="card stat"><div class="muted small">Bu hafta</div><div class="big">${doneW} / ${week.length}</div><div class="bar"><i style="width:${week.length ? (doneW / week.length) * 100 : 0}%"></i></div></div>
        <div class="card stat"><div class="muted small">Bugünkü görev</div><div class="big">${todays.filter((x) => x.p?.status === "bitti").length} / ${todays.length}</div><div class="muted small">tamamlandı</div></div>
      </div>
      ${online || actFresh ? `<div class="card live"><span class="dot"></span><div class="grow"><b>Şu an: ${esc(act?.screen || "uygulamada")}</b>
        ${act?.title ? `<div class="small">${esc(act.title)}</div>` : ""}${act?.detail ? `<div class="muted small">${esc(act.detail)}</div>` : ""}
        <div class="muted small">${act ? esc(ago(act.at)) + " · " : ""}${esc(pr?.device_name || "")}</div></div></div>` : ""}
      ${rreq.length ? `<div class="card warn"><b>${ic("gift")} Ödül talebi (${rreq.length})</b>${rreq.map((r) => `<div class="row small" style="margin-top:8px"><span class="grow"><b>${esc(r.title)}</b> · ${r.cost} puan<br><span class="muted">${esc(ago(r.created_at))}</span></span>
        <button class="btn sm" data-rr="${r.id}" data-st="reddedildi">Reddet</button><button class="btn sm primary" data-rr="${r.id}" data-st="onaylandi">Onayla</button></div>`).join("")}</div>` : ""}
      <div id="ptel"></div><div id="phelp"></div><div id="pdeneme"></div><div id="pyazili"></div><div id="pburs"></div><div id="ppaket"></div><div id="ptakvim"></div><div id="pgunluk"></div><div id="psohbet"></div><div id="pfq"></div><div id="pgoal"></div><div id="psol"></div>
      ${pts ? `<div class="card row"><div class="lvlb">${pts.level}</div><div class="grow"><b>Seviye ${pts.level} · ${esc(LEVELS[Math.min(LEVELS.length - 1, pts.level - 1)])}</b>
        <div class="muted small">Toplam ${pts.earned} puan · harcanabilir ${pts.balance}</div></div><button class="link small" id="gorw">Ödülleri düzenle</button></div>` : ""}
      ${onVac ? `<div class="card okbox">${ic("palmtree")} Tatil modu açık: ${esc(fmtShort(ctl.vacation_from))}–${esc(fmtShort(ctl.vacation_until || ctl.vacation_from))}, günde en fazla ${ctl.vacation_limit_min} dk.</div>` : ""}
      <div class="card"><b>${ic("message-circle-heart")} ${esc(S.student.display_name)}'a not bırak</b>
        <form id="nf" class="row" style="margin-top:8px;gap:8px"><input name="body" maxlength="300" required placeholder="ör. Bugün çok güzel çalıştın, aferin!" class="grow">
          <button class="btn primary">Gönder</button></form>
        ${notes.length ? `<div class="stack" style="margin-top:8px">${notes.map((n) => `<div class="row small"><span class="grow">${esc(n.body.split(/\n#(?:KT|DN):/)[0])}<br><span class="muted">${esc(ago(n.created_at))}${n.author_id !== S.me.id ? " · diğer ebeveyn" : ""}</span></span>
          <span class="pill ${n.seen_at ? "ok" : ""}">${n.seen_at ? ic("check-check") + " Gördü" : "Görmedi"}</span><button class="icon sm" data-ndel="${n.id}" title="Sil">${ic("trash-2")}</button></div>`).join("")}</div>` : ""}
        <p class="muted small" style="margin:6px 0 0">Not, öğrencinin Bugün ekranında ve telefonunda bildirim olarak görünür.</p></div>
      ${!lastBk || Date.now() - Date.parse(lastBk) > 30 * 864e5 ? `<div class="card warn row"><span class="grow">${ic("hard-drive-download")} ${lastBk ? "Son yedek 30 günden eski." : "Henüz yedek alınmadı."} Aylık yedek önerilir.</span><button class="btn" id="bk">Yedek indir</button></div>` : ""}
      ${ctl.reward_goal_tasks > 0 ? `<div class="card ${doneW >= ctl.reward_goal_tasks && !claims.length ? "warn" : ""}">
        <div class="row"><b class="grow">${ic("gift")} ${esc(ctl.reward_text || "Haftalık ödül")}</b><span class="small">${Math.min(doneW, ctl.reward_goal_tasks)} / ${ctl.reward_goal_tasks}</span></div>
        <div class="bar"><i class="ok" style="width:${Math.min(100, (doneW / ctl.reward_goal_tasks) * 100)}%"></i></div>
        ${claims.length ? `<div class="small" style="margin-top:6px">${ic("check")} Bu haftanın ödülü verildi.</div>`
          : doneW >= ctl.reward_goal_tasks ? `<div class="row" style="margin-top:8px"><span class="grow small">Hedefe ulaştı!</span><button class="btn primary" id="claim">Ödülü verdim</button></div>` : ""}</div>` : ""}
      ${exams.length ? `<div class="card"><b>${ic("calendar-days")} Yaklaşan yazılılar</b>${exams.slice(0, 8).map((e) => `<div class="row small"><span class="grow">${esc(e.title)}</span><span>${esc(fmtShort(e.exam_date))}</span></div>`).join("")}</div>` : ""}
      ${reports.length ? `<div class="card warn"><b>${ic("flag")} Bildirilen soru hataları (${reports.length})</b>${reports.map((r) => {
        const q = S.data.questions?.[r.question_id];
        return `<div class="rep"><div class="small muted">${esc(r.question_id)} · ${esc(ago(r.created_at))}${q ? ` · cevap anahtarı: <b>${q.d}</b>` : ""}</div>
          ${q ? `<div class="small">${esc(q.s)}</div>` : ""}${r.note ? `<div class="small">${ic("message-square")} ${esc(r.note)}</div>` : ""}
          <button class="link small" data-res="${r.id}">${ic("check")} İncelendi</button></div>`;
      }).join("")}<p class="muted small">Hatalı soruyu Claude'a iletirsen düzeltilip yeni içerik yayınlanır.</p></div>` : ""}
      ${hwLate.length ? `<div class="card warn">${ic("notebook-pen")} Teslim tarihi geçmiş <b>${hwLate.length}</b> ödev var: ${hwLate.slice(0, 3).map((h) => esc(h.title)).join(", ")}. <button class="link" id="gookul">Ödevlere git</button></div>` : ""}
      ${missed.length ? `<div class="card warn">${ic("triangle-alert")} Son 3 günde tamamlanmamış <b>${missed.length}</b> görev var. <button class="link" id="gomiss">Programda gör</button></div>` : ""}
      <h2>Bugün · ${esc(fmtDay(t))}</h2>
      <div class="stack">${todays.length ? todays.map(taskRow).join("") : `<div class="card muted">Bugün için görev yok. <button class="link" id="goprog">Program ekle</button></div>`}</div>
      <h2>Son test sonuçları</h2>
      <div class="stack">${results.length ? results.map((r) => {
        const o = outcome(r.code), pct = Math.round((r.ok / r.n) * 100);
        return `<div class="card row" style="cursor:pointer" data-tv="${r.task ? "task:" + r.task : "oc:" + r.code + ":" + r.day}"><div class="grow"><b>${esc(o?.title || r.code)}</b><div class="muted small">${esc(subjName(o?.subject))} · ${esc(fmtShort(r.day))} · <span class="accent">cevapları gör</span></div></div><span class="pill ${pct >= 70 ? "ok" : pct >= 50 ? "mid" : "bad"}">${r.ok}/${r.n}</span><span class="muted">›</span></div>`;
      }).join("") : `<div class="card muted">Son 7 günde test çözülmemiş.</div>`}</div>
      <h2>Bildirimler</h2>
      <div class="card row"><div class="grow small">${notifState()}</div>${"Notification" in window && Notification.permission === "default" ? `<button class="btn" id="nperm">Aç</button>` : ""}</div>`;
    renderPYeni(v.querySelector("#pyeni")); renderPDeneme(v.querySelector("#pdeneme")); renderTelefon(v.querySelector("#ptel"), true); renderPYazili(v.querySelector("#pyazili"), exams); renderPBurs(v.querySelector("#pburs"), exams); renderPPaket(v.querySelector("#ppaket")); renderPTakvim(v.querySelector("#ptakvim"), ctl); renderSohbet(v.querySelector("#psohbet"), att, missed, exams); renderPGunluk(v.querySelector("#pgunluk"));
    renderPHelp(v.querySelector("#phelp")); renderPFq(v.querySelector("#pfq"), ws); renderPGoal(v.querySelector("#pgoal"), ws, week); renderPSol(v.querySelector("#psol"));
    v.querySelector("#nf").onsubmit = async (ev) => {
      ev.preventDefault();
      const body = ev.target.body.value.trim(); if (!body) return;
      try { await rest("parent_notes", { method: "POST", prefer: "return=minimal", body: { student_id: sid(), author_id: S.me.id, body } }); toast("Not gönderildi"); viewOzet(v); }
      catch (e) { toast(e.message, true); }
    };
    v.querySelectorAll("[data-ndel]").forEach((b) => (b.onclick = async () => { await rest(`parent_notes?id=eq.${b.dataset.ndel}`, { method: "DELETE", prefer: "return=minimal" }); viewOzet(v); }));
    v.querySelector("#bk")?.addEventListener("click", backup);
    v.querySelector("#gorw")?.addEventListener("click", () => { S.tab = "ayar"; navPush(); render(); });
    v.querySelectorAll("[data-rr]").forEach((b) => (b.onclick = async () => {
      try { await rest(`reward_requests?id=eq.${b.dataset.rr}`, { method: "PATCH", prefer: "return=minimal", body: { status: b.dataset.st } });
        toast(b.dataset.st === "onaylandi" ? "Ödül onaylandı" : "Talep reddedildi, puanı geri döndü"); viewOzet(v); }
      catch (e) { toast(e.message, true); }
    }));
    v.querySelector("#claim")?.addEventListener("click", async () => {
      await rest("reward_claims", { method: "POST", prefer: "return=minimal", body: { student_id: sid(), week_start: ws, approved_by: S.me.id } });
      toast("Ödül onaylandı"); render();
    });
    v.querySelectorAll("[data-res]").forEach((b) => (b.onclick = async () => {
      await rest(`question_reports?id=eq.${b.dataset.res}`, { method: "PATCH", prefer: "return=minimal", body: { resolved: true } });
      render();
    }));
    v.querySelector("#gomiss")?.addEventListener("click", () => { S.tab = "program"; navPush(); render(); });
    v.querySelector("#gookul")?.addEventListener("click", () => { S.tab = "okul"; navPush(); render(); });
    v.querySelector("#goprog")?.addEventListener("click", () => { S.tab = "program"; navPush(); render(); });
    v.querySelector("#nperm")?.addEventListener("click", async () => { if ((await Notification.requestPermission()) === "granted") await subscribePush(); render(); });
    v.querySelectorAll("[data-task]").forEach((el) => (el.onclick = () => editTask(week.find((x) => x.id === el.dataset.task))));
  }
  function notifState() {
    if (!("Notification" in window)) return "Bu tarayıcı bildirim desteklemiyor.";
    if (Notification.permission === "granted") return "Açık. Görev bitince ve test sonucu gelince telefona bildirim gelir (uygulama kapalıyken de).";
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
        ${x.note ? `<div class="small">${ic("sticky-note")} ${esc(x.note)}</div>` : ""}
        ${st === "bitti" && x.outcome_code ? `<button class="link small" data-tv="task:${x.id}">${ic("list-checks")} Cevapları gör</button>` : ""}</div>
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

  // 3 günden eski, yapılmamış görevler silinmez; tek satırda toplanır
  function gunListe(list, d) {
    if (d >= ymd(addDays(parseYmd(today()), -3))) return list.map(taskRow).join("");
    const kac = list.filter((x) => x.p?.status !== "bitti"), biten = list.filter((x) => x.p?.status === "bitti");
    return biten.map(taskRow).join("") + (kac.length ? `<details class="kalan"><summary class="muted small">${kac.length} görev kaçırıldı</summary><div class="stack" style="margin-top:8px">${kac.map(taskRow).join("")}</div></details>` : "");
  }
  async function viewWeek(box) {
    const ws = ymd(S.weekStart), we = ymd(addDays(S.weekStart, 6));
    const [tasks, exams] = await Promise.all([tasksBetween(ws, we),
      rest(`school_exams?select=id,exam_date,title&student_id=eq.${sid()}&exam_date=gte.${ws}&exam_date=lte.${ymd(addDays(parseYmd(we), 14))}&order=exam_date`).catch(() => [])]);
    const school = schoolWeek(ws);
    box.innerHTML = `
      <div class="row nav"><button class="icon" id="pw">‹</button><div class="grow center-t"><b>${esc(fmtShort(ws))} – ${esc(fmtShort(we))}</b>
        <div class="muted small">${school.length ? `Okulun ${school[0].week}. haftası` : "Okul tatili / plan dışı"}</div></div><button class="icon" id="nw">›</button></div>
      ${school.length ? `<details class="card"><summary><b>Okulda bu hafta</b></summary>${school.map((s) => `<div class="small"><b>${esc(subjName(s.subject))}:</b> ${esc(s.topics.join(", "))} <span class="muted">${esc(s.codes.join(" "))}</span></div>`).join("")}</details>` : ""}
      <div class="row gap"><button class="btn primary grow" id="auto">${ic("sparkles")} Akıllı plan oluştur</button><button class="btn" id="exam" title="Yazılı takvimi">${ic("calendar-days")} Yazılı</button><button class="btn" id="copy" title="Geçen haftayı kopyala">${ic("copy")}</button></div>
      ${exams.length ? `<div class="card">${exams.map((e) => `<div class="row small"><b class="grow">${ic("calendar-days")} ${esc(e.title)}</b><span>${esc(fmtShort(e.exam_date))}</span><button class="link small" data-delx="${e.id}">sil</button></div>`).join("")}</div>` : ""}
      ${[0, 1, 2, 3, 4, 5, 6].map((i) => {
        const d = ymd(addDays(S.weekStart, i)), list = tasks.filter((t) => t.due_date === d);
        const mins_ = list.reduce((a, t) => a + t.duration_min, 0);
        return `<div class="day ${d === today() ? "today" : ""}"><div class="row dayhead"><b class="grow">${esc(fmtDay(d))}${tatilGunu(d) ? ` <span class="pill">${esc(tatilGunu(d).ad)}</span>` : ""}</b><span class="muted small">${list.length ? `${mins_} dk` : ""}</span><button class="icon sm" data-add="${d}">${ic("plus")}</button></div>
          <div class="stack">${gunListe(list, d) || `<div class="muted small empty">Görev yok</div>`}</div></div>`;
      }).join("")}`;
    box.querySelector("#pw").onclick = () => { S.weekStart = addDays(S.weekStart, -7); viewWeek(box); };
    box.querySelector("#nw").onclick = () => { S.weekStart = addDays(S.weekStart, 7); viewWeek(box); };
    box.querySelectorAll("[data-add]").forEach((b) => (b.onclick = () => editTask({ due_date: b.dataset.add, kind: "konu", subject: "matematik", duration_min: 25 })));
    box.querySelectorAll("[data-task]").forEach((el) => (el.onclick = () => editTask(tasks.find((t) => t.id === el.dataset.task))));
    box.querySelector("#auto").onclick = () => autoPlan(ws, tasks);
    box.querySelector("#copy").onclick = () => copyLastWeek(ws, tasks);
    box.querySelector("#exam").onclick = () => yaziliTakvimi().catch((x) => toast(x.message, true));
    box.querySelectorAll("[data-delx]").forEach((b) => (b.onclick = async () => {
      if (!confirm("Yazılı silinsin mi? (Oluşturulan tekrar görevleri kalır.)")) return;
      await rest(`school_exams?id=eq.${b.dataset.delx}`, { method: "DELETE" }); render();
    }));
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

  // Akıllı plan: her okul gününe en fazla 1 görev. Konu sırayla ilerler: önce konu anlatımı, o bitince test.
  // Öncelik: 1) yaklaşan yazılının konuları 2) konusu bitmiş ama testi çözülmemiş konular 3) en zayıf konu 4) son iki haftada en az görev verilen dersler
  async function autoPlan(ws, existing) {
    if (!S.data.plans.some((p) => p.grade === S.student.grade && p.weeks.some((w) => w.end >= ws))) return toast("MEB bu sınıfın bu yılki haftalık planını henüz yayımlamadı ya da eklenmedi. Görevleri elle ekleyebilirsin.", true);
    const gun = (i) => ymd(addDays(parseYmd(ws), i));
    const okul = [0, 1, 2, 3, 4].filter((i) => !tatilGunu(gun(i)));
    if (!okul.length) return toast("Bu hafta okul tatil; otomatik plan eklenmedi. İstersen elle görev ekleyebilirsin.", true);
    const [st, gecmis, exams, ctl] = await Promise.all([outcomeStats(), tasksBetween(ymd(addDays(parseYmd(ws), -60)), ymd(addDays(parseYmd(ws), -1))),
      rest(`school_exams?select=exam_date,subject,outcome_codes&student_id=eq.${sid()}&exam_date=gte.${ws}&exam_date=lte.${gun(13)}`).catch(() => []),
      rest(`controls?select=weekly_mini&student_id=eq.${sid()}`).catch(() => [])]);
    const mm = masteryMap(st.all), t0 = today();
    exams.push(...mebYazili(exams).filter((e) => e.exam_date <= gun(13)));
    const biliyor = (await rest(`student_state?select=value&student_id=eq.${sid()}&key=eq.biliyor`).catch(() => []))[0]?.value || {};
    // Boş günler: geçmiş gün, görevi olan gün ve cuma denemesinin geleceği cuma atlanır
    const bos = okul.filter((i) => gun(i) >= t0 && !existing.some((t) => t.due_date === gun(i)) && !(i === 4 && ctl[0]?.weekly_mini !== false));
    if (!bos.length) return toast("Kalan okul günlerinin hepsinde görev var; yeni görev eklenmedi.", true);
    const bitti = new Set(gecmis.concat(existing).filter((t) => t.p?.status === "bitti").map((t) => t.kind + ":" + t.outcome_code));
    Object.entries(biliyor).forEach(([k, x]) => x?.ok && (bitti.add("konu:" + k), bitti.add("test:" + k)));  // "Bunu biliyorum" ile geçilen konu
    const varMi = (k) => existing.some((t) => t.outcome_code === k);
    const sub = (k) => outcome(k)?.subject;
    const gorev = (k) => {  // konunun sıradaki adımı; ikisi de bittiyse null
      const r = S.data.ready[k]; if (!r || varMi(k)) return null;
      if (!bitti.has("konu:" + k) && (st.by[k]?.n || 0) < 6) return { kind: "konu", subject: sub(k), outcome_code: k, duration_min: Math.min(25, r.sure_dk) };
      if (!bitti.has("test:" + k) && (st.by[k]?.n || 0) < 6) return { kind: "test", subject: sub(k), outcome_code: k, duration_min: 15, question_count: Math.min(8, r.soru) };
      return null;
    };
    const buHafta = schoolWeek(ws).flatMap((s) => s.codes), gecenHafta = schoolWeek(ymd(addDays(parseYmd(ws), -7))).flatMap((s) => s.codes);
    const aday = [];
    const ekle = (g) => { if (g && !aday.some((x) => x.outcome_code === g.outcome_code)) aday.push(g); };
    exams.flatMap((e) => e.outcome_codes || []).forEach((k) => ekle(gorev(k) || (S.data.ready[k] && !varMi(k) ? { kind: "test", subject: sub(k), outcome_code: k, duration_min: 15, question_count: 8, note: "Yazılı hazırlığı" } : null)));
    gecenHafta.concat(buHafta).filter((k) => bitti.has("konu:" + k)).forEach((k) => ekle(gorev(k)));
    const zayif = Object.entries(mm).filter(([k, m]) => m < 60 && S.data.ready[k] && (st.by[k]?.n || 0) >= 4 && !varMi(k)).sort((a, b) => a[1] - b[1])[0];
    if (zayif) ekle({ kind: "tekrar", subject: sub(zayif[0]), outcome_code: zayif[0], duration_min: 20, note: `Zayıf konu tekrarı (hâkimiyet %${zayif[1]})` });
    const SIRA = ["matematik", "fen", "turkce", "sosyal", "inkilap", "ingilizce", "din"], son14 = ymd(addDays(parseYmd(ws), -14));
    const sayi = (s) => gecmis.filter((t) => t.subject === s && t.due_date >= son14).length + aday.filter((x) => x.subject === s).length;
    const dersler = SIRA.map((s) => [s, buHafta.filter((k) => sub(k) === s)]).filter(([, ks]) => ks.length).sort((a, b) => sayi(a[0]) - sayi(b[0]) || SIRA.indexOf(a[0]) - SIRA.indexOf(b[0]));
    for (let n = 0; n < 3; n++) for (const [, ks] of dersler) if (ks[n]) ekle(gorev(ks[n]));  // önce her dersten bir konu
    if (!aday.length) return toast("Bu haftanın konuları tamam; eklenecek yeni görev yok.", true);
    const rows = bos.slice(0, aday.length).map((i, n) => ({ ...aday[n], d: i }));
    if (!confirm(`${rows.length} görev eklenecek (günde 1):\n${rows.map((r) => `${parseYmd(gun(r.d)).toLocaleDateString("tr-TR", { weekday: "short" })}: ${subjName(r.subject)}, ${S.data.ready[r.outcome_code].baslik} (${{ konu: "konu", test: "test", tekrar: "tekrar" }[r.kind]})`).join("\n")}\nDevam?`)) return;
    const planId = await ensurePlan(ws);
    const body = rows.map(({ d, ...t }) => ({ plan_id: planId, student_id: sid(), due_date: gun(d), slot_order: 0, created_by: S.me.id, question_count: null, note: null, ...t }));
    await rest("tasks", { method: "POST", body, prefer: "return=minimal" });
    toast(`${body.length} görev eklendi`);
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
    toast("Kopyalandı"); render();
  }

  // ------------------------------------------------------------ yazılı takvimi (bütün dersler tek ekranda)
  const gunFark = (a, b) => Math.round((parseYmd(a) - parseYmd(b)) / 864e5);
  const yaziliDonem = () => (S.data.takvim?.yazili_donem || []).find((x) => x.u >= today()) || null;
  // MEB'in ülke geneli ortak yazılıları: aile aynı dersi yakın tarihe girmediyse listeye eklenir
  const mebYazili = (db) => (S.data.takvim?.yazili || []).filter((y) => y.sinif === S.student.grade && y.t >= today() && !db.some((e) => e.subject === y.ders && Math.abs(gunFark(e.exam_date, y.t)) <= 10))
    .map((y) => ({ id: null, meb: true, exam_date: y.t, subject: y.ders, title: y.ad, outcome_codes: yaziliKonu(y.ders, y.t) }));
  // Yazılı konuları: sınavdan önceki 60 günde işlenenler (içeriği hazır olanlar)
  function yaziliKonu(ders, t) {
    const bas = ymd(addDays(parseYmd(t), -60));
    const p = S.data.plans.find((x) => x.grade === S.student.grade && x.subject === ders);
    return [...new Set((p?.weeks || []).filter((w) => w.end && w.end >= bas && w.start <= t).flatMap((w) => w.codes))].filter((k) => S.data.ready[k]);
  }
  async function yaziliTakvimi() {
    const D = yaziliDonem(), t0 = today(), subjects = S.data.curricula.filter((c) => c.grade === S.student.grade);
    const db = await rest(`school_exams?select=id,exam_date,subject,title,outcome_codes&student_id=eq.${sid()}&exam_date=gte.${t0}&order=exam_date`);
    const meb = mebYazili(db), var_ = (s) => db.find((e) => e.subject === s);
    $sheet.innerHTML = `<div class="sheet-bg"></div><div class="sheet-body">
      <div class="row"><h2 class="grow">Yazılı takvimi</h2><button class="icon" data-x>${ic("x")}</button></div>
      <p class="muted small">${D ? `MEB'e göre ${esc(D.ad)}lar ${esc(fmtShort(D.f))}–${esc(fmtShort(D.u))} arasında. ` : ""}Bildiğin tarihleri gir, kalanları boş bırak. Konular okul planından kendiliğinden seçilir.</p>
      <form id="yt">${subjects.map((c) => { const e = var_(c.subject), m = meb.find((x) => x.subject === c.subject);
        return `<label class="row yts"><span class="grow">${esc(c.subject_name)}${m ? `<br><span class="muted small">Ülke geneli ortak yazılı</span>` : ""}</span><input type="date" name="${c.subject}" min="${t0}" value="${e?.exam_date || m?.exam_date || ""}"></label>`; }).join("")}
        ${bursT() ? `<label class="sw" style="margin-top:12px"><input type="checkbox" name="burs" ${var_("bursluluk") ? "checked" : ""}> <span class="grow">${esc(bursT().ad)} ${esc(fmtShort(bursT().t))}: girecek</span></label>` : ""}
        <p class="err" id="yte"></p>
        <div class="row gap"><button type="button" class="link small grow" id="ytd">Konularını seçerek ekle</button><button class="btn primary">Kaydet</button></div></form></div>`;
    $sheet.className = "sheet";
    const close = () => ($sheet.className = "sheet hidden");
    $sheet.querySelector(".sheet-bg").onclick = close; $sheet.querySelector("[data-x]").onclick = close;
    $sheet.querySelector("#ytd").onclick = () => editExam();
    $sheet.querySelector("#yt").onsubmit = async (ev) => {
      ev.preventDefault();
      const f = ev.target, btn = f.querySelector(".btn.primary"), is = [];
      for (const c of subjects) {
        const t = f[c.subject].value, e = var_(c.subject), m = meb.find((x) => x.subject === c.subject);
        if (t && !e) is.push(["school_exams", { method: "POST", prefer: "return=minimal", body: { student_id: sid(), exam_date: t, subject: c.subject,
          title: m && m.exam_date === t ? m.title : `${c.subject_name} ${D && t >= D.f && t <= D.u ? D.ad : "yazılı"}`, outcome_codes: yaziliKonu(c.subject, t), created_by: S.me.id } }]);
        else if (t && e && t !== e.exam_date) is.push([`school_exams?id=eq.${e.id}`, { method: "PATCH", prefer: "return=minimal", body: { exam_date: t } }]);
        else if (!t && e) is.push([`school_exams?id=eq.${e.id}`, { method: "DELETE", prefer: "return=minimal" }]);
      }
      const sil = is.filter(([, o]) => o.method === "DELETE").length, bv = var_("bursluluk");
      if (f.burs && f.burs.checked !== !!bv) is.push(bv ? [`school_exams?id=eq.${bv.id}`, { method: "DELETE", prefer: "return=minimal" }] : ["school_exams", { method: "POST", prefer: "return=minimal", body: { student_id: sid(), exam_date: bursT().t, subject: "bursluluk", title: bursT().ad, outcome_codes: [], created_by: S.me.id } }]);
      if (sil && !confirm(`${sil} yazılı takvimden silinecek. Devam?`)) return;
      // Yanlış ay seçimi: tatil ya da hafta sonuna denk gelen, ülke geneli tarihten ayrılan tarihler sorulur
      const ters = subjects.flatMap((c) => { const t = f[c.subject].value, e = var_(c.subject); if (!t || t === e?.exam_date) return [];
        const m = (S.data.takvim?.yazili || []).find((y) => y.sinif === S.student.grade && y.ders === c.subject && y.t >= t0 && y.t !== t && Math.abs(gunFark(t, y.t)) <= 45), h = tatilGunu(t), g = parseYmd(t).getDay();
        return h || g === 0 || g === 6 || m ? [`${c.subject_name}, ${fmtShort(t)}: ${[h ? `tatil (${h.ad})` : g === 0 || g === 6 ? "hafta sonu" : "", m ? `ülke geneli yazılı ${fmtShort(m.t)}` : ""].filter(Boolean).join("; ")}`] : []; });
      if (ters.length && !confirm(`Şu tarihlere bir daha bak:\n${ters.join("\n")}\n\nYine de kaydedilsin mi?`)) return;
      btn.disabled = true;
      try { for (const [u, o] of is) await rest(u, o); toast(is.length ? "Yazılı takvimi kaydedildi" : "Değişiklik yok"); close(); render(); }
      catch (x) { btn.disabled = false; f.querySelector("#yte").textContent = x.message; }
    };
  }
  // Bursluluk sınavı (İOKBS): girecekse school_exams'a "bursluluk" satırı eklenir; oğlunun denemeleri o zaman açılır
  const bursT = () => { const b = S.data.takvim?.bursluluk; return b && b.t >= today() && S.student.grade <= 7 ? b : null; };
  const bursEkle = (b) => rest("school_exams", { method: "POST", prefer: "return=minimal", body: { student_id: sid(), exam_date: b.t, subject: "bursluluk", title: b.ad, outcome_codes: [], created_by: S.me.id } });
  async function renderPBurs(el, exams) {
    const b = bursT(); if (!el || !b) return;
    const kalan = gunFark(b.t, today()), var_ = exams.some((e) => e.subject === "bursluluk");
    if (!var_) {
      let ert = ""; try { ert = localStorage.getItem("cr_burs_ert") || ""; } catch (_) {}
      if (kalan > 97 || ert > today()) return;  // yarıyıl tatiline doğru sorulur
      el.innerHTML = `<div class="card"><b>${ic("award")} Bursluluk sınavı ${esc(fmtShort(b.t))}. Girecek mi?</b><p class="small" style="margin:6px 0">“Girecek” dersen telefonunda 4 deneme açılır. Sınav başvurusunu ayrıca yapmanız gerekir; tarihleri ve gelir şartı MEB kılavuzunda yazar.</p>
        <div class="row" style="gap:8px"><button class="btn grow" id="bh">Girmeyecek</button><button class="btn" id="bs">Sonra</button><button class="btn primary grow" id="bg">Girecek</button></div></div>`;
      const ertele = (d) => { try { localStorage.setItem("cr_burs_ert", d); } catch (_) {} el.innerHTML = ""; };
      el.querySelector("#bh").onclick = () => { ertele(ymd(addDays(parseYmd(b.t), 1))); toast("Fikrin değişirse: Program › Yazılı"); };
      el.querySelector("#bs").onclick = () => { ertele(ymd(addDays(parseYmd(today()), 7))); toast("Bir hafta sonra yeniden sorarım"); };
      el.querySelector("#bg").onclick = async (ev) => { ev.currentTarget.disabled = true; try { await bursEkle(b); toast("Denemeler açıldı"); render(); } catch (e) { toast(e.message, true); render(); } };
      return;
    }
    const st = (await rest(`student_state?select=key,value&student_id=eq.${sid()}&key=eq.bursluluk`).catch(() => [])).find((x) => x.key === "bursluluk")?.value || {}; if (!el.isConnected) return;
    const D = Object.values(st).filter((x) => x && !x.del && x.at).sort((a, c) => a.at - c.at); if (!D.length && kalan > 75) return;
    const AD = { turkce: "Türkçe", matematik: "Matematik", fen: "Fen", sosyal: "Sosyal", din: "Din" }, v = (n) => String(+n.toFixed(1)).replace(".", ","), s = D[D.length - 1];
    el.innerHTML = `<div class="card"><div class="row"><b class="grow">${ic("award")} Bursluluk hazırlığı</b><span class="muted small">${kalan} gün</span></div>
      ${D.length ? `<div class="small" style="margin-top:4px">${Math.min(D.length, 4)} / 4 deneme · net: ${D.map((x) => v(x.net)).join(" → ")}</div><div class="small" style="margin-top:4px">Son deneme: ${Object.entries(s.by || {}).map(([k, x]) => `${AD[k] || k} <b>${v(x[0] - x[1] / 3)}</b>/${x[0] + x[1] + x[2]}`).join(" · ")}</div>` : `<div class="small" style="margin-top:4px">Henüz deneme çözmedi. İlk deneme için önerilen gün: ${esc(fmtShort(ymd(addDays(parseYmd(b.t), -70))))}.</div>`}</div>`;
  }
  // Yazılı dönemi yaklaşınca tarih girmeyi hatırlatır
  function renderPYazili(el, exams) {
    const D = yaziliDonem(); if (!el || !D) return;
    const kalan = gunFark(D.f, today()), dersler = S.data.curricula.filter((c) => c.grade === S.student.grade);
    const girilen = new Set(exams.filter((e) => e.exam_date <= D.u && !e.meb && e.subject !== "bursluluk").map((e) => e.subject)).size;
    let ert = ""; try { ert = localStorage.getItem("cr_yazili_ert") || ""; } catch (_) {}
    if (kalan > 21 || girilen >= dersler.length || ert > today()) return;
    el.innerHTML = `<div class="card row"><span class="grow">${ic("calendar-days")} <b>${esc(D.ad)}lar ${kalan > 0 ? `${kalan} gün sonra başlıyor` : "başladı"}</b><br><span class="muted small">${girilen ? `${girilen} / ${dersler.length} dersin tarihi girildi.` : "Tarihleri girersen plan ve hazırlık ona göre kurulur."}</span></span><span class="stack" style="gap:6px"><button class="btn primary" id="ytac">Tarihleri gir</button><button class="link small" id="ytert">Henüz belli değil</button></span></div>`;
    el.querySelector("#ytert").onclick = () => { try { localStorage.setItem("cr_yazili_ert", ymd(addDays(parseYmd(today()), 3))); } catch (_) {} el.innerHTML = ""; toast("3 gün sonra yeniden hatırlatırım"); };
    el.querySelector("#ytac").onclick = () => yaziliTakvimi();
  }
  // İki haftalık deneme: "#DN:<başlangıç>" ekli notla başlar. Gün sayılır: 10 dk çalışma ya da Bugünün 10 dakikası ya da yazılı çalışması (öğrencideki kuralın aynısı)
  const DN_GUN = 14, DN_HEDEF = 10;
  async function renderPDeneme(el) {
    const n = (await rest(`parent_notes?select=id,body,created_at,seen_at&student_id=eq.${sid()}&body=like.*%23DN:*&order=created_at.desc&limit=1`).catch(() => null))?.find?.((x) => /\n#DN:/.test(x.body));
    if (!el?.isConnected) return;
    const ad = esc(S.student.display_name), bas = n?.body.match(/\n#DN:(\d{4}-\d{2}-\d{2})$/)?.[1], t = today(), no = bas ? 1 - gunFark(bas, t) : 0;
    if (!bas || no > DN_GUN + 45) {
      let ert = ""; try { ert = localStorage.getItem("cr_deneme_ert") || ""; } catch (_) {}
      if (ert > t) return;
      const aksam = new Date().getHours() >= 18;
      el.innerHTML = `<div class="card"><b>${ic("flag")} İki haftalık deneme</b>
        <p class="small" style="margin:6px 0">Hedef: günde 10 dakika, 14 günde ${DN_HEDEF} gün. Sonunda önceki iki haftayla karşılaştırırız.</p>
        <details class="small"><summary>Konuşurken ne diyebilirim?</summary><div style="margin:8px 0">“İki hafta bir şey deneyelim: günde sadece 10 dakika. Dört gün boş geçebilir, sorun değil. Hangi saat sana uygun? Bitince neyin işe yarayıp neyin sıkıcı olduğunu bana sen söyle.”</div></details>
        <label class="small" style="display:block;margin-top:10px">Ödül (isteğe bağlı)<input id="dnod" maxlength="60" placeholder="ör. Film gecesi"></label>
        <label class="small" style="display:block;margin-top:10px">Başlangıç<select id="dnb"><option value="0" ${aksam ? "" : "selected"}>Bugün</option><option value="1" ${aksam ? "selected" : ""}>Yarın</option></select></label>
        <div class="row" style="margin-top:12px;gap:8px"><button class="btn" id="dnert">Sonra</button><button class="btn primary grow" id="dnbas">Başlat</button></div>
        <p class="muted small" style="margin:8px 0 0">Önce konuşun, sonra başlatın. Başlatınca telefonuna bildirim gider.</p></div>`;
      el.querySelector("#dnert").onclick = () => { try { localStorage.setItem("cr_deneme_ert", ymd(addDays(parseYmd(t), 3))); } catch (_) {} el.innerHTML = ""; toast("3 gün sonra yeniden hatırlatırım"); };
      el.querySelector("#dnbas").onclick = async (ev) => {
        const od = el.querySelector("#dnod").value.replace(/\s+/g, " ").trim(), b0 = ymd(addDays(parseYmd(t), +el.querySelector("#dnb").value)), b = ev.currentTarget; b.disabled = true;
        const body = `İki haftalık deneme başlıyor. Günde 10 dakika yeter; 14 günün ${DN_HEDEF} gününde yaparsan deneme tamam. Nasıl gittiğini Bugün ekranında gün gün görebilirsin.${od ? `\nÖdül: ${od}` : ""}\n#DN:${b0}`;
        try { await rest("parent_notes", { method: "POST", prefer: "return=minimal", body: { student_id: sid(), author_id: S.me.id, body } }); toast("Deneme başladı"); renderPDeneme(el); }
        catch (e) { b.disabled = false; toast(e.message, true); }
      };
      return;
    }
    const once = ymd(addDays(parseYmd(bas), -DN_GUN)), son = ymd(addDays(parseYmd(bas), DN_GUN - 1)), dun1 = parseYmd(once).toISOString();
    let ses, att, st, hw;
    try {
      [ses, att, st, hw] = await Promise.all([
        rest(`study_sessions?select=started_at,ended_at&student_id=eq.${sid()}&started_at=gte.${dun1}&limit=5000`), attemptsSince(dun1),
        rest(`student_state?select=key,value&student_id=eq.${sid()}&key=in.(gunluk,acik,paragraf)`), rest(`homework?select=done_at&student_id=eq.${sid()}&done_at=gte.${dun1}&limit=500`)]);
    } catch (_) { el.innerHTML = `<div class="card small">${ic("flag")} İki haftalık denemenin verisi alınamadı. İnternet gelince yeniden açılır.</div>`; return; }
    if (!el.isConnected) return;
    const V = Object.fromEntries(st.map((x) => [x.key, x.value || {}])), gl = V.gunluk || {}, A = V.acik || {}, g = {}, al = (d) => (g[d] ||= { sn: 0, n: 0, ok: 0 });
    for (const s of ses) al(ymd(new Date(s.started_at))).sn += (new Date(s.ended_at) - new Date(s.started_at)) / 1000;
    for (const a of att) { const x = al(ymd(new Date(a.answered_at))); x.n++; if (a.correct) x.ok++; }
    const pg = new Set((S.data.paketler || []).filter((p) => p.sinif === S.student.grade).flatMap((p) => p.gunler).filter((x) => x.q.every(([id]) => A[id] && !A[id].del)).map((x) => ymd(new Date(Math.max(...x.q.map(([id]) => A[id].at))))));
    const tamam = (d) => (g[d]?.sn || 0) >= 600 || !!(gl[d]?.n && !gl[d].del) || pg.has(d);
    const gunler = (b0) => Array.from({ length: DN_GUN }, (_, i) => ymd(addDays(parseYmd(b0), i))), D = gunler(bas), say = D.filter((d) => d <= t && tamam(d)).length;
    const top = (L) => L.reduce((a, d) => ({ sn: a.sn + (g[d]?.sn || 0), n: a.n + (g[d]?.n || 0), ok: a.ok + (g[d]?.ok || 0), gun: a.gun + (tamam(d) ? 1 : 0) }), { sn: 0, n: 0, ok: 0, gun: 0 });
    const izgara = `<div class="dngun">${D.map((d) => `<i class="${d <= t && tamam(d) ? "ok" : d < t ? "bos" : ""} ${d === t ? "bugun" : ""}" title="${esc(fmtShort(d))}${g[d] ? ` · ${mins(g[d].sn)} dk, ${g[d].n} soru` : ""}">${d <= t && tamam(d) ? ic("check") : +d.slice(8)}</i>`).join("")}</div>`;
    const bit = `<button class="link small" id="dnbit">${no > DN_GUN ? "Kartı kaldır" : "Denemeyi bitir"}</button>`, od = n.body.match(/\nÖdül: (.+)/)?.[1];
    if (no < 1) el.innerHTML = `<div class="card"><b>${ic("flag")} İki haftalık deneme</b><p class="small" style="margin:6px 0">${esc(fmtShort(bas))} günü başlıyor.${od ? ` Ödül: ${esc(od)}.` : ""}</p>${bit}</div>`;
    else if (no <= DN_GUN) {
      const x = top(D.filter((d) => d <= t)), kalan = DN_GUN - no + (tamam(t) ? 0 : 1), gerek = DN_HEDEF - say;
      el.innerHTML = `<div class="card"><div class="row"><b class="grow">${ic("flag")} İki haftalık deneme</b><span class="muted small">${no}. gün</span></div>
        <div class="small" style="margin-top:4px"><b>${say} / ${DN_HEDEF} gün</b> · ${mins(x.sn)} dk · ${x.n} soru. ${tamam(t) ? "Bugün tamam." : g[t]?.sn >= 60 ? `Bugün ${mins(g[t].sn)} dk.` : "Bugün henüz başlamadı."}</div>${izgara}
        <div class="muted small" style="margin:8px 0 6px">${gerek <= 0 ? "Hedef tuttu." : gerek > kalan ? `Kalan ${kalan} günle ${DN_HEDEF} güne ulaşılamıyor; yine de sürdürmek işe yarar.` : `Hedef için ${kalan} günün ${gerek} tanesi yeter.`}${od ? ` Ödül: ${esc(od)}.` : ""}</div>${bit}</div>`;
    } else {
      const a = top(gunler(once)), b = top(D), yz = (x) => (x.n ? `%${Math.round((x.ok / x.n) * 100)}` : "–"), od2 = (L) => new Set(hw.map((x) => ymd(new Date(x.done_at))).filter((d) => L.includes(d))).size;
      const G = ["Pazar", "Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi"], bosG = G.filter((_, i) => D.filter((d) => parseYmd(d).getDay() === i).every((d) => !tamam(d)));
      const yorum = say >= DN_HEDEF ? "Hedef tuttu. Aynı düzeni sürdürmek yeter, süreyi artırmak için acele etme." : say >= 5 ? "Yarı yolda kaldı ama bir düzen oluşmuş. Boş geçen günleri birlikte konuşun, saati değiştirmeyi deneyin." : "Deneme tutmadı. Yeni bir hedef koymadan önce nedenini ondan dinle: saat mi uymadı, sıkıcı mı geldi, okul mu yordu?";
      const sat = (l, x, y) => `<tr><td>${l}</td><td>${x}</td><td><b>${y}</b></td></tr>`;
      el.innerHTML = `<div class="card"><b>${ic("flag")} İki haftalık denemenin sonucu</b><div class="muted small">${esc(fmtShort(bas))}–${esc(fmtShort(son))}</div>${izgara}
        <table class="dnt"><tr><th></th><th>Önceki 2 hafta</th><th>Deneme</th></tr>${sat("Çalışılan gün", a.gun, b.gun)}${sat("Süre", mins(a.sn) + " dk", mins(b.sn) + " dk")}${sat("Soru", a.n, b.n)}${sat("Doğru", yz(a), yz(b))}${sat("Ödev bitirdiği gün", od2(gunler(once)), od2(D))}</table>
        <div class="small" style="margin:8px 0">${yorum}${bosG.length && say < DN_HEDEF ? ` Hiç çalışılmayan günler: ${bosG.join(", ")}.` : ""}${od && say >= DN_HEDEF ? ` Sözünüz: ${esc(od)}.` : ""}</div>${bit}</div>`;
    }
    el.querySelector("#dnbit").onclick = async () => {
      if (!confirm(no > DN_GUN ? "Sonuç kartı kaldırılsın mı? Çalışma kayıtları silinmez." : "Deneme bitirilsin mi? Oğlunun ekranındaki kart da kalkar, çalışma kayıtları silinmez.")) return;
      try { await rest(`parent_notes?id=eq.${n.id}`, { method: "DELETE", prefer: "return=minimal" }); renderPDeneme(el); } catch (e) { toast(e.message, true); }
    };
  }
  // Türkçe yazılı paketi ve "Bunu biliyorum" ile geçilen konular
  async function renderPPaket(el) {
    const st = Object.fromEntries((await rest(`student_state?select=key,value&student_id=eq.${sid()}&key=in.(acik,biliyor,prova)`).catch(() => [])).map((x) => [x.key, x.value || {}]));
    if (!el?.isConnected) return;
    const P = (S.data.paketler || []).find((p) => p.sinif === S.student.grade && p.sinav >= today()), A = st.acik || {}, hafta = Date.now() - 7 * 864e5;
    const gecti = Object.entries(st.biliyor || {}).filter(([k, x]) => x?.ok && x.at > hafta && S.data.ready[k]);
    let h = "";
    if (P) {
      const g = P.gunler.map((x) => ({ ...x, bitti: x.q.every(([id]) => A[id] && !A[id].del), p: x.q.reduce((a, [id, n]) => a + (A[id] ? (+A[id].s / 2) * n : 0), 0), tam: x.q.reduce((a, [, n]) => a + n, 0) })), biten = g.filter((x) => x.bitti);
      h += `<div class="card"><b>${ic("graduation-cap")} ${esc(P.baslik)}</b><div class="small" style="margin:4px 0 8px">Yazılıya ${gunFark(P.sinav, today())} gün · ${biten.length} / ${g.length} çalışma tamam</div><div class="bar"><i style="width:${(biten.length / g.length) * 100}%"></i></div>
        ${biten.length ? `<div class="small" style="margin-top:8px">${biten.slice(-3).map((x) => `${x.no}. ${esc(x.baslik)}: ${Math.round(x.p)} / ${x.tam}`).join("<br>")}</div><div class="muted small">Puanları cevap anahtarına bakarak kendisi veriyor.</div>` : ""}</div>`;
    }
    const pv = Object.values(st.prova || {}).filter((x) => x?.d && !x.del && x.t >= today()).sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : a.no - b.no));
    if (pv.length) h += `<div class="card"><b>${ic("pencil")} Yazılı provaları</b>${pv.map((x) => `<div class="row small" style="margin-top:6px"><span class="grow">${esc(subjName(x.d))} · ${x.top > 1 ? `${x.no}. prova` : "kısa prova"}${x.n < x.s ? ` <span class="muted">(${x.n}/${x.s} soru)</span>` : ""}</span><span class="pill ${x.p >= 70 ? "ok" : x.p >= 50 ? "mid" : "bad"}">${x.p} / 100</span></div>`).join("")}<div class="muted small" style="margin-top:6px">Puanı cevap anahtarına bakarak kendisi veriyor.</div></div>`;
    if (gecti.length) h += `<div class="card small">${ic("check-check")} <b>Bunu biliyorum:</b> bu hafta ${gecti.length} konuyu 3 zor soruyla geçti (${gecti.map(([k]) => esc(S.data.ready[k].baslik)).join(", ")}).</div>`;
    el.innerHTML = h;
  }

  // ------------------------------------------------------------ okul yazılısı
  function editExam() {
    const subjects = S.data.curricula.filter((c) => c.grade === S.student.grade);
    const outs = (subj) => (subjects.find((c) => c.subject === subj)?.themes || []).map((th) => `<optgroup label="${esc(th.name)}">${th.outcomes.map((o) =>
      `<option value="${o.code}">${S.data.ready[o.code] ? "✓ " : ""}${esc(o.code)} ${esc(o.title)}</option>`).join("")}</optgroup>`).join("");
    $sheet.innerHTML = `<div class="sheet-bg"></div><div class="sheet-body">
      <div class="row"><h2 class="grow">Okul yazılısı ekle</h2><button class="icon" data-x>${ic("x")}</button></div>
      <form id="xf">
        <div class="grid2"><label>Tarih<input type="date" name="d" value="${ymd(addDays(new Date(), 7))}" required></label>
          <label>Ders<select name="s">${subjects.map((c) => `<option value="${c.subject}">${esc(c.subject_name)}</option>`).join("")}</select></label></div>
        <label>Başlık<input name="t" maxlength="120" placeholder="ör. Matematik 1. yazılı" required></label>
        <label>Yazılı konuları (birden çok seçebilirsin)<select name="o" multiple size="8">${outs(subjects[0]?.subject)}</select></label>
        <label class="sw"><input type="checkbox" name="plan" checked> Yazılıdan önceki günlere tekrar + test programı kur</label>
        <p class="err" id="xe"></p>
        <div class="row gap"><span class="grow"></span><button class="btn primary">Kaydet</button></div>
      </form></div>`;
    $sheet.className = "sheet";
    const close = () => ($sheet.className = "sheet hidden");
    $sheet.querySelector(".sheet-bg").onclick = close; $sheet.querySelector("[data-x]").onclick = close;
    const f = $sheet.querySelector("#xf");
    f.s.onchange = () => (f.o.innerHTML = outs(f.s.value));
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      const codes = [...f.o.selectedOptions].map((o) => o.value);
      try {
        await rest("school_exams", { method: "POST", prefer: "return=minimal", body: { student_id: sid(), exam_date: f.d.value, subject: f.s.value,
          title: f.t.value.trim(), outcome_codes: codes, created_by: S.me.id } });
        let n = 0;
        if (f.plan.checked && codes.length) {
          // Yazılıdan önceki 1..5. günlere dağıt: her konu için tekrar (içerik hazırsa test de)
          const examDay = parseYmd(f.d.value);
          const rows = [];
          codes.forEach((code, i) => {
            const day = addDays(examDay, -1 - (i % 5));
            if (day < parseYmd(today())) return;
            const r = S.data.ready[code];
            rows.push({ due_date: ymd(day), kind: "tekrar", outcome_code: code, duration_min: 20, question_count: null });
            if (r) rows.push({ due_date: ymd(day), kind: "test", outcome_code: code, duration_min: 15, question_count: Math.min(10, r.soru) });
          });
          for (const r of rows) {
            const planId = await ensurePlan(r.due_date);
            await rest("tasks", { method: "POST", prefer: "return=minimal", body: { ...r, plan_id: planId, student_id: sid(), subject: f.s.value,
              slot_order: 70, note: `Yazılıya hazırlık: ${f.t.value.trim()}`, created_by: S.me.id } });
            n++;
          }
        }
        close(); toast(n ? `Yazılı ve ${n} hazırlık görevi eklendi` : "Yazılı eklendi"); render();
      } catch (e) { $sheet.querySelector("#xe").textContent = e.message; }
    };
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
      <div class="row"><h2 class="grow">${isNew ? "Görev ekle" : "Görevi düzenle"}</h2><button class="icon" data-x>${ic("x")}</button></div>
      ${!isNew && t.p ? `<div class="card small">Durum: <b>${STATUS[t.p.status]}</b> · ${mins(t.p.spent_sec)} dk${t.p.finished_at ? ` · bitiş ${esc(ago(t.p.finished_at))}` : ""}</div>` : ""}
      <form id="tf">
        <label>Gün<input type="date" name="due_date" value="${t.due_date}" required></label>
        <label>Tür<select name="kind">${Object.entries(KIND).map(([k, l]) => `<option value="${k}" ${k === t.kind ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        <label>Ders<select name="subject">${subjects.map((c) => `<option value="${c.subject}" ${c.subject === t.subject ? "selected" : ""}>${esc(c.subject_name)}</option>`).join("")}</select></label>
        <label>Konu (✓ işaretli olanların içeriği hazır)<select name="outcome_code">${optOutcomes(t.subject)}</select></label>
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
        close(); toast("Kaydedildi · telefonda uygulama açılınca güncellenir"); render();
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
    const [att, tasks, sess, dens] = await Promise.all([
      attemptsSince(since.toISOString()),
      tasksBetween(ymd(since), today()),
      rest(`study_sessions?select=started_at,ended_at&student_id=eq.${sid()}&started_at=gte.${since.toISOString()}&limit=2000`),
      rest(`deneme_results?select=taken_at,total_q,net,nets&student_id=eq.${sid()}&order=taken_at&limit=50`).catch(() => []),
    ]);
    const [foc, rdl] = await Promise.all([
      rest(`focus_sessions?select=minutes,completed,interruptions&student_id=eq.${sid()}&started_at=gte.${since.toISOString()}&limit=2000`).catch(() => []),
      rest(`reading_log?select=pages,minutes&student_id=eq.${sid()}&read_on=gte.${ymd(since)}&limit=2000`).catch(() => []),
    ]);
    const stRows = await rest(`student_state?select=key,value&student_id=eq.${sid()}`).catch(() => []);
    const mm = masteryMap((await outcomeStats()).all);
    const stv = Object.fromEntries(stRows.map((r) => [r.key, r.value || {}]));
    const cards = Object.values(stv.cards || {}).filter((x) => !x.del);
    const cLearned = cards.filter((x) => x.b > 5).length, cDue = cards.filter((x) => x.d && x.d <= today()).length;
    const ETAG = { islem: "İşlem hatası", kavram: "Kavram eksiği", dikkat: "Dikkatsizlik", anlama: "Soruyu anlamama" };
    const tags = {}; for (const x of Object.values(stv.etags || {})) if (x.t && ETAG[x.t]) tags[x.t] = (tags[x.t] || 0) + 1;
    const hinted = att.filter((a) => a.correct && a.hint_used > 0).length;
    const intr = foc.reduce((a, f) => a + (f.interruptions || 0), 0);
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
      <div class="printhead"><h1>${esc(S.student.display_name)} · ${S.student.grade}. sınıf</h1><div class="muted">ClasssRoom raporu · ${esc(fmtShort(ymd(since)))} – ${esc(fmtShort(today()))}</div></div>
      <div class="row noprint" style="gap:8px"><div class="seg wide grow">${[7, 30, 90].map((n) => `<button data-rd="${n}" class="${S.reportDays === n ? "on" : ""}">${n} gün</button>`).join("")}</div>
        <button class="btn" id="pdf" title="Yazdır / PDF olarak kaydet">${ic("printer")} PDF</button></div>
      <button class="btn wide noprint" data-tv="analiz" style="margin-bottom:10px">${ic("search-check")} Yanlış analizi: tekrarlayan yanlışlar ve kavram yanılgıları</button>
      <button class="btn wide noprint" data-tv="aylik" style="margin-bottom:10px">${ic("calendar-days")} Aylık karşılaştırma: bu ay – geçen ay – son 6 ay</button>
      <div class="grid2">
        <div class="card stat"><div class="muted small">Çalışma</div><div class="big">${totalMin} dk</div><div class="muted small">günde ort. ${Math.round(totalMin / S.reportDays)} dk</div></div>
        <div class="card stat"><div class="muted small">Görev</div><div class="big">${doneT} / ${pastT}</div><div class="muted small">tamamlandı</div></div>
        <div class="card stat"><div class="muted small">Çözülen soru</div><div class="big">${att.length}</div></div>
        <div class="card stat"><div class="muted small">Başarı</div><div class="big">%${att.length ? Math.round((ok / att.length) * 100) : 0}</div></div>
        <div class="card stat"><div class="muted small">Odak modu</div><div class="big">${foc.filter((f) => f.completed).length} tur</div><div class="muted small">${foc.reduce((a, f) => a + f.minutes, 0)} dk · ${intr} kesinti</div></div>
        <div class="card stat"><div class="muted small">Kavram kartları</div><div class="big">${cLearned}</div><div class="muted small">öğrenildi · ${cards.length - cLearned} tekrarda · bugün ${cDue}</div></div>
        <div class="card stat"><div class="muted small">İpucuyla doğru</div><div class="big">${hinted}</div><div class="muted small">${ok ? `doğruların %${Math.round((hinted / ok) * 100)}'i` : "—"}</div></div>
        <div class="card stat"><div class="muted small">Okuma</div><div class="big">${rdl.reduce((a, r) => a + r.pages, 0)} sf</div><div class="muted small">${rdl.reduce((a, r) => a + r.minutes, 0)} dk</div></div>
      </div>
      <h2>Günlük çalışma (dk)</h2>
      <div class="card"><div class="bars ${S.reportDays > 14 ? "dense" : ""}">${days.map((d) => `<div class="bcol" title="${d}: ${mins(perDay[d])} dk"><i style="height:${((perDay[d] || 0) / maxSec) * 100}%"></i>${S.reportDays <= 14 ? `<span>${DAYS[(parseYmd(d).getDay() + 6) % 7]}</span>` : ""}</div>`).join("")}</div>
        <p class="muted small">Oturumlar 15 dakikada bir gönderilir; bugünkü değer birazdan güncellenir.</p></div>
      <h2>Ders bazında başarı</h2>
      <div class="card stack">${Object.keys(bySubj).length ? Object.entries(bySubj).map(([s, x]) => {
        const p = Math.round((x.ok / x.n) * 100);
        return `<div><div class="row"><b class="grow">${esc(subjName(s))}</b><span class="small">${x.ok}/${x.n} · %${p}</span></div><div class="bar"><i class="${p >= 70 ? "ok" : p >= 50 ? "mid" : "bad"}" style="width:${p}%"></i></div></div>`;
      }).join("") : `<span class="muted">Bu dönemde soru çözülmemiş.</span>`}</div>
      ${Object.keys(tags).length ? `<h2>${ic("search")} Yanlışların nedeni (öğrencinin işaretlediği)</h2><div class="card stack">${Object.entries(ETAG).filter(([k]) => tags[k]).map(([k, l]) => {
        const tot = Object.values(tags).reduce((a, b) => a + b, 0), p = Math.round((tags[k] / tot) * 100);
        return `<div><div class="row small"><span class="grow">${esc(l)}</span><b>${tags[k]}</b></div><div class="bar"><i class="mid" style="width:${p}%"></i></div></div>`; }).join("")}</div>` : ""}
      ${dens.length ? `<h2>${ic("clipboard-pen-line")} Deneme netleri</h2><div class="card">
        <div class="bars">${dens.map((d) => { const pct = Math.max(0, (d.net / d.total_q) * 100);
          return `<div class="bcol" title="${esc(fmtShort(d.taken_at.slice(0, 10)))}: ${d.net} net / ${d.total_q} soru"><i class="${pct >= 70 ? "ok" : pct >= 50 ? "mid" : "bad"}" style="height:${pct}%"></i><span>${(+d.net).toFixed(1)}</span></div>`; }).join("")}</div>
        <p class="muted small">Sütun = net / soru sayısı. Son deneme: ${Object.entries(dens.at(-1).nets || {}).map(([k, x]) => `${esc(subjName(k))} ${x.net}`).join(" · ")}</p></div>` : ""}
      <h2>${ic("map")} Hâkimiyet haritası</h2>
      <div class="card"><div class="mmap">${S.data.curricula.filter((c) => c.grade === S.student.grade).map((c) => {
        const ks = c.themes.flatMap((t) => t.outcomes.map((o) => o.code)).filter((k) => S.data.ready[k]);
        return ks.length ? `<div class="mrow"><span class="mname">${esc(c.subject_name)}</span><span class="mcells">${ks.map((k) => `<i class="mc ${mcls(mm[k])}" title="${esc(outcome(k)?.title || k)}: ${mm[k] == null ? "çalışılmadı" : "%" + mm[k]}"></i>`).join("")}</span></div>` : ""; }).join("")}</div>
        <div class="row small muted" style="gap:12px;margin-top:8px;flex-wrap:wrap"><span><i class="mc hi"></i> %80+</span><span><i class="mc mid"></i> %50–79</span><span><i class="mc lo"></i> %50 altı</span><span><i class="mc none"></i> çalışılmadı</span></div>
        <p class="muted small">Konunun son 10 cevabına göre (en güncel durum, seçili dönemden bağımsız).</p></div>
      ${weak.length ? `<h2>${ic("triangle-alert")} Zayıf konular</h2><div class="stack">${weak.map((o) => outRow(o, true)).join("")}</div>` : ""}
      <h2>Konu bazında</h2>
      <div class="stack">${outs.map((o) => outRow(o)).join("") || `<div class="card muted">Veri yok.</div>`}</div>`;
    v.querySelectorAll("[data-rd]").forEach((b) => (b.onclick = () => { S.reportDays = +b.dataset.rd; viewRapor(v); }));
    v.querySelector("#pdf").onclick = () => { document.title = `${S.student.display_name} rapor ${today()}`; window.print(); setTimeout(() => (document.title = "ClasssRoom Ebeveyn"), 1000); };
    v.querySelectorAll("[data-assign]").forEach((b) => (b.onclick = () => {
      const o = outcome(b.dataset.assign);
      editTask({ due_date: ymd(addDays(new Date(), 1)), kind: "tekrar", subject: o.subject, outcome_code: b.dataset.assign, duration_min: 25, note: "Zayıf konu tekrarı" });
    }));
  }
  function outRow(o, weak) {
    const x = outcome(o.k);
    return `<div class="card row ${weak ? "warn" : ""}"><div class="grow"><b>${esc(x?.title || o.k)}</b><div class="muted small">${esc(subjName(x?.subject))} · ${esc(o.k)}${o.empty ? ` · ${o.empty} boş` : ""}</div></div>
      <span class="pill ${o.pct >= 70 ? "ok" : o.pct >= 50 ? "mid" : "bad"}">${o.ok}/${o.n}</span>${weak ? `<button class="icon sm" data-assign="${o.k}" title="Tekrar görevi ver">${ic("plus")}</button>` : ""}</div>`;
  }

  // ------------------------------------------------------------ DERSLER: içerik + öğrencinin durumu
  // İçerik paketi ve biçimlendirici öğrenci telefon sürümünden (aynı alan adı) yüklenir.
  const STU = "/ogrenci/";
  function loadAsset(src, css) {
    return new Promise((ok, bad) => {
      if (document.querySelector(`[data-src="${src}"]`)) return ok();
      const el = css ? Object.assign(document.createElement("link"), { rel: "stylesheet", href: src }) : Object.assign(document.createElement("script"), { src });
      el.dataset.src = src; el.onload = ok; el.onerror = () => bad(new Error("yüklenemedi: " + src));
      document.head.appendChild(el);
    });
  }
  async function loadLessons() {
    if (S.lessons) return S.lessons;
    await loadAsset(STU + "vendor/katex/katex.min.css", true);
    for (const f of ["vendor/marked.min.js", "vendor/purify.min.js", "vendor/katex/katex.min.js", "render.js"]) await loadAsset(STU + f);
    const b = await (await fetch(STU + "data/content.bundle.json", { cache: "no-cache" })).json();
    S.lessons = b.lessons; S.setler = b.setler || []; S.yanilgiKat = b.yanilgi_kategorileri || {};
    return S.lessons;
  }
  async function outcomeStats() {
    if (S.oStats && Date.now() - S.oStats.at < 60_000) return S.oStats;
    const att = await rest(`attempts?select=outcome_code,correct,answered_at&student_id=eq.${sid()}&order=answered_at.desc&limit=5000`);
    const by = {};
    for (const a of att) {
      const x = (by[a.outcome_code] ||= { ok: 0, n: 0, last: a.answered_at });
      x.n++; if (a.correct) x.ok++;
    }
    S.oStats = { at: Date.now(), by, recent: att.slice(0, 200), all: att };
    return S.oStats;
  }
  const md = (t) => (window.Render ? Render.md(t) : esc(t));
  const mdi = (t) => (window.Render ? Render.md(t, { inline: true }) : esc(t));

  // ------------------------------------------------------------ KÂĞIT TEST: yazdır, kâğıtta çözsün, şıkları telefonundan girsin
  // Test bilgisi nota eklenir: "#KT:MAT:7.4.2=3,z1;7.4.3=2" (düz sayı: konu testi, z: zor, g: görselli soru)
  const ktKisa = (id) => { const m = id.match(/^([A-ZÇĞİÖŞÜ]+)\.(.+?)-(?:([GZ])-)?S(\d+)$/); return m && { on: m[1], konu: m[2], no: (m[3] || "").toLowerCase() + +m[4] }; };
  function ktKod(qs) {
    const g = new Map(); let on = "";
    for (const q of qs) { const k = ktKisa(q.id); on = k.on; g.set(k.konu, [...(g.get(k.konu) || []), k.no]); }
    return `#KT:${on}:${[...g].map(([k, n]) => `${k}=${n.join(",")}`).join(";")}`;
  }
  function ktSec(kodlar, n, zor) {
    const L = S.lessons, kar = (a) => a.map((x) => [Math.random(), x]).sort((x, y) => x[0] - y[0]).map((x) => x[1]), z = [2, 1, 2, 3, 2, 3], sec = new Map(kodlar.map((k) => [k, []]));
    const hv = kodlar.map((k) => [k, kar([...L[k].sorular, ...(zor ? L[k].zor || [] : [])])]); let i = 0;
    while (i < n && hv.some(([, a]) => a.length)) for (const [k, a] of kar(hv)) {
      if (i >= n || !a.length) continue;
      const j = a.findIndex((q) => q.zorluk === z[i % z.length]); sec.get(k).push(...a.splice(j < 0 ? 0 : j, 1)); i++;
    }
    return [...sec.values()].flatMap((a) => a.sort((x, y) => x.zorluk - y.zorluk));  // konu sırası korunur
  }
  async function kagitTest(ders) {
    await loadLessons();
    const g = S.dGrade || S.student.grade, C = S.data.curricula.filter((c) => c.grade === g), t0 = today();
    let sub = ders || C[0].subject;
    const ciz = () => {
      const c = C.find((x) => x.subject === sub), hepsi = c.themes.flatMap((t) => t.outcomes).filter((o) => S.lessons[o.code]);
      const pl = S.data.plans.find((p) => p.grade === g && p.subject === sub), isl = new Set((pl?.weeks || []).filter((w) => w.start && w.start <= t0).flatMap((w) => w.codes));
      const son = new Set(yaziliKonu(sub, t0)), secili = g === S.student.grade && son.size ? son : new Set(hepsi.slice(0, 3).map((o) => o.code));
      $sheet.innerHTML = `<div class="sheet-bg"></div><div class="sheet-body">
        <div class="row"><h2 class="grow">${ic("printer")} Kâğıt test</h2><button class="icon" data-x>${ic("x")}</button></div>
        <p class="muted small">Testi yazdır, kâğıtta çözsün. Bitince şıkları telefonundan işaretler; sonuç, yanlış defteri ve puan yine çalışır.</p>
        <form id="kf"><label>Ders<select name="ders">${C.map((x) => `<option value="${x.subject}" ${x.subject === sub ? "selected" : ""}>${esc(x.subject_name)}</option>`).join("")}</select></label>
          <div class="grid2"><label>Soru sayısı<select name="n"><option>10</option><option selected>15</option><option>20</option></select></label>
            <label>Zorluk<select name="zor"><option value="1">Zor ve görselli de olsun</option><option value="">Yalnız konu testi soruları</option></select></label></div>
          <b class="small">Konular (en çok 10)</b>
          <div class="ktk">${hepsi.map((o) => `<label class="sw"><input type="checkbox" name="k" value="${o.code}" ${secili.has(o.code) ? "checked" : ""}> <span class="grow small">${esc(S.lessons[o.code].baslik)}${isl.size && !isl.has(o.code) ? ` <span class="muted">· işlenmedi</span>` : ""}</span></label>`).join("")}</div>
          <p class="err" id="ke"></p><button class="btn primary block">Testi hazırla</button></form></div>`;
      $sheet.className = "sheet";
      const close = () => ($sheet.className = "sheet hidden");
      $sheet.querySelector(".sheet-bg").onclick = close; $sheet.querySelector("[data-x]").onclick = close;
      const f = $sheet.querySelector("#kf"); f.ders.onchange = () => { sub = f.ders.value; ciz(); };
      f.onsubmit = (ev) => {
        ev.preventDefault();
        const ks = [...f.querySelectorAll("[name=k]:checked")].map((x) => x.value);
        if (!ks.length || ks.length > 10) return (f.querySelector("#ke").textContent = ks.length ? "En çok 10 konu seç." : "En az bir konu seç.");
        let qs = ktSec(ks, +f.n.value, !!f.zor.value); const baslik = `Kâğıt test: ${c.subject_name}, ${qs.length} soru. Çözünce şıklarını gir.`;
        for (let i = 0; i < 20 && (baslik + "\n" + ktKod(qs)).length > 300; i++) qs = ktSec(ks, +f.n.value, false);
        close(); ktGoster(qs, c.subject_name, baslik + "\n" + ktKod(qs));
      };
    };
    ciz();
  }
  // Öğretmen soru incelemesi: konu kodları bağlantıda taşınır; öğrenci bilgisi ve giriş yoktur (inceleme.html)
  async function ogretmeneGonder(ders) {
    await loadLessons();
    const g = S.dGrade || S.student.grade, C = S.data.curricula.filter((c) => c.grade === g); let sub = ders || C[0].subject;
    const ciz = () => {
      const c = C.find((x) => x.subject === sub), hepsi = c.themes.flatMap((t) => t.outcomes).filter((o) => S.lessons[o.code]);
      const yk = g === S.student.grade ? yaziliKonu(sub, today()) : [], secili = new Set((yk.length ? yk : hepsi.map((o) => o.code)).slice(-3));
      $sheet.innerHTML = `<div class="sheet-bg"></div><div class="sheet-body">
        <div class="row"><h2 class="grow">${ic("search-check")} Öğretmene inceletme</h2><button class="icon" data-x>${ic("x")}</button></div>
        <p class="muted small">Soruları yapay zekâ hazırladı. Öğretmen bağlantıyı açar, sorulara “Uygun” ya da “Sorunlu” der ve sonucu sana mesajla gönderir. Oğlunla ilgili hiçbir bilgi görmez.</p>
        <form id="of"><label>Ders<select name="ders">${C.map((x) => `<option value="${x.subject}" ${x.subject === sub ? "selected" : ""}>${esc(x.subject_name)}</option>`).join("")}</select></label>
          <b class="small">Konular (en çok 10)</b>
          <div class="ktk">${hepsi.map((o) => { const L = S.lessons[o.code]; return `<label class="sw"><input type="checkbox" name="k" value="${o.code}" data-n="${L.sorular.length + (L.zor || []).length}" ${secili.has(o.code) ? "checked" : ""}> <span class="grow small">${esc(L.baslik)}</span></label>`; }).join("")}</div>
          <p class="small" id="os"></p><div class="row" style="gap:8px"><button type="button" class="btn" id="ogor">Önce ben göreyim</button><button class="btn primary grow">Bağlantıyı gönder</button></div></form></div>`;
      $sheet.className = "sheet";
      const close = () => ($sheet.className = "sheet hidden"), f = $sheet.querySelector("#of"), sec = () => [...f.querySelectorAll("[name=k]:checked")];
      $sheet.querySelector(".sheet-bg").onclick = close; $sheet.querySelector("[data-x]").onclick = close;
      const say = () => { const k = sec(), n = k.reduce((a, x) => a + +x.dataset.n, 0); f.querySelector("#os").textContent = !k.length ? "En az bir konu seç." : k.length > 10 ? "En çok 10 konu seç." : `${n} soru, yaklaşık ${Math.max(5, Math.round((n * 0.75) / 5) * 5)} dakika.${n > 60 ? " Az konu seçersen bitirmesi kolaylaşır." : ""}`; return k.length > 0 && k.length <= 10; };
      f.ders.onchange = () => { sub = f.ders.value; ciz(); }; f.querySelector(".ktk").onchange = say; say();
      const ilk = sec()[0]; if (ilk) { const kt = f.querySelector(".ktk"); kt.scrollTop += ilk.getBoundingClientRect().top - kt.getBoundingClientRect().top - 12; }
      const url = () => new URL(`inceleme.html#k=${sec().map((x) => x.value).join(",")}`, location.href).href;
      f.querySelector("#ogor").onclick = () => { if (say()) window.open(url(), "_blank", "noopener"); };
      f.onsubmit = async (ev) => {
        ev.preventDefault(); if (!say()) return;
        const text = `Merhaba hocam, oğlumun evde çözdüğü ${c.subject_name} sorularına uygun olduğunuzda bakabilir misiniz? Her soruda Uygun ya da Sorunlu'ya dokunmanız yeter, giriş gerekmiyor.`, u = url();
        if (navigator.share) { try { await navigator.share({ text, url: u }); close(); return; } catch (e) { if (e.name === "AbortError") return; } }
        try { await navigator.clipboard.writeText(`${text}\n${u}`); toast("Mesaj kopyalandı, öğretmene yapıştır"); close(); } catch (_) { window.prompt("Bu mesajı kopyala:", `${text}\n${u}`); }
      };
    };
    ciz();
  }
  function ktGoster(qs, ders, not) {
    const o = document.createElement("div"); o.id = "kt";
    const tarih = new Date().toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" });
    const opt = (q) => { const e = Object.entries(q.secenekler), kisa = e.every(([, t]) => t.replace(/\\dfrac|[${}\\]/g, "").length <= 14); return `<div class="kto ${kisa ? "k2" : ""}">${e.map(([k, t]) => `<div><b>${k})</b> ${mdi(t)}</div>`).join("")}</div>`; };
    o.innerHTML = `<div class="ktbar"><button class="btn" id="ktx">${ic("x")} Kapat</button><span class="grow"></span><button class="btn" id="ktg">${ic("send")} Telefonuna gönder</button><button class="btn primary" id="kty">${ic("printer")} Yazdır</button></div>
      <div class="ktp"><header><div><b>${esc(ders)} testi</b><br><span>${tarih} · ${qs.length} soru · ${Math.round(qs.length * 1.7)} dakika</span></div><div>Ad: ______________________</div></header>
        <div class="ktf"><b>Optik form</b> <span>Bitince bu şıkları telefonundaki uygulamada işaretle: Deneme › Kâğıt testler</span>
          <div class="ktgr">${qs.map((_, i) => `<div><b>${i + 1}</b>${["A", "B", "C", "D"].map((h) => `<i>${h}</i>`).join("")}</div>`).join("")}</div></div>
        <div class="kts">${qs.map((q, i) => `<section><b class="kn">${i + 1}.</b>${q.baglam ? `<div class="ktb">${md(q.baglam)}</div>` : ""}<div class="ktq">${md(q.soru)}</div>${opt(q)}</section>`).join("")}</div>
        <div class="kta"><header><div><b>Cevap anahtarı</b> · ${esc(ders)}<br><span>Bu sayfa sende kalsın.</span></div></header>
          <div class="ktgr">${qs.map((q, i) => `<div><b>${i + 1}</b> ${q.dogru}</div>`).join("")}</div>
          <ol>${qs.map((q) => `<li>${mdi(q.cozum)}</li>`).join("")}</ol></div></div>`;
    document.body.appendChild(o); document.body.classList.add("ktacik");
    const kapat = () => { o.remove(); document.body.classList.remove("ktacik"); };
    let gitti = false;
    o.querySelector("#ktx").onclick = () => { if (gitti || confirm("Testi telefonuna göndermedin. Göndermezsen şıklarını giremez. Kapatılsın mı?")) kapat(); };
    o.querySelector("#kty").onclick = () => { const t = document.title; document.title = `${ders} testi ${today()}`; window.print(); setTimeout(() => (document.title = t), 1500); };
    o.querySelector("#ktg").onclick = async (ev) => {
      const b = ev.currentTarget; b.disabled = true;
      try { await rest("parent_notes", { method: "POST", prefer: "return=minimal", body: { student_id: sid(), author_id: S.me.id, body: not } }); gitti = true; b.innerHTML = `${ic("check")} Gönderildi`; toast("Test telefonuna gönderildi"); }
      catch (e) { b.disabled = false; toast(e.message, true); }
    };
  }
  async function viewDersler(v) {
    v.innerHTML = `<div class="muted center">İçerik yükleniyor…</div>`;
    const [L, st] = await Promise.all([loadLessons(), outcomeStats()]);
    if (S.dCode) return viewDers(v, L, st);
    const grades = [...new Set(S.data.curricula.map((c) => c.grade))].sort((a, b) => a - b);
    S.dGrade ||= S.student.grade;
    const own = S.dGrade === S.student.grade;
    const subjects = S.data.curricula.filter((c) => c.grade === S.dGrade);
    S.dSubj ||= outcome(st.recent[0]?.outcome_code)?.subject || subjects.find((x) => x.subject === "matematik")?.subject || subjects[0]?.subject;
    const c = subjects.find((x) => x.subject === S.dSubj) || subjects[0];
    const ws = ymd(monday(new Date()));
    const thisWeek = own ? schoolWeek(ws) : [];
    const nReady = (cc) => cc.themes.reduce((a, th) => a + th.outcomes.filter((o) => L[o.code]).length, 0);
    const nAll = (cc) => cc.themes.reduce((a, th) => a + th.outcomes.length, 0);
    // son çalıştığı konular
    const recent = []; const seen = new Set();
    for (const a of st.recent) { if (!seen.has(a.outcome_code)) { seen.add(a.outcome_code); recent.push(a); } if (recent.length >= 4) break; }
    const pct = (x) => Math.round((x.ok / x.n) * 100);
    v.innerHTML = `
      <div class="seg">${grades.map((g) => `<button data-grade="${g}" class="${g === S.dGrade ? "on" : ""}">${g}. sınıf</button>`).join("")}</div>
      ${own && recent.length ? `<div class="card"><b>${ic("graduation-cap")} Son çalıştığı konular</b>${recent.map((a) => { const o = outcome(a.outcome_code), x = st.by[a.outcome_code];
        return `<div class="row small" data-code="${a.outcome_code}" style="cursor:pointer;margin-top:6px"><span class="grow">${esc(o?.title || a.outcome_code)} <span class="muted">· ${esc(subjName(o?.subject))}</span></span><span class="muted">${esc(ago(a.answered_at))}</span><span class="pill ${pct(x) >= 70 ? "ok" : pct(x) >= 50 ? "mid" : "bad"}">${x.ok}/${x.n}</span></div>`; }).join("")}</div>` : ""}
      <button class="btn block" id="ktac" style="margin-bottom:10px">${ic("printer")} Kâğıt test hazırla</button>
      <button class="btn block" id="ogac" style="margin-bottom:10px">${ic("search-check")} Öğretmene soru inceletme</button>
      <div class="chips">${subjects.map((x) => `<button class="chip ${x.subject === c.subject ? "on" : ""}" data-subj="${x.subject}">${esc(x.subject_name)}</button>`).join("")}</div>
      <div class="muted small" style="margin:-4px 0 8px">${S.dGrade}. sınıf ${esc(c.subject_name)}: ${nAll(c)} konu · ${nReady(c)} konunun içeriği hazır</div>
      ${thisWeek.filter((w) => w.subject === c.subject).map((w) => `<div class="card small">${ic("pin")} Bu hafta okulda: <b>${esc(w.topics.join(", "))}</b></div>`).join("")}
      ${c.themes.map((th) => `<h2>${esc(th.name)}</h2><div class="stack">${th.outcomes.map((o) => {
        const ready = !!L[o.code], x = st.by[o.code];
        return `<div class="card row ${ready ? "" : "dim"}" ${ready ? `data-code="${o.code}" style="cursor:pointer"` : ""}>
          <div class="grow"><b>${esc(o.title)}</b><div class="muted small">${esc(o.code)}${o.week ? ` · ${o.week}. hafta` : ""}${ready ? ` · ${L[o.code].sorular.length} soru${L[o.code].kartlar ? ` · ${L[o.code].kartlar.length} kart` : ""}` : " · içerik hazırlanıyor"}</div></div>
          ${x ? `<span class="pill ${pct(x) >= 70 ? "ok" : pct(x) >= 50 ? "mid" : "bad"}">${x.ok}/${x.n}</span>` : ready ? `<span class="pill">çalışılmadı</span>` : ""}
          ${ready ? `<span class="muted">›</span>` : ""}</div>`; }).join("")}</div>`).join("")}`;
    v.querySelector("#ogac").onclick = () => ogretmeneGonder(c.subject).catch((x) => toast(x.message, true));
    v.querySelector("#ktac").onclick = () => kagitTest(c.subject).catch((x) => toast(x.message, true));
    v.querySelectorAll("[data-subj]").forEach((b) => (b.onclick = () => { S.dSubj = b.dataset.subj; viewDersler(v); }));
    v.querySelectorAll("[data-grade]").forEach((b) => (b.onclick = () => { S.dGrade = +b.dataset.grade; viewDersler(v); }));
    v.querySelectorAll("[data-code]").forEach((el) => (el.onclick = () => { S.dCode = el.dataset.code; S.dTab = "konu"; navPush(); viewDersler(v); window.scrollTo(0, 0); }));
  }

  // ------------------------------------------------------------ UYGULAMA KİLİDİ (PIN + parmak izi)
  const LOCK = "cr.parent.lock";
  const lockCfg = () => { try { return JSON.parse(localStorage.getItem(LOCK)) || null; } catch (_) { return null; } };
  const b64 = (u8) => btoa(String.fromCharCode(...new Uint8Array(u8))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
  async function pinHash(pin, salt, iter) {
    const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
    return b64(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: unb64(salt), iterations: iter }, k, 256));
  }
  async function setPin(pin) {
    const old = lockCfg() || {};
    const salt = b64(crypto.getRandomValues(new Uint8Array(16))), iter = 150000;
    localStorage.setItem(LOCK, JSON.stringify({ ...old, salt, iter, len: pin.length, hash: await pinHash(pin, salt, iter), after: old.after ?? 1 }));
    localStorage.removeItem("cr.parent.lockfail");
  }
  async function checkPin(pin) { const c = lockCfg(); return !!c && (await pinHash(pin, c.salt, c.iter)) === c.hash; }
  async function bioAvailable() {
    try { return !!window.PublicKeyCredential && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch (_) { return false; }
  }
  async function bioRegister() {
    const cred = await navigator.credentials.create({ publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)), rp: { name: "ClasssRoom Ebeveyn" },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: S.me.display_name, displayName: S.me.display_name },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "discouraged" }, timeout: 60000 } });
    const c = lockCfg(); c.cred = b64(cred.rawId); localStorage.setItem(LOCK, JSON.stringify(c));
  }
  async function bioVerify() {
    const c = lockCfg(); if (!c?.cred) return false;
    try {
      const r = await navigator.credentials.get({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: "public-key", id: unb64(c.cred) }], userVerification: "required", timeout: 60000 } });
      return !!r;
    } catch (_) { return false; }
  }
  function renderLock() {
    const c = lockCfg(); let pin = "";
    $app.innerHTML = `<div class="center"><div class="card login lockbox">
      <div class="lockic">${ic("lock")}</div><h1>Classs<span class="accent">Room</span></h1><p class="muted">Ebeveyn paneli kilitli</p>
      <div class="pindots">${Array.from({ length: c.len }, () => "<i></i>").join("")}</div>
      <p class="err" id="er"></p>
      <div class="pinpad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button data-k="${n}">${n}</button>`).join("")}
        <button data-k="bio" ${c.cred ? "" : "style='visibility:hidden'"} title="Parmak izi">${ic("fingerprint")}</button><button data-k="0">0</button><button data-k="del">${ic("delete")}</button></div>
      <p class="center-t"><button class="link small" id="forgot">PIN'i unuttum (çıkış yap)</button></p></div></div>`;
    const dots = [...$app.querySelectorAll(".pindots i")], er = $app.querySelector("#er");
    const paint = () => dots.forEach((d, i) => d.classList.toggle("on", i < pin.length));
    const unlock = () => { S.locked = false; acikYaz(); localStorage.removeItem("cr.parent.lockfail"); render(); };
    const tryBio = async () => { if (await bioVerify()) unlock(); };
    $app.querySelectorAll("[data-k]").forEach((b) => (b.onclick = async () => {
      const k = b.dataset.k;
      if (k === "bio") return tryBio();
      if (k === "del") pin = pin.slice(0, -1); else if (pin.length < c.len) pin += k;
      paint();
      if (pin.length === c.len) {
        if (await checkPin(pin)) return unlock();
        const f = +(localStorage.getItem("cr.parent.lockfail") || 0) + 1;
        localStorage.setItem("cr.parent.lockfail", f);
        pin = ""; paint();
        if (f >= 5) { localStorage.removeItem("cr.parent.lockfail"); S.locked = false; logout(); toast("5 kez yanlış PIN: oturum kapatıldı. Şifrenle yeniden giriş yap.", true); return; }
        er.textContent = `Yanlış PIN (${5 - f} hakkın kaldı)`;
      }
    }));
    $app.querySelector("#forgot").onclick = () => {
      if (!confirm("Oturum kapanacak; e-posta ve şifrenle yeniden girip yeni PIN belirlemen gerekecek. Devam?")) return;
      localStorage.removeItem(LOCK); S.locked = false; logout();
    };
    if (c.cred) setTimeout(tryBio, 300);
  }
  // Kilit yalnız uygulama açılırken sorulur; sayfa yenilenince sorulmaz. Damga bu sekmenin belleğindedir, uygulama kapanınca silinir.
  const ACIK = "cr.parent.acik";
  function acikYaz() { try { if (S.me && !S.locked) sessionStorage.setItem(ACIK, String(Date.now())); } catch (_) {} }
  function acikSil() { try { sessionStorage.removeItem(ACIK); } catch (_) {} }
  function maybeLock() {
    const c = lockCfg(); if (!S.session || !S.me || !c?.hash) return;
    let g = -1; try { g = Date.now() - +(sessionStorage.getItem(ACIK) || NaN); } catch (_) {}
    S.locked = !(g >= 0 && g < Math.max(30_000, (c.after ?? 1) * 60_000));
    if (S.locked) acikSil();
  }
  // ------------------------------------------------------------ GÖRÜNÜM: açık · koyu · telefona uy
  const TEMA = "cr.parent.tema", koyuMu = matchMedia("(prefers-color-scheme: dark)");
  const temaOku = () => { try { return localStorage.getItem(TEMA) || "oto"; } catch (_) { return "oto"; } };
  function temaUygula() {
    const t = temaOku(), k = t === "koyu" || (t === "oto" && koyuMu.matches);
    if (k) document.documentElement.dataset.theme = "koyu"; else delete document.documentElement.dataset.theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", k ? "#15171c" : "#2563eb");
    const b = document.getElementById("tm"); if (b) { b.innerHTML = ic(k ? "sun" : "moon"); b.title = b.ariaLabel = k ? "Açık tema" : "Koyu tema"; }
    document.querySelectorAll("[data-tema]").forEach((x) => { x.classList.toggle("on", x.dataset.tema === t); x.setAttribute("aria-pressed", x.dataset.tema === t); });
  }
  function temaYaz(t) { try { localStorage.setItem(TEMA, t); } catch (_) {} temaUygula(); }
  koyuMu.addEventListener?.("change", temaUygula);

  // ------------------------------------------------------------ CİHAZ KİMLİĞİ
  function deviceLabel() {
    const ua = navigator.userAgent;
    const os = /Windows/.test(ua) ? "Windows bilgisayar" : /Android/.test(ua) ? "Android telefon" : /iPhone|iPad/.test(ua) ? "iPhone/iPad" : /Mac OS/.test(ua) ? "Mac" : "Cihaz";
    const br = /Edg/.test(ua) ? "Edge" : /SamsungBrowser/.test(ua) ? "Samsung İnternet" : /Firefox/.test(ua) ? "Firefox" : /Chrome/.test(ua) ? "Chrome" : "tarayıcı";
    const app = matchMedia("(display-mode: standalone)").matches ? " (uygulama)" : "";
    return `${os} · ${br}${app} · ${screen.width}×${screen.height}`;
  }
  function deviceId() {
    let d = localStorage.getItem("cr.parent.device");
    if (!d) { d = [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, "0")).join(""); localStorage.setItem("cr.parent.device", d); }
    return d;
  }
  function registerDevice() {
    rest("rpc/register_device", { method: "POST", body: { p_device: deviceId(), p_label: deviceLabel() } }).catch(() => {});
  }

  // ------------------------------------------------------------ GÜVENLİK KARTI (Kontrol sekmesi)
  const TBL = { controls: "Kontrol ayarları", tasks: "Görev", reward_items: "Ödül", school_grades: "Okul notu" };
  const FIELD = { daily_limit_min: "günlük süre", allowed_from: "başlangıç saati", allowed_until: "bitiş saati", allow_free_study: "serbest çalışma",
    show_answers: "çözümleri göster", auto_review: "otomatik tekrar", reward_goal_tasks: "ödül hedefi", reward_text: "ödül", reminder_on: "hatırlatma",
    reminder_time: "hatırlatma saati", focus_min: "odak süresi", break_min: "mola", vacation_from: "tatil başlangıcı", vacation_until: "tatil bitişi",
    vacation_limit_min: "tatil süresi", weekly_mini: "cuma denemesi", due_date: "gün", kind: "tür", outcome_code: "konu", duration_min: "süre",
    question_count: "soru sayısı", note: "not", subject: "ders", title: "ad", cost: "puan", active: "aktif", score: "puan", term: "dönem" };
  function auditText(a) {
    const what = TBL[a.tbl] || a.tbl, ch = a.changes || {};
    if (a.op === "update") {
      const parts = Object.entries(ch).slice(0, 4).map(([k, [o, n]]) => `${FIELD[k] || k}: ${fmtVal(o)} → ${fmtVal(n)}`);
      return `${what} değiştirildi — ${parts.join(", ")}${Object.keys(ch).length > 4 ? "…" : ""}`;
    }
    const verb = a.op === "insert" ? "eklendi" : "silindi";
    if (a.tbl === "tasks") return `${what} ${verb}: ${ch.due_date ? fmtShort(ch.due_date) : ""} ${KIND[ch.kind] || ""} ${ch.outcome_code || ch.subject || ""}`;
    if (a.tbl === "reward_items") return `${what} ${verb}: ${ch.title || ""} (${ch.cost || "?"} puan)`;
    if (a.tbl === "school_grades") return `${what} ${verb}${ch.score != null ? ": " + ch.score : ""}`;
    return `${what} ${verb}`;
  }
  const fmtVal = (v) => v === null || v === undefined || v === "" ? "—" : v === true ? "açık" : v === false ? "kapalı" : typeof v === "string" && /^\d\d:\d\d:\d\d$/.test(v) ? v.slice(0, 5) : String(v);
  // ------------------------------------------------------------ HATA KAYDI (Faz F-44)
  const errSeen = new Set();
  async function logError(message, detail) {
    try {
      const msg = String(message || "hata").slice(0, 500);
      if (!S.session || errSeen.has(msg) || errSeen.size >= 10) return;
      errSeen.add(msg);
      await rest("client_errors", { method: "POST", prefer: "return=minimal", body: [{ app: "ebeveyn", message: msg, detail: String(detail || "").slice(0, 4000) || null,
        url: location.hash.slice(0, 300) || null, ua: navigator.userAgent.slice(0, 300), version: null }] });
    } catch (_) {}
  }
  addEventListener("error", (e) => logError(e.message, `${e.filename || ""}:${e.lineno || ""}\n${e.error?.stack || ""}`));
  addEventListener("unhandledrejection", (e) => logError("Promise: " + (e.reason?.message || e.reason), e.reason?.stack || ""));
  async function renderErrLog(box) {
    const rows = await rest("client_errors?select=id,user_id,app,message,detail,url,ua,created_at&order=created_at.desc&limit=30").catch(() => null);
    if (!rows || !box.isConnected) { box.innerHTML = ""; return; }
    box.innerHTML = `<details class="card"><summary><b>${ic("bug")} Uygulama hata kaydı</b> <span class="muted small">${rows.length ? rows.length + " kayıt" : "hata yok"}</span></summary>
      ${rows.length ? `<p class="muted small">Telefondaki uygulamalarda oluşan hatalar. Sorun bildirirken bu listeyi paylaşabilirsin.</p>
      ${rows.map((r) => `<div class="small" style="margin-top:8px;border-top:1px solid var(--line);padding-top:6px"><b>${r.app === "ogrenci" ? "Öğrenci" : "Ebeveyn"}</b> · ${esc(ago(r.created_at))}${r.url ? ` · ${esc(r.url)}` : ""}<br>${esc(r.message)}
        ${r.detail ? `<details><summary class="muted">ayrıntı</summary><pre class="errpre">${esc(r.detail)}</pre></details>` : ""}</div>`).join("")}
      <button class="btn sm" id="errclr" style="margin-top:10px">Kaydı temizle</button>` : ""}</details>`;
    const c = box.querySelector("#errclr");
    if (c) c.onclick = async () => { if (!confirm("Hata kaydı silinsin mi?")) return; await rest("client_errors?id=gt.0", { method: "DELETE" }).catch((e) => toast(e.message, true)); renderErrLog(box); };
  }

  async function renderSecurity(box) {
    const [people, devs, evs, aud] = await Promise.all([
      rest(`profiles?select=id,role,display_name`),
      rest(`app_devices?select=user_id,device_id,label,first_seen,last_seen&order=last_seen.desc`).catch(() => []),
      rest(`security_events?select=at,kind,detail&order=at.desc&limit=10`).catch(() => []),
      rest(`audit_log?select=at,actor,actor_role,tbl,op,changes&student_id=eq.${sid()}&order=at.desc&limit=30`).catch(() => [])]);
    const nm = (id) => people.find((p) => p.id === id)?.display_name || "?";
    const c = lockCfg(), bio = await bioAvailable();
    box.innerHTML = `
      <div><b>${ic("lock")} Uygulama kilidi</b>
        <div class="muted small">${c?.hash ? `Açık · ${c.len} haneli PIN${c.cred ? " + parmak izi" : ""} · ${c.after === 0 ? "her açılışta" : `${c.after} dk arka planda kalınca`} kilitlenir` : "Kapalı. Telefon başkasının eline geçerse panel açık kalır."}</div>
        <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px">
          <button class="btn sm ${c?.hash ? "" : "primary"}" id="lpin">${c?.hash ? "PIN'i değiştir" : "PIN belirle"}</button>
          ${c?.hash && bio && !c.cred ? `<button class="btn sm" id="lbio">${ic("fingerprint")} Parmak izi ekle</button>` : ""}
          ${c?.cred ? `<button class="btn sm" id="lbioff">Parmak izini kaldır</button>` : ""}
          ${c?.hash ? `<select id="lafter" class="sm">${[[0, "Her açılışta"], [1, "1 dk sonra"], [5, "5 dk sonra"], [15, "15 dk sonra"]].map(([m, t]) => `<option value="${m}" ${c.after === m ? "selected" : ""}>${t}</option>`).join("")}</select>
            <button class="btn sm danger" id="loff">Kilidi kapat</button>` : ""}</div></div>
      <hr>
      <div><b>${ic("smartphone")} Ebeveyn panelinin açık olduğu cihazlar</b>
        ${devs.map((d) => `<div class="row small" style="margin-top:6px"><span class="grow">${esc(d.label || "Cihaz")}${d.device_id === deviceId() ? ` <span class="pill ok">bu cihaz</span>` : ""}<br>
          <span class="muted">${esc(nm(d.user_id))} · ilk ${esc(ago(d.first_seen))} · son ${esc(ago(d.last_seen))}</span></span></div>`).join("") || `<div class="muted small">Henüz kayıt yok.</div>`}
        <p class="muted small">Tanımadığın bir cihaz görürsen ya da "yeni cihazdan giriş" bildirimi gelirse: önce <b>Tüm cihazlardan çıkış</b>, sonra <b>Şifre değiştir</b>.</p>
        <div class="row" style="gap:6px;flex-wrap:wrap"><button class="btn sm danger" id="glo">Tüm cihazlardan çıkış</button><button class="btn sm" id="pw">Şifre değiştir</button></div></div>
      ${evs.length ? `<hr><div><b>${ic("shield-alert")} Güvenlik olayları</b>${evs.map((e) => `<div class="small" style="margin-top:6px"><b>${e.kind === "yeni_cihaz" ? "Yeni cihazdan giriş" : "Öğrenci hesabından değişiklik"}</b> · <span class="muted">${esc(ago(e.at))}</span><br>
        <span class="muted">${esc(e.detail?.name || "")}${e.detail?.role === "parent" ? " (ebeveyn)" : e.detail?.role === "student" ? " (öğrenci)" : ""} ${esc(e.detail?.label || e.detail?.tbl || (e.detail?.ua || "").slice(0, 60))}</span></div>`).join("")}</div>` : ""}
      <hr>
      <details><summary><b>${ic("history")} Son değişiklikler (${aud.length})</b></summary>
        ${aud.map((a) => `<div class="small" style="margin-top:6px"><span class="${a.actor_role === "student" ? "badtext" : ""}"><b>${esc(a.actor ? nm(a.actor) : "Sistem (otomatik)")}</b></span> · <span class="muted">${esc(ago(a.at))}</span><br>${esc(auditText(a))}</div>`).join("") || `<div class="muted small">Kayıt yok.</div>`}
      </details>`;
    const q = (s) => box.querySelector(s);
    q("#lpin").onclick = () => pinSheet(() => renderSecurity(box));
    if (q("#lbio")) q("#lbio").onclick = async () => { try { await bioRegister(); toast("Parmak izi eklendi"); } catch (e) { toast("Parmak izi eklenemedi: " + (e.message || e.name), true); } renderSecurity(box); };
    if (q("#lbioff")) q("#lbioff").onclick = () => { const x = lockCfg(); delete x.cred; localStorage.setItem(LOCK, JSON.stringify(x)); renderSecurity(box); };
    if (q("#lafter")) q("#lafter").onchange = (e) => { const x = lockCfg(); x.after = +e.target.value; localStorage.setItem(LOCK, JSON.stringify(x)); toast("Kaydedildi"); };
    if (q("#loff")) q("#loff").onclick = async () => {
      const p = prompt("Kilidi kapatmak için mevcut PIN:"); if (p === null) return;
      if (!(await checkPin(p))) return toast("PIN yanlış", true);
      localStorage.removeItem(LOCK); toast("Kilit kapatıldı"); renderSecurity(box);
    };
    q("#glo").onclick = async () => {
      if (!confirm("Senin hesabın bu cihaz dahil TÜM cihazlarda kapanacak. Sonra şifrenle yeniden girmen gerekir. Devam?")) return;
      try { await fetch(`${CFG.url}/auth/v1/logout?scope=global`, { method: "POST", headers: { apikey: CFG.anonKey, Authorization: `Bearer ${await token()}` } }); } catch (_) {}
      logout(); toast("Tüm cihazlardan çıkış yapıldı. Şimdi şifreni değiştirmeni öneririm.");
    };
    q("#pw").onclick = () => passwordSheet();
  }
  function pinSheet(done) {
    $sheet.innerHTML = `<div class="sheet-bg"></div><div class="sheet-body">
      <div class="row"><h2 class="grow">PIN belirle</h2><button class="icon" data-x>${ic("x")}</button></div>
      <form id="pf" class="stack">
        <label>Yeni PIN (4–6 rakam)<input name="a" type="password" inputmode="numeric" pattern="[0-9]{4,6}" minlength="4" maxlength="6" autocomplete="off" required></label>
        <label>Tekrar<input name="b" type="password" inputmode="numeric" pattern="[0-9]{4,6}" minlength="4" maxlength="6" autocomplete="off" required></label>
        <p class="muted small">Oğlunun bilmediği, doğum tarihi gibi tahmin edilemeyen bir PIN seç. PIN bu telefonda saklanır; diğer ebeveyn kendi telefonunda ayrı belirler.</p>
        <p class="err" id="per"></p><button class="btn primary">Kaydet</button></form></div>`;
    $sheet.classList.remove("hidden");
    const close = () => $sheet.classList.add("hidden");
    $sheet.querySelector(".sheet-bg").onclick = close; $sheet.querySelector("[data-x]").onclick = close;
    $sheet.querySelector("#pf").onsubmit = async (ev) => {
      ev.preventDefault(); const f = ev.target;
      if (f.a.value !== f.b.value) { $sheet.querySelector("#per").textContent = "PIN'ler aynı değil."; return; }
      if (/^(\d)\1+$/.test(f.a.value) || "0123456789".includes(f.a.value) || "9876543210".includes(f.a.value)) { $sheet.querySelector("#per").textContent = "Çok kolay bir PIN; başka bir tane seç."; return; }
      await setPin(f.a.value); close(); toast("PIN kaydedildi; uygulama kilidi açık"); done?.();
    };
  }
  function passwordSheet() {
    $sheet.innerHTML = `<div class="sheet-bg"></div><div class="sheet-body">
      <div class="row"><h2 class="grow">Şifre değiştir</h2><button class="icon" data-x>${ic("x")}</button></div>
      <form id="pwf" class="stack">
        <label>Yeni şifre (en az 8 karakter)<input name="a" type="password" autocomplete="new-password" minlength="8" required></label>
        <label>Tekrar<input name="b" type="password" autocomplete="new-password" minlength="8" required></label>
        <p class="err" id="pwe"></p><button class="btn primary">Şifreyi değiştir</button></form></div>`;
    $sheet.classList.remove("hidden");
    const close = () => $sheet.classList.add("hidden");
    $sheet.querySelector(".sheet-bg").onclick = close; $sheet.querySelector("[data-x]").onclick = close;
    $sheet.querySelector("#pwf").onsubmit = async (ev) => {
      ev.preventDefault(); const f = ev.target, er = $sheet.querySelector("#pwe");
      if (f.a.value !== f.b.value) { er.textContent = "Şifreler aynı değil."; return; }
      const r = await fetch(`${CFG.url}/auth/v1/user`, { method: "PUT", headers: { apikey: CFG.anonKey, Authorization: `Bearer ${await token()}`, "Content-Type": "application/json" }, body: JSON.stringify({ password: f.a.value }) });
      if (!r.ok) { const j = await r.json().catch(() => ({})); er.textContent = j.msg || j.message || "Değiştirilemedi (yakın zamanda giriş yapmış olmak gerekebilir)."; return; }
      close(); toast("Şifre değiştirildi");
    };
  }

  // ------------------------------------------------------------ OKUL NOTLARI / KARNE
  const YEAR = "2026-2027";
  const DEF_COURSES = [["Türkçe", 5, "turkce"], ["Matematik", 5, "matematik"], ["Fen Bilimleri", 4, "fen"], ["Sosyal Bilgiler", 3, "sosyal"],
    ["İngilizce", 4, "ingilizce"], ["Din Kültürü ve Ahlak Bilgisi", 2, "din"], ["Görsel Sanatlar", 1, null], ["Müzik", 1, null],
    ["Beden Eğitimi ve Spor", 2, null], ["Teknoloji ve Tasarım", 2, null]];
  const GKIND = { yazili: "Yazılı", performans: "Performans", proje: "Proje", etkinlik: "Ders etkinliği" };
  const GORD = { yazili: 0, performans: 1, proje: 2, etkinlik: 3 };
  const curTerm = () => { const d = today(); return d >= "2027-01-23" && d < "2027-09-01" ? 2 : 1; };
  function karneCalc(courses, grades, term) {
    const rows = courses.map((c) => {
      const g = grades.filter((x) => x.course_id === c.id && x.term === term).sort((a, b) => (GORD[a.kind] - GORD[b.kind]) || (a.taken_on || "~").localeCompare(b.taken_on || "~"));
      const sc = g.filter((x) => x.score != null).map((x) => +x.score);
      return { c, g, sum: sc.reduce((a, b) => a + b, 0), k: sc.length, rem: g.length - sc.length, avg: sc.length ? sc.reduce((a, b) => a + b, 0) / sc.length : null };
    });
    const used = rows.filter((r) => r.k && r.c.hours > 0), H = used.reduce((a, r) => a + r.c.hours, 0);
    const avg = H ? used.reduce((a, r) => a + r.avg * r.c.hours, 0) / H : null;
    const P = rows.filter((r) => r.k + r.rem > 0 && r.c.hours > 0), HP = P.reduce((a, r) => a + r.c.hours, 0);
    const A = HP ? P.reduce((a, r) => a + (r.c.hours * r.sum) / (r.k + r.rem), 0) / HP : 0;
    const B = HP ? P.reduce((a, r) => a + (r.c.hours * r.rem) / (r.k + r.rem), 0) / HP : 0;
    const need = (T) => (B > 0 ? (T - A) / B : null);
    return { rows, avg, need, remaining: rows.reduce((a, r) => a + r.rem, 0), missing: rows.filter((r) => r.c.hours > 0 && !r.k).length };
  }
  const belge = (x) => (x == null ? "" : x >= 85 ? "Takdir" : x >= 70 ? "Teşekkür" : "");
  const f2 = (x) => (x == null ? "—" : x.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  async function viewKarne(box) {
    box.innerHTML = `<div class="muted center">Yükleniyor…</div>`;
    const [courses, grades, exams, st] = await Promise.all([
      rest(`school_courses?select=id,name,hours,app_subject,sort&student_id=eq.${sid()}&year=eq.${YEAR}&order=sort,name`),
      rest(`school_grades?select=id,course_id,term,kind,score,taken_on,exam_id,note&student_id=eq.${sid()}&order=taken_on.nullslast`),
      rest(`school_exams?select=id,exam_date,subject,title,outcome_codes&student_id=eq.${sid()}&subject=neq.bursluluk&order=exam_date`).catch(() => []),
      outcomeStats()]);
    S.karneTerm ||= curTerm();
    const term = S.karneTerm;
    if (!courses.length) {
      box.innerHTML = `<div class="card"><b>${ic("graduation-cap")} Okul notları</b><p class="small">Yazılı ve performans notlarını girersen dönem ortalamasını, takdir/teşekkür durumunu ve hedefe ulaşmak için kalan sınavlardan gereken notu hesaplarım.</p>
        <button class="btn primary" id="kdef">7. sınıf derslerini ekle</button><p class="muted small">Türkçe 5, Matematik 5, Fen 4, Sosyal 3, İngilizce 4, Din 2, Görsel Sanatlar 1, Müzik 1, Beden 2, Teknoloji-Tasarım 2 saat. Seçmeli derslerini sonra ekleyebilirsin.</p></div>`;
      box.querySelector("#kdef").onclick = async () => {
        await rest("school_courses", { method: "POST", prefer: "return=minimal", body: DEF_COURSES.map(([name, hours, app], i) => ({ student_id: sid(), year: YEAR, name, hours, app_subject: app, sort: i })) });
        viewKarne(box);
      };
      return;
    }
    const K = karneCalc(courses, grades, term);
    const other = karneCalc(courses, grades, term === 1 ? 2 : 1);
    const yearAvg = K.avg != null && other.avg != null ? (K.avg + other.avg) / 2 : null;
    const subjRate = (subj) => { let ok = 0, n = 0; for (const [code, x] of Object.entries(st.by)) if (outcome(code)?.subject === subj) { ok += x.ok; n += x.n; } return n >= 5 ? Math.round((ok / n) * 100) : null; };
    const needTxt = (T, name) => {
      const x = K.need(T);
      if (K.avg != null && K.remaining === 0) return "";
      if (x == null) return `<div class="small muted">${name}: kalan sınav planlanmamış. "Sınav planla" ile ekle.</div>`;
      if (x <= 0) return `<div class="small"><span class="pill ok">${name}</span> kalan sınavlardan ne alsa da ortalama ${T}'in üstünde kalır.</div>`;
      if (x > 100) return `<div class="small"><span class="pill bad">${name}</span> kalan ${K.remaining} sınavda 100 alsa bile yetişmez.</div>`;
      return `<div class="small"><span class="pill ${x >= 90 ? "mid" : "ok"}">${name}</span> kalan ${K.remaining} sınavın ortalaması en az <b>${Math.ceil(x)}</b> olmalı.</div>`;
    };
    box.innerHTML = `
      <div class="seg">${[1, 2].map((t) => `<button data-kt="${t}" class="${t === term ? "on" : ""}">${t}. dönem</button>`).join("")}</div>
      <div class="card"><div class="row"><div class="grow"><div class="muted small">${term}. dönem ağırlıklı ortalama</div><div class="big">${f2(K.avg)}</div></div>
        ${belge(K.avg) ? `<span class="pill ${K.missing ? "mid" : "ok"} big2">${belge(K.avg)}${K.missing ? " düzeyinde (şimdilik)" : ""}</span>` : ""}</div>
        ${K.missing ? `<div class="muted small">${K.missing} dersin henüz notu yok; ortalama girilen derslerden hesaplandı.</div>` : ""}
        ${needTxt(85, "Takdir")}${needTxt(70, "Teşekkür")}
        ${yearAvg != null ? `<div class="small" style="margin-top:6px">Yıl sonu (iki dönem ortalaması): <b>${f2(yearAvg)}</b> ${belge(yearAvg)}</div>` : ""}
        <p class="muted small">Ders puanı = o dersteki yazılı ve performans notlarının ortalaması; dönem ortalaması haftalık ders saatine göre ağırlıklı. e-Okul ile küçük yuvarlama farkı olabilir; belge için devamsızlık ve davranış şartları da aranır.</p>
        <div class="row" style="gap:6px;flex-wrap:wrap"><button class="btn sm" id="kplan">${ic("calendar-plus")} Sınav planla</button><button class="btn sm" id="kcadd">${ic("plus")} Ders ekle</button></div></div>
      <div class="stack">${K.rows.map((r) => {
        const rate = r.c.app_subject ? subjRate(r.c.app_subject) : null;
        return `<div class="card"><div class="row"><b class="grow">${esc(r.c.name)} <span class="muted small">· ${r.c.hours} saat</span></b>
            <span class="pill ${r.avg == null ? "" : r.avg >= 85 ? "ok" : r.avg >= 70 ? "mid" : "bad"}">${r.avg == null ? "not yok" : f2(r.avg)}</span>
            <button class="icon sm" data-kc="${r.c.id}" title="Ders ayarı">${ic("settings-2")}</button></div>
          <div class="chips wrap">${r.g.map((x) => `<button class="chip ${x.score == null ? "" : "on"}" data-kg="${x.id}">${GKIND[x.kind]}${x.taken_on ? " · " + esc(fmtShort(x.taken_on)) : ""}: <b>${x.score == null ? "—" : +x.score}</b></button>`).join("")}
            <button class="chip" data-kn="${r.c.id}">${ic("plus")} not</button></div>
          ${rate != null ? `<div class="muted small">Uygulamada bu derste son sonuç: %${rate} doğru${r.avg != null ? (Math.abs(rate - r.avg) >= 15 ? (rate > r.avg ? " · uygulamada daha iyi; sınav kaygısı ya da soru tipi farkı olabilir" : " · okulda daha iyi; uygulamadaki soruları zor buluyor olabilir") : "") : ""}</div>` : ""}</div>`; }).join("")}</div>`;
    box.querySelectorAll("[data-kt]").forEach((b) => (b.onclick = () => { S.karneTerm = +b.dataset.kt; viewKarne(box); }));
    box.querySelectorAll("[data-kn]").forEach((b) => (b.onclick = () => gradeSheet({ course_id: b.dataset.kn, term, kind: "yazili" }, courses, exams, () => viewKarne(box))));
    box.querySelectorAll("[data-kg]").forEach((b) => (b.onclick = () => gradeSheet(grades.find((x) => x.id === b.dataset.kg), courses, exams, () => viewKarne(box))));
    box.querySelectorAll("[data-kc]").forEach((b) => (b.onclick = () => courseSheet(courses.find((x) => x.id === b.dataset.kc), () => viewKarne(box))));
    box.querySelector("#kcadd").onclick = () => courseSheet({ name: "", hours: 1, app_subject: null }, () => viewKarne(box));
    box.querySelector("#kplan").onclick = async () => {
      const add = [];
      for (const r of K.rows) {
        if (r.c.hours <= 0) continue;
        const y = r.g.filter((x) => x.kind === "yazili").length, p = r.g.filter((x) => x.kind === "performans").length;
        const wantY = r.c.app_subject ? 2 : 0, wantP = 1;
        for (let i = y; i < wantY; i++) add.push({ student_id: sid(), course_id: r.c.id, term, kind: "yazili", score: null });
        for (let i = p; i < wantP; i++) add.push({ student_id: sid(), course_id: r.c.id, term, kind: "performans", score: null });
      }
      if (!add.length) return toast("Her derste plan zaten var");
      await rest("school_grades", { method: "POST", prefer: "return=minimal", body: add });
      toast(`${add.length} planlı sınav/etkinlik eklendi (notu boş)`); viewKarne(box);
    };
  }
  function gradeSheet(g, courses, exams, done) {
    const c = courses.find((x) => x.id === g.course_id);
    const ex = exams.filter((e) => !c?.app_subject || e.subject === c.app_subject);
    $sheet.innerHTML = `<div class="sheet-bg"></div><div class="sheet-body">
      <div class="row"><h2 class="grow">${esc(c?.name || "Not")}</h2><button class="icon" data-x>${ic("x")}</button></div>
      <form id="gf" class="stack">
        <div class="grid2"><label>Tür<select name="kind">${Object.entries(GKIND).map(([k, t]) => `<option value="${k}" ${k === g.kind ? "selected" : ""}>${t}</option>`).join("")}</select></label>
          <label>Dönem<select name="term"><option value="1" ${g.term === 1 ? "selected" : ""}>1. dönem</option><option value="2" ${g.term === 2 ? "selected" : ""}>2. dönem</option></select></label></div>
        <div class="grid2"><label>Puan (boş = henüz olmadı)<input name="score" type="number" min="0" max="100" step="0.01" inputmode="decimal" value="${g.score ?? ""}"></label>
          <label>Tarih<input name="taken_on" type="date" value="${esc(g.taken_on || "")}"></label></div>
        ${ex.length ? `<label>Uygulamadaki yazılı kaydı<select name="exam_id"><option value="">—</option>${ex.map((e) => `<option value="${e.id}" ${e.id === g.exam_id ? "selected" : ""}>${esc(fmtShort(e.exam_date))} · ${esc(e.title)}</option>`).join("")}</select></label>` : ""}
        <label>Not<input name="note" maxlength="200" value="${esc(g.note || "")}"></label>
        <div class="row" style="gap:6px">${g.id ? `<button type="button" class="btn danger" id="gdel">Sil</button>` : ""}<span class="grow"></span><button class="btn primary">Kaydet</button></div>
      </form></div>`;
    $sheet.classList.remove("hidden");
    const close = () => $sheet.classList.add("hidden");
    $sheet.querySelector(".sheet-bg").onclick = close; $sheet.querySelector("[data-x]").onclick = close;
    const f = $sheet.querySelector("#gf");
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      const body = { kind: f.kind.value, term: +f.term.value, score: f.score.value === "" ? null : +f.score.value, taken_on: f.taken_on.value || null,
        exam_id: f.exam_id?.value || null, note: f.note.value.trim() || null };
      try {
        if (g.id) await rest(`school_grades?id=eq.${g.id}`, { method: "PATCH", prefer: "return=minimal", body });
        else await rest("school_grades", { method: "POST", prefer: "return=minimal", body: { ...body, student_id: sid(), course_id: g.course_id } });
        close(); done();
      } catch (e) { toast(e.message, true); }
    };
    if (g.id) $sheet.querySelector("#gdel").onclick = async () => { if (!confirm("Bu not silinsin mi?")) return; await rest(`school_grades?id=eq.${g.id}`, { method: "DELETE", prefer: "return=minimal" }); close(); done(); };
  }
  function courseSheet(c, done) {
    const subjects = S.data.curricula.filter((x) => x.grade === S.student.grade);
    $sheet.innerHTML = `<div class="sheet-bg"></div><div class="sheet-body">
      <div class="row"><h2 class="grow">${c.id ? "Ders ayarı" : "Ders ekle"}</h2><button class="icon" data-x>${ic("x")}</button></div>
      <form id="cf2" class="stack">
        <label>Ders adı<input name="name" maxlength="60" required value="${esc(c.name)}" placeholder="ör. Seçmeli Matematik Uygulamaları"></label>
        <div class="grid2"><label>Haftalık ders saati<input name="hours" type="number" min="0" max="10" value="${c.hours}"></label>
          <label>Uygulamadaki ders<select name="app"><option value="">—</option>${subjects.map((s) => `<option value="${s.subject}" ${s.subject === c.app_subject ? "selected" : ""}>${esc(s.subject_name)}</option>`).join("")}</select></label></div>
        <p class="muted small">Saat 0 olan ders ortalamaya katılmaz (ör. notla değerlendirilmeyen dersler).</p>
        <div class="row" style="gap:6px">${c.id ? `<button type="button" class="btn danger" id="cdel">Dersi sil</button>` : ""}<span class="grow"></span><button class="btn primary">Kaydet</button></div>
      </form></div>`;
    $sheet.classList.remove("hidden");
    const close = () => $sheet.classList.add("hidden");
    $sheet.querySelector(".sheet-bg").onclick = close; $sheet.querySelector("[data-x]").onclick = close;
    const f = $sheet.querySelector("#cf2");
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      const body = { name: f.name.value.trim(), hours: +f.hours.value, app_subject: f.app.value || null };
      try {
        if (c.id) await rest(`school_courses?id=eq.${c.id}`, { method: "PATCH", prefer: "return=minimal", body });
        else await rest("school_courses", { method: "POST", prefer: "return=minimal", body: { ...body, student_id: sid(), year: YEAR, sort: 50 } });
        close(); done();
      } catch (e) { toast(e.message.includes("duplicate") ? "Bu adla ders zaten var" : e.message, true); }
    };
    if (c.id) $sheet.querySelector("#cdel").onclick = async () => { if (!confirm("Ders ve bu dersin tüm notları silinsin mi?")) return; await rest(`school_courses?id=eq.${c.id}`, { method: "DELETE", prefer: "return=minimal" }); close(); done(); };
  }

  // ------------------------------------------------------------ YANLIŞ ANALİZİ
  const ETAGS = { islem: "İşlem hatası", kavram: "Kavram eksiği", dikkat: "Dikkatsizlik", anlama: "Soruyu anlamama" };
  // ------------------------------------------------------------ Faz F: takıldığı sorular · haftalık hedef · aile yarışması
  async function storageSign(path) {
    try {
      const r = await fetch(`${CFG.url}/storage/v1/object/sign/yardim/${path}`, { method: "POST", headers: { apikey: CFG.anonKey, Authorization: `Bearer ${await token()}`, "Content-Type": "application/json" }, body: JSON.stringify({ expiresIn: 3600 }) });
      if (!r.ok) return null; const j = await r.json(); return j.signedURL ? `${CFG.url}/storage/v1${j.signedURL}` : null;
    } catch (_) { return null; }
  }
  async function renderPHelp(el) {
    const list = await rest(`help_requests?select=id,outcome_code,question_id,body,photo_path,created_at,answer,answered_at,seen_at&student_id=eq.${sid()}&order=created_at.desc&limit=20`).catch(() => null);
    if (!list || !el.isConnected) return;
    const open = list.filter((h) => !h.answer), done = list.filter((h) => h.answer).slice(0, 3);
    if (!open.length && !done.length) { el.innerHTML = ""; return; }
    el.innerHTML = `${open.length ? `<div class="card warn"><b>${ic("message-circle-question")} Takıldığı sorular (${open.length})</b>
      ${open.map((h) => `<div class="hq" style="margin-top:10px">
        <div class="muted small">${esc(ago(h.created_at))}${h.outcome_code ? " · " + esc(outcome(h.outcome_code)?.title || h.outcome_code) : ""}</div>
        <div style="white-space:pre-wrap">${esc(h.body)}</div>
        ${h.photo_path ? `<img class="hthumb" data-ph="${esc(h.photo_path)}" alt="Soru fotoğrafı">` : ""}
        ${h.question_id ? `<button class="link small" data-hqq="${esc(h.question_id)}">${ic("eye")} Soruyu göster</button><div class="hqq"></div>` : ""}
        <textarea rows="3" maxlength="2000" placeholder="Cevabını yaz…" data-ans="${h.id}"></textarea>
        <div class="row" style="justify-content:flex-end;gap:8px"><button class="btn sm" data-hdel="${h.id}">Sil</button><button class="btn sm primary" data-hans="${h.id}">${ic("send")} Cevapla</button></div></div>`).join("")}</div>` : ""}
      ${done.length ? `<details class="card"><summary><b>${ic("check-check")} Cevaplanan sorular</b></summary>${done.map((h) => `<div style="margin-top:8px"><div class="small">${esc(h.body.slice(0, 160))}</div><div class="muted small">↳ ${esc(h.answer)} · ${h.seen_at ? "okudu ✓" : "henüz okumadı"}</div></div>`).join("")}</details>` : ""}`;
    el.querySelectorAll("img[data-ph]").forEach(async (img) => { const u = await storageSign(img.dataset.ph); if (u) { img.src = u; img.onclick = () => window.open(u, "_blank"); } else img.remove(); });
    el.querySelectorAll("[data-hqq]").forEach((b) => (b.onclick = async () => {
      await loadLessons(); const q = questionMap()[b.dataset.hqq], box = b.nextElementSibling;
      box.innerHTML = q ? `<div class="prose card">${q.baglam ? Render.md(q.baglam) : ""}${Render.md(q.soru)}${Object.entries(q.secenekler).map(([k, x]) => `<div>${k}) ${Render.md(x, { inline: true })}${k === q.dogru ? " ✓" : ""}</div>`).join("")}<details><summary class="muted small">Çözüm</summary>${Render.md(q.cozum)}</details></div>` : "";
    }));
    el.querySelectorAll("[data-hans]").forEach((b) => (b.onclick = async () => {
      const txt = el.querySelector(`[data-ans="${b.dataset.hans}"]`).value.trim();
      if (!txt) return toast("Önce cevabı yaz.", true);
      b.disabled = true;
      try { await rest(`help_requests?id=eq.${b.dataset.hans}`, { method: "PATCH", body: { answer: txt }, prefer: "return=minimal" }); toast("Cevap gönderildi."); renderPHelp(el); }
      catch (e) { b.disabled = false; toast(e.message, true); }
    }));
    el.querySelectorAll("[data-hdel]").forEach((b) => (b.onclick = async () => {
      if (!confirm("Bu soru silinsin mi?")) return;
      await rest(`help_requests?id=eq.${b.dataset.hdel}`, { method: "DELETE" }).catch((e) => toast(e.message, true)); renderPHelp(el);
    }));
  }
  // Faz H-49: öğrencinin yazdığı matematik çözümleri (student_state "cozum"); yorum not olarak gider
  async function renderPSol(el) {
    const st = (await rest(`student_state?select=value&student_id=eq.${sid()}&key=eq.cozum`).catch(() => []))[0]?.value || {};
    const list = Object.entries(st).filter(([, x]) => x && !x.del && x.t).map(([id, x]) => ({ id, ...x })).sort((a, b) => b.at - a.at).slice(0, 8);
    if (!list.length || !el.isConnected) { el.innerHTML = ""; return; }
    el.innerHTML = `<details class="card"><summary><b>${ic("pencil")} Yazdığı çözümler</b> <span class="muted small">${list.length} son çözüm</span></summary>
      ${list.map((x) => `<div class="solx" style="margin-top:10px;border-top:1px solid var(--line);padding-top:8px">
        <div class="small muted">${esc(outcome(x.oc)?.title || x.oc)} · ${esc(ago(new Date(x.at).toISOString()))} · ${x.ok ? "✓ doğru" : `✗ yanlış (${esc(x.ch || "")})`}</div>
        <div class="qbox small"></div>
        <div style="white-space:pre-wrap">${esc(x.t)}</div>
        <div class="row" style="gap:6px;margin-top:6px"><button class="link small" data-sq="${esc(x.id)}">${ic("eye")} Soruyu göster</button><span class="grow"></span><button class="btn sm" data-sc="${esc(x.id)}">${ic("message-circle")} Yorum yaz</button></div></div>`).join("")}</details>`;
    el.querySelectorAll("[data-sq]").forEach((b) => (b.onclick = async () => {
      await loadLessons(); const q = questionMap()[b.dataset.sq], box = b.closest(".solx").querySelector(".qbox");
      box.innerHTML = q ? `<div class="prose card">${q.baglam ? Render.md(q.baglam) : ""}${Render.md(q.soru)}<div class="muted">Doğru cevap: ${q.dogru}</div></div>` : "";
    }));
    el.querySelectorAll("[data-sc]").forEach((b) => (b.onclick = async () => {
      const txt = prompt("Çözümü için yorumun (öğrencinin Bugün ekranında not olarak görünür):", "");
      if (!txt || !txt.trim()) return;
      const x = list.find((y) => y.id === b.dataset.sc);
      const body = `✎ ${outcome(x.oc)?.title || "Matematik"} sorusundaki çözümün için: ${txt.trim()}`.slice(0, 300);
      try { await rest("parent_notes", { method: "POST", prefer: "return=minimal", body: { student_id: sid(), author_id: S.me.id, body } }); toast("Yorum gönderildi"); }
      catch (e) { toast(e.message, true); }
    }));
  }
  async function renderPGoal(el, ws, week) {
    const rows = await rest(`student_state?select=value&student_id=eq.${sid()}&key=eq.hafta`).catch(() => []);
    const g = rows[0]?.value?.[ws];
    const tk = (await rest(`student_state?select=value&student_id=eq.${sid()}&key=eq.tekrar`).catch(() => []))[0]?.value || {};
    const lg = (await rest(`student_state?select=value&student_id=eq.${sid()}&key=eq.lgs`).catch(() => []))[0]?.value || {};
    const lgl = Object.entries(lg).filter(([k, x]) => /^\d+$/.test(k) && x && !x.del && x.p).map(([, x]) => x).sort((a, b) => b.at - a.at);
    const lgAvg = lgl.length ? Math.round(lgl.slice(0, 3).reduce((a, x) => a + x.p, 0) / Math.min(3, lgl.length)) : null;
    const lgsLine = lgAvg !== null ? `<div class="small" style="margin-top:6px">${ic("graduation-cap")} Tahmini LGS puanı (son 3 deneme): <b>${lgAvg}</b>${lg.hedef && !lg.hedef.del ? ` · hedef ${esc(lg.hedef.okul)} ${lg.hedef.puan} → ${lg.hedef.puan - lgAvg > 0 ? `<b>${lg.hedef.puan - lgAvg}</b> puan kaldı` : "hedefin üzerinde"}` : ""}</div>` : "";
    const tv = Object.values(tk), td = today();
    const pr = (await rest(`student_state?select=value&student_id=eq.${sid()}&key=eq.pratik`).catch(() => []))[0]?.value || {};
    const d7 = new Date(parseYmd(td).getTime() - 6 * 864e5), d7s = `${d7.getFullYear()}-${String(d7.getMonth() + 1).padStart(2, "0")}-${String(d7.getDate()).padStart(2, "0")}`;
    const ps = { dinle: 0, yaz: 0, konus: 0, eslestir: 0, diyalog: 0 }; let pdays = 0;
    for (const [day, x] of Object.entries(pr)) if (day >= d7s && day <= td && x && !x.del) { pdays++; for (const k in ps) ps[k] += x[k] || 0; }
    const oy = (await rest(`student_state?select=value&student_id=eq.${sid()}&key=eq.oyun`).catch(() => []))[0]?.value || {};
    let oyMin = 0; for (const [day, x] of Object.entries(oy)) if (/^\d{4}-/.test(day) && day >= d7s && day <= td && x && !x.del) oyMin += Math.round((x.sec || 0) / 60);
    const rek = [["sprint", "İşlem Sprinti"], ["asmaca", "Kelime Asmaca"], ["hafiza", "Kavram Hafızası"]].filter(([k]) => oy["rekor_" + k]?.s).map(([k, n]) => `${n} ${oy["rekor_" + k].s}`);
    const oyLine = oyMin || rek.length ? `<div class="small muted" style="margin-top:6px">${ic("gamepad-2")} Mini oyunlar (görevler bitince açılır, günde 15 dk): 7 günde ${oyMin} dk${rek.length ? ` · rekorlar: ${rek.join(", ")}` : ""}</div>` : "";
    const rz = (await rest(`student_state?select=value&student_id=eq.${sid()}&key=eq.rozet`).catch(() => []))[0]?.value || {};
    const ay = td.slice(0, 7), rzAy = Object.entries(rz).filter(([id, x]) => id.startsWith(ay + ":") && x && !x.del).map(([, x]) => x.ad.split(" · ").pop());
    const rzTum = Object.entries(rz).filter(([id, x]) => !/^\d{4}-\d{2}:/.test(id) && x && !x.del).length;
    const rzLine = rzAy.length || rzTum ? `<div class="small" style="margin-top:6px">${ic("award")} Bu ayın meydan okumaları: ${rzAy.length}/5${rzAy.length ? ` (${rzAy.map(esc).join(", ")})` : ""} · toplam ${rzTum} kilometre taşı rozeti</div>` : "";
    const prLine = rzLine + oyLine + (pdays ? `<div class="small" style="margin-top:6px">${ic("mic")} İngilizce Dinle & Konuş (7 gün, ${pdays} gün): ${ps.dinle} dinleme · ${ps.konus} sesli söyleme · ${ps.yaz} yazma · ${ps.eslestir} eşleştirme · ${ps.diyalog} diyalog</div>` : `<div class="small muted" style="margin-top:6px">${ic("mic")} Son 7 günde İngilizce Dinle & Konuş alıştırması yapılmadı.</div>`);
    const srsLine = tv.length ? `<div class="small muted" style="margin-top:6px">${ic("history")} Konu tekrarı: ${tv.filter((x) => x.d && x.d <= td).length} konu bugün bekliyor${tv.filter((x) => x.d && x.d < td).length ? ` (${tv.filter((x) => x.d && x.d < td).length} gecikmiş)` : ""} · ${tv.filter((x) => x.s === 4).length} konu kalıcı (1-7-30 gün tamam)</div>` : "";
    if (!el.isConnected) return;
    if (!g) { el.innerHTML = `<div class="card small">${ic("target")} ${esc(S.student.display_name)} bu hafta için henüz hedef koymadı.${lgsLine}${srsLine}${prLine}</div>`; return; }
    const sess = await rest(`study_sessions?select=started_at,ended_at&student_id=eq.${sid()}&started_at=gte.${parseYmd(ws).toISOString()}&limit=2000`).catch(() => []);
    const att = await rest(`attempts?select=id&student_id=eq.${sid()}&answered_at=gte.${parseYmd(ws).toISOString()}&limit=5000`).catch(() => []);
    const dk = mins(sess.reduce((a, s) => a + (new Date(s.ended_at) - new Date(s.started_at)) / 1000, 0));
    const bar = (v, t) => `<div class="bar"><i style="width:${Math.min(100, t ? (v / t) * 100 : 0)}%"></i></div>`;
    el.innerHTML = `<div class="card"><b>${ic("target")} Haftalık hedefi</b>${g.metin ? `<div class="small" style="margin:4px 0">“${esc(g.metin)}”</div>` : ""}
      <div class="small">Çalışma ${dk} / ${g.dk} dk</div>${bar(dk, g.dk)}<div class="small">Soru ${att.length} / ${g.soru}</div>${bar(att.length, g.soru)}
      ${g.deg ? `<div class="small" style="margin-top:6px"><b>Öz değerlendirme:</b> plan ${"★".repeat(g.deg.plan)}${"☆".repeat(5 - g.deg.plan)} · anlama ${"★".repeat(g.deg.anlama)}${"☆".repeat(5 - g.deg.anlama)} · odak ${"★".repeat(g.deg.odak)}${"☆".repeat(5 - g.deg.odak)}${g.not ? `<br>“${esc(g.not)}”` : ""}</div>` : ""}${lgsLine}${srsLine}${prLine}</div>`;
  }
  function seededPick(seed, arr, n) {
    let h = 2166136261; for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    const rnd = () => { h += 0x6d2b79f5; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a.slice(0, n);
  }
  function familyQuestions(ws) {
    const out = [];
    for (const s of ["matematik", "fen", "turkce", "sosyal", "ingilizce"]) {
      const qs = Object.values(S.lessons).filter((L) => +L.kod.split(".")[1] === 7 && outcome(L.kod)?.subject === s)
        .flatMap((L) => L.sorular.filter((q) => q.zorluk <= 2).map((q) => ({ ...q, oc: L.kod }))).sort((a, b) => (a.id < b.id ? -1 : 1));
      out.push(...seededPick("aile-" + ws + "-" + s, qs, 2));
    }
    return out;
  }
  async function fqRows(ws) {
    const [rows, people] = await Promise.all([rest(`family_quiz?select=user_id,question_ids,score,total,spent_sec,finished_at&week_start=eq.${ws}`),
      rest("profiles?select=id,display_name").catch(() => [])]);
    const names = Object.fromEntries(people.map((p) => [p.id, p.display_name]));
    return rows.map((r) => ({ ...r, name: names[r.user_id] || "Aile" })).sort((a, b) => b.score - a.score || a.spent_sec - b.spent_sec);
  }
  const fmtS = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  async function renderPFq(el, ws) {
    const d = new Date().getDay();
    if (![5, 6, 0].includes(d)) { el.innerHTML = ""; return; }
    const rows = await fqRows(ws).catch(() => null);
    if (!rows || !el.isConnected) return;
    const mine = rows.find((r) => r.user_id === S.me.id);
    el.innerHTML = `<div class="card"><div class="row"><b class="grow">${ic("trophy")} Aile yarışması</b><span class="muted small">bu hafta sonu · 10 soru</span></div>
      ${rows.length ? `<ol class="fqboard">${rows.map((r) => `<li${r.user_id === S.me.id ? ' class="me"' : ""}><span class="grow">${esc(r.name)}</span><b>${r.score}/${r.total}</b><span class="muted small">${fmtS(r.spent_sec)}</span></li>`).join("")}</ol>` : `<p class="muted small">Henüz kimse çözmedi.</p>`}
      ${mine ? "" : [6, 0].includes(d) ? `<button class="btn primary" data-tv="aile">${ic("play")} Ben de çözeyim</button>` : `<span class="muted small">Cumartesi açılır.</span>`}</div>`;
  }
  async function viewAile(v) {
    v.innerHTML = `<div class="muted center">Sorular hazırlanıyor…</div>`;
    await loadLessons();
    const ws = ymd(monday(new Date())), rows = await fqRows(ws).catch(() => []);
    const Q = questionMap(), mine = rows.find((r) => r.user_id === S.me.id);
    let qs = rows[0]?.question_ids?.map((id) => Q[id]).filter(Boolean) || [];
    if (qs.length < 5) qs = familyQuestions(ws);
    const t0 = Date.now();
    v.innerHTML = `<div class="row noprint"><button class="btn" id="back">${ic("arrow-left")} Geri</button></div>
      <h1>${ic("trophy")} Aile yarışması</h1><p class="muted">${qs.length} soru · ${esc(S.student.display_name)} ile aynı sorular. Süre tutuluyor.</p>
      ${mine ? `<div class="card okbox">Bu haftanın sorularını çözdün: ${mine.score}/${mine.total}.</div>` : ""}
      <form id="fqf">${qs.map((q, i) => `<div class="card prose"><b>${i + 1}.</b> ${q.baglam ? Render.md(q.baglam) : ""}${Render.md(q.soru)}
        ${Object.entries(q.secenekler).map(([k, x]) => `<label class="fqopt"><input type="radio" name="q${i}" value="${k}" ${mine ? "disabled" : ""}> <b>${k})</b> ${Render.md(x, { inline: true })}</label>`).join("")}
        <div class="fqres"></div></div>`).join("")}
      ${mine ? "" : `<button class="btn primary wide" type="submit">Bitir</button>`}</form>`;
    v.querySelector("#back").onclick = () => { if ((history.state?.d || 0) > 0) history.back(); else { S.tv = null; render(); } };
    v.querySelector("#fqf").onsubmit = async (ev) => {
      ev.preventDefault();
      const ans = qs.map((q, i) => v.querySelector(`input[name=q${i}]:checked`)?.value || null);
      if (ans.some((a) => !a) && !confirm("Boş soru var. Yine de bitirilsin mi?")) return;
      const score = qs.filter((q, i) => ans[i] === q.dogru).length, spent = Math.round((Date.now() - t0) / 1000);
      try {
        await rest("family_quiz", { method: "POST", body: [{ week_start: ws, question_ids: qs.map((q) => q.id), answers: Object.fromEntries(qs.map((q, i) => [q.id, ans[i]])), score, total: qs.length, spent_sec: spent }], prefer: "return=minimal" });
      } catch (e) { return toast(e.message, true); }
      qs.forEach((q, i) => { const box = v.querySelectorAll(".fqres")[i]; box.innerHTML = ans[i] === q.dogru ? `<span class="ok">✓ Doğru</span>` : `<span class="bad">✗ Doğru cevap: ${q.dogru}</span>`; });
      v.querySelectorAll("input").forEach((x) => (x.disabled = true)); v.querySelector("[type=submit]")?.remove();
      toast(`${score}/${qs.length} · ${fmtS(spent)}`); window.scrollTo(0, 0);
    };
  }

  // ------------------------------------------------------------ AYLIK KARŞILAŞTIRMA
  const AYLAR = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
  async function viewAylik(v) {
    v.innerHTML = `<div class="muted center">Aylar hesaplanıyor…</div>`;
    const now = new Date(), months = [];
    for (let i = 5; i >= 0; i--) { const a = new Date(now.getFullYear(), now.getMonth() - i, 1), b = new Date(now.getFullYear(), now.getMonth() - i + 1, 1); months.push({ a, b, key: ymd(a), name: AYLAR[a.getMonth()], cur: i === 0 }); }
    const from = months[0].a, fromIso = from.toISOString(), fromD = ymd(from);
    const [att, tasks, sess, foc, rdl, dens] = await Promise.all([
      rest(`attempts?select=correct,answered_at&student_id=eq.${sid()}&answered_at=gte.${fromIso}&limit=20000`),
      tasksBetween(fromD, today()),
      rest(`study_sessions?select=started_at,ended_at&student_id=eq.${sid()}&started_at=gte.${fromIso}&limit=10000`),
      rest(`focus_sessions?select=started_at,minutes,completed&student_id=eq.${sid()}&started_at=gte.${fromIso}&limit=5000`).catch(() => []),
      rest(`reading_log?select=read_on,pages,minutes&student_id=eq.${sid()}&read_on=gte.${fromD}&limit=5000`).catch(() => []),
      rest(`deneme_results?select=taken_at,net&student_id=eq.${sid()}&taken_at=gte.${fromIso}&limit=500`).catch(() => []),
    ]);
    const mi = (d) => { const x = new Date(d); return months.findIndex((m) => x >= m.a && x < m.b); };
    const M = months.map(() => ({ sec: 0, td: 0, tt: 0, n: 0, ok: 0, foc: 0, pg: 0, nets: [] , days: new Set() }));
    for (const s of sess) { const i = mi(s.started_at); if (i >= 0) { M[i].sec += Math.max(0, (new Date(s.ended_at) - new Date(s.started_at)) / 1000); M[i].days.add(ymd(new Date(s.started_at))); } }
    for (const a of att) { const i = mi(a.answered_at); if (i >= 0) { M[i].n++; if (a.correct) M[i].ok++; } }
    for (const t of tasks) { if (t.due_date > today()) continue; const i = mi(parseYmd(t.due_date)); if (i >= 0) { M[i].tt++; if (t.p?.status === "bitti") M[i].td++; } }
    for (const f of foc) { const i = mi(f.started_at); if (i >= 0 && f.completed) M[i].foc++; }
    for (const r of rdl) { const i = mi(parseYmd(r.read_on)); if (i >= 0) M[i].pg += r.pages || 0; }
    for (const d of dens) { const i = mi(d.taken_at); if (i >= 0) M[i].nets.push(+d.net || 0); }
    const val = (x) => ({ dk: Math.round(x.sec / 60), gun: x.days.size, gorev: x.tt ? Math.round((x.td / x.tt) * 100) : null, soru: x.n, basari: x.n ? Math.round((x.ok / x.n) * 100) : null,
      odak: x.foc, okuma: x.pg, net: x.nets.length ? Math.round((x.nets.reduce((a, b) => a + b, 0) / x.nets.length) * 10) / 10 : null });
    const V = M.map(val), cur = V[5], prev = V[4];
    const ROWS = [["dk", "Çalışma", " dk"], ["gun", "Çalışılan gün", ""], ["gorev", "Görev tamamlama", "%"], ["soru", "Çözülen soru", ""], ["basari", "Başarı", "%"], ["odak", "Odak turu", ""], ["okuma", "Okunan sayfa", ""], ["net", "Deneme ort. net", ""]];
    const fmtv = (x, u) => (x === null || x === undefined ? "—" : (u === "%" ? "%" + x : x + u));
    const delta = (k, u) => {
      const a = cur[k], b = prev[k];
      if (a === null || b === null) return `<span class="muted">—</span>`;
      const d = Math.round((a - b) * 10) / 10;
      if (!d) return `<span class="muted">aynı</span>`;
      const pct = u === "%" ? `${d > 0 ? "+" : ""}${d} puan` : b ? `${d > 0 ? "+" : ""}${Math.round((d / b) * 100)}%` : `${d > 0 ? "+" : ""}${d}`;
      return `<b style="color:${d > 0 ? "var(--ok)" : "var(--bad)"}">${d > 0 ? "▲" : "▼"} ${pct}</b>`;
    };
    const dayOfMonth = now.getDate(), dim = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const proj = Math.round((cur.dk / dayOfMonth) * dim);
    const maxDk = Math.max(1, ...V.map((x) => x.dk));
    v.innerHTML = `
      <div class="row noprint"><button class="btn" id="back">${ic("arrow-left")} Geri</button></div>
      <h1>Aylık karşılaştırma</h1>
      <p class="muted">${months[5].name} (ayın ${dayOfMonth}. günü) ile ${months[4].name} karşılaştırması. Bu ayın gidişatıyla tahmini çalışma: <b>${proj} dk</b>.</p>
      <div class="card"><table class="mtab"><thead><tr><th></th><th>${months[4].name}</th><th>${months[5].name}</th><th>Değişim</th></tr></thead><tbody>
        ${ROWS.map(([k, l, u]) => `<tr><td>${l}</td><td>${fmtv(prev[k], u)}</td><td><b>${fmtv(cur[k], u)}</b></td><td>${delta(k, u)}</td></tr>`).join("")}
      </tbody></table></div>
      <h2>Son 6 ay · çalışma (dk)</h2>
      <div class="card"><div class="bars">${V.map((x, i) => `<div class="bcol" title="${months[i].name}: ${x.dk} dk"><i style="height:${(x.dk / maxDk) * 100}%"></i><span>${months[i].name.slice(0, 3)}</span></div>`).join("")}</div></div>
      <h2>Son 6 ay · başarı ve soru</h2>
      <div class="card"><table class="mtab"><thead><tr><th>Ay</th><th>Soru</th><th>Başarı</th><th>Görev</th><th>Net</th></tr></thead><tbody>
        ${V.map((x, i) => `<tr${months[i].cur ? ' style="font-weight:700"' : ""}><td>${months[i].name}</td><td>${x.soru}</td><td>${fmtv(x.basari, "%")}</td><td>${fmtv(x.gorev, "%")}</td><td>${fmtv(x.net, "")}</td></tr>`).join("")}
      </tbody></table></div>
      <p class="muted small">Her ayın 1'inde geçen ayın özeti bildirim olarak gelir (Kontrol › Bildirimler › Haftalık özet açıksa).</p>`;
    v.querySelector("#back").onclick = () => { if ((history.state?.d || 0) > 0) history.back(); else { S.tv = null; render(); } };
  }

  async function viewAnaliz(v) {
    v.innerHTML = `<div class="muted center">Analiz hazırlanıyor…</div>`;
    const days = S.anDays || 60;
    const since = new Date(Date.now() - days * 864e5).toISOString();
    const [att, stRows] = await Promise.all([
      rest(`attempts?select=outcome_code,question_id,chosen,correct,spent_sec,hint_used,answered_at,task_id&student_id=eq.${sid()}&answered_at=gte.${since}&order=answered_at&limit=5000`),
      rest(`student_state?select=key,value&student_id=eq.${sid()}`).catch(() => []), loadLessons()]);
    const Q = questionMap(), YC = S.yanilgiKat || {};
    const etags = Object.fromEntries(stRows.map((r) => [r.key, r.value || {}])).etags || {};
    const wrong = att.filter((a) => !a.correct);
    // soru bazında geçmiş
    const hist = {};
    for (const a of att) (hist[a.question_id] ||= []).push(a);
    const repeat = Object.entries(hist).filter(([, h]) => h.filter((a) => !a.correct).length >= 2)
      .map(([id, h]) => ({ id, h, wrongs: h.filter((a) => !a.correct).length, fixed: h[h.length - 1].correct, oc: h[0].outcome_code }))
      .sort((a, b) => Number(a.fixed) - Number(b.fixed) || b.wrongs - a.wrongs);
    const fast = wrong.filter((a) => a.chosen && a.spent_sec > 0 && a.spent_sec < 15);
    const slow = wrong.filter((a) => a.spent_sec >= 120);
    const hintWrong = wrong.filter((a) => a.hint_used > 0);
    const blank = wrong.filter((a) => !a.chosen);
    // yanılgılar
    const yan = {};
    for (const a of wrong) {
      const y = Q[a.question_id]?.yanilgi?.[a.chosen]; if (!y) continue;
      const [kat, acik] = y;
      const x = (yan[kat] ||= { n: 0, ex: [], codes: new Set() }); x.n++; x.codes.add(a.outcome_code);
      if (x.ex.length < 3 && !x.ex.includes(acik)) x.ex.push(acik);
    }
    const yanList = Object.entries(yan).sort((a, b) => b[1].n - a[1].n);
    const labeled = wrong.filter((a) => Q[a.question_id]?.yanilgi?.[a.chosen]).length;
    // zorluğa göre
    const byZ = { 1: { ok: 0, n: 0 }, 2: { ok: 0, n: 0 }, 3: { ok: 0, n: 0 } };
    for (const a of att) { const z = Q[a.question_id]?.zorluk; if (byZ[z]) { byZ[z].n++; if (a.correct) byZ[z].ok++; } }
    const tagC = {}; for (const [qid, x] of Object.entries(etags)) if (x?.t && ETAGS[x.t] && hist[qid]) tagC[x.t] = (tagC[x.t] || 0) + 1;
    const pc = (a, b) => (b ? Math.round((a / b) * 100) : 0);
    // öneriler
    const tips = [];
    if (wrong.length >= 5 && fast.length / wrong.length >= 0.3) tips.push(`Yanlışlarının %${pc(fast.length, wrong.length)}'i 15 saniyeden kısa sürede verilmiş: soruyu tam okumadan işaretliyor olabilir. "Önce soruyu iki kez oku" kuralı işe yarar.`);
    if (byZ[1].n >= 6 && pc(byZ[1].ok, byZ[1].n) < 70) tips.push(`Kolay sorularda başarı %${pc(byZ[1].ok, byZ[1].n)}: temel kavramlarda eksik var; konu anlatımını ve kartları tekrar etmesi iyi olur.`);
    if (byZ[3].n >= 6 && pc(byZ[3].ok, byZ[3].n) < 40 && pc(byZ[1].ok, byZ[1].n) >= 75) tips.push("Temel iyi, zor sorularda zorlanıyor: çok adımlı örnek çözümleri birlikte incelemek faydalı olur.");
    if (repeat.filter((r) => !r.fixed).length) tips.push(`${repeat.filter((r) => !r.fixed).length} soruyu birden fazla kez yanlış yapmış ve hâlâ düzeltmemiş; aşağıdaki listedeki konulara tekrar görevi verilebilir.`);
    if (hintWrong.length >= 3) tips.push(`${hintWrong.length} soruda ipucuna rağmen yanlış: bu konularda kavram eksiği var.`);
    if (yanList[0] && yanList[0][1].n >= 2) tips.push(`En sık yanılgı: ${YC[yanList[0][0]] || yanList[0][0]} (${yanList[0][1].n} kez).`);
    v.innerHTML = `
      <button class="link" id="back">‹ Geri</button>
      <h1 style="font-size:1.25rem">${ic("search-check")} Yanlış analizi</h1>
      <div class="seg">${[30, 60, 180].map((n) => `<button data-ad="${n}" class="${days === n ? "on" : ""}">${n} gün</button>`).join("")}</div>
      ${!att.length ? `<div class="card muted">Bu dönemde soru çözülmemiş.</div>` : `
      <div class="grid2">
        <div class="card stat"><div class="muted small">Çözülen / yanlış</div><div class="big">${att.length} / <span style="color:var(--bad)">${wrong.length}</span></div><div class="muted small">%${pc(att.length - wrong.length, att.length)} doğru</div></div>
        <div class="card stat"><div class="muted small">Tekrarlayan yanlış</div><div class="big">${repeat.length}</div><div class="muted small">${repeat.filter((r) => r.fixed).length} tanesini sonra düzeltti</div></div>
      </div>
      ${tips.length ? `<div class="card"><b>${ic("lightbulb")} Ne görüyorum?</b><ul class="small">${tips.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></div>` : ""}
      <div class="card"><b>${ic("brain")} Kavram yanılgıları</b>
        ${yanList.length ? yanList.map(([k, x]) => `<div style="margin-top:8px"><div class="row small"><b class="grow">${esc(YC[k] || k)}</b><span class="pill bad">${x.n}</span></div>
          <div class="muted small">${[...x.codes].map((c) => esc(outcome(c)?.title || c)).join(" · ")}</div>
          <ul class="small">${x.ex.map((e) => `<li>${esc(e)}</li>`).join("")}</ul></div>`).join("")
          : `<div class="muted small">${labeled ? "Etiketli sorulardaki yanlışlarda belirgin bir yanılgı yok." : "Bu dönemdeki yanlışlar henüz yanılgı etiketi olmayan sorularda."}</div>`}
        <p class="muted small">Yanlış şıkların ne anlama geldiği soru soru etiketlendi (tüm derslerde). ${labeled}/${wrong.length} yanlış etiketli soruda.</p></div>
      <div class="card"><b>${ic("timer")} Nasıl yanlış yapıyor?</b>
        <div class="row small" style="margin-top:6px"><span class="grow">Çok hızlı (&lt;15 sn) — dikkatsizlik işareti</span><b>${fast.length}</b></div>
        <div class="row small"><span class="grow">Uzun uğraşıp (&gt;2 dk) yanlış — zorlanma</span><b>${slow.length}</b></div>
        <div class="row small"><span class="grow">İpucu aldığı hâlde yanlış — kavram eksiği</span><b>${hintWrong.length}</b></div>
        <div class="row small"><span class="grow">Boş bıraktı</span><b>${blank.length}</b></div>
        ${Object.keys(tagC).length ? `<div class="muted small" style="margin-top:6px">Kendi işaretlediği hata türleri: ${Object.entries(tagC).map(([k, n]) => `${ETAGS[k]} ${n}`).join(" · ")}</div>` : ""}
        <div class="muted small" style="margin-top:6px">Zorluğa göre doğru: ${[[1, "kolay"], [2, "orta"], [3, "zor"]].map(([z, t]) => `${t} ${byZ[z].n ? "%" + pc(byZ[z].ok, byZ[z].n) + " (" + byZ[z].n + ")" : "—"}`).join(" · ")}</div></div>
      <h2>${ic("repeat")} Tekrar tekrar yanlış yaptığı sorular</h2>
      <div class="stack">${repeat.slice(0, 20).map((r) => { const q = Q[r.id];
        return `<div class="card"><div class="row small"><b class="grow">${esc(outcome(r.oc)?.title || r.oc)}</b><span class="pill ${r.fixed ? "ok" : "bad"}">${r.wrongs} kez yanlış${r.fixed ? " · sonra doğru" : ""}</span></div>
          ${q ? `<div class="small prose">${md(q.soru)}</div><div class="muted small">İşaretledikleri: ${r.h.map((a) => a.chosen || "boş").join(" → ")} · doğru: ${q.dogru}</div>` : `<div class="muted small">${esc(r.id)}</div>`}
          <button class="link small" data-rv="${esc(r.oc)}">${ic("plus")} Bu konuya tekrar görevi ver</button></div>`; }).join("") || `<div class="card muted">Aynı soruyu iki kez yanlış yaptığı olmamış.</div>`}</div>`}`;
    v.querySelector("#back").onclick = () => { if ((history.state?.d || 0) > 0) history.back(); else { S.tv = null; render(); } };
    v.querySelectorAll("[data-ad]").forEach((b) => (b.onclick = () => { S.anDays = +b.dataset.ad; viewAnaliz(v); }));
    v.querySelectorAll("[data-rv]").forEach((b) => (b.onclick = () => { const o = outcome(b.dataset.rv);
      editTask({ due_date: ymd(addDays(new Date(), 1)), kind: "tekrar", subject: o?.subject, outcome_code: b.dataset.rv, duration_min: 20, note: "Tekrarlayan yanlışlar" }); }));
    if (v.isConnected) { const sb = document.createElement("div"); sb.innerHTML = saatAnalizHtml(att.map((a) => ({ at: a.answered_at, ok: a.correct, sec: a.spent_sec })), "Oğlunun"); v.appendChild(sb); }
    // Faz H-46: denemelerde konu bazlı net kaybı (öğrencinin student_state "denemekonu" kaydı)
    const dk = (await rest(`student_state?select=value&student_id=eq.${sid()}&key=eq.denemekonu`).catch(() => []))[0]?.value || {};
    const loss = {};
    for (const e of Object.values(dk)) { if (!e || e.del || !e.o) continue; for (const [oc, [d, y, b]] of Object.entries(e.o)) { const x = (loss[oc] ||= { y: 0, b: 0, n: 0 }); x.y += y; x.b += b; x.n += d + y + b; } }
    const top = Object.entries(loss).map(([oc, x]) => ({ oc, ...x, k: x.y * 4 / 3 + x.b })).filter((x) => x.k > 0).sort((a, b) => b.k - a.k).slice(0, 8);
    if (top.length && v.isConnected) {
      const box = document.createElement("div");
      box.innerHTML = `<h2>${ic("target")} Denemelerde en çok net kaybettiği konular</h2><div class="card">${top.map((x) => `<div class="row small" style="padding:3px 0"><span class="grow">${esc(outcome(x.oc)?.title || x.oc)}<br><span class="muted">${x.y} yanlış · ${x.b} boş / ${x.n} soru</span></span><b>−${x.k.toFixed(2).replace(".", ",")} net</b>
        <button class="link small" data-rv2="${esc(x.oc)}">${ic("plus")} tekrar</button></div>`).join("")}</div>`;
      v.appendChild(box);
      box.querySelectorAll("[data-rv2]").forEach((b) => (b.onclick = () => { const o = outcome(b.dataset.rv2);
        editTask({ due_date: ymd(addDays(new Date(), 1)), kind: "tekrar", subject: o?.subject, outcome_code: b.dataset.rv2, duration_min: 20, note: "Denemede net kaybı" }); }));
    }
  }

  // ------------------------------------------------------------ Faz J: takvim, haftalık sohbet önerisi, "Ne yeni?"
  const takvim = () => S.data.takvim?.gunler || [];
  const tatilGunu = (d) => takvim().find((x) => d >= x.f && d <= x.u);
  function renderPTakvim(el, ctl) {
    const t = today(), T = takvim(), cur = tatilGunu(t), next = cur || T.find((x) => x.f > t);
    if (!next) { el.innerHTML = `<div class="card small muted">${ic("calendar-days")} Yeni okul yılının MEB takvimi henüz yüklenmedi.</div>`; return; }
    const n = Math.round((parseYmd(next.f) - parseYmd(t)) / 864e5);
    const covered = ctl.vacation_from && ctl.vacation_from <= next.f && (ctl.vacation_until || ctl.vacation_from) >= next.u;
    const offer = next.tur === "okul" && !covered && n <= 21 && next.u >= t;
    el.innerHTML = `<div class="card"><div class="row"><span class="grow">${ic(cur ? "palmtree" : "calendar-days")} <b>${esc(next.ad)}</b><br><span class="muted small">${esc(fmtShort(next.f))}${next.u !== next.f ? `–${esc(fmtShort(next.u))}` : ""} · ${cur ? "şu an sürüyor" : n === 1 ? "yarın" : `${n} gün sonra`}${next.tur === "okul" && covered ? " · tatil modu ayarlı" : ""}</span></span>
      ${offer ? `<button class="btn primary" id="tvac">Tatil modunu ayarla</button>` : ""}</div></div>`;
    if (offer) el.querySelector("#tvac").onclick = async (e) => {
      const lim = ctl.vacation_limit_min ?? 60;
      if (!confirm(`${next.ad}: ${fmtShort(next.f)}–${fmtShort(next.u)} arasında tatil modu açılsın mı?\nGünlük süre sınırı ${lim} dk olur, cuma denemesi verilmez.`)) return;
      e.target.disabled = true;
      try {
        await rest(`controls?student_id=eq.${sid()}`, { method: "PATCH", prefer: "return=minimal", body: { vacation_from: next.f, vacation_until: next.u, updated_by: S.me.id } });
        toast("Tatil modu ayarlandı"); renderPTakvim(el, { ...ctl, vacation_from: next.f, vacation_until: next.u });
      } catch (x) { e.target.disabled = false; toast(x.message, true); }
    };
  }
  // Kural tabanlı: son 7 günün kayıtlarından, sorgulama değil sohbet açan sorular
  // Öğrencinin "Bugünün 10 dakikası" kartı: son 7 gün (student_state "gunluk")
  async function renderPGunluk(el) {
    const al = (k) => rest(`student_state?select=value&student_id=eq.${sid()}&key=eq.${k}`).then((r) => r?.[0]?.value || {}).catch(() => ({}));
    const [st, pg] = await Promise.all([al("gunluk"), al("paragraf")]);
    if (!el?.isConnected) return;
    const pr = Object.entries(pg).filter(([d, x]) => x?.n && !x.del && d > ymd(addDays(parseYmd(today()), -7))).map(([, x]) => x), pn = pr.reduce((a, x) => a + x.n, 0);
    const t0 = parseYmd(today()), gun = [6, 5, 4, 3, 2, 1, 0].map((i) => { const d = ymd(addDays(t0, -i)), x = st[d]; return { d, x: x && !x.del && x.n ? x : null }; });
    const say = gun.filter((g) => g.x).length, b = gun[6].x;
    el.innerHTML = `<div class="card"><b>${ic("zap")} Bugünün 10 dakikası</b>
      <div class="small" style="margin:4px 0 8px">${b ? `Bugün yaptı: ${b.ok}/${b.n} doğru (${(b.k || []).map((k) => esc(S.data.ready[k]?.baslik || k)).join(", ")}).` : "Bugün henüz yapmadı."} Son 7 günde ${say} gün.</div>
      <div class="g7">${gun.map((g) => `<div class="${g.x ? "on" : ""}"><span>${parseYmd(g.d).toLocaleDateString("tr-TR", { weekday: "short" })}</span><b>${g.x ? `${g.x.ok}/${g.x.n}` : "–"}</b></div>`).join("")}</div>${pn ? `<div class="small" style="margin-top:8px">${ic("book-open-text")} Günün paragrafı: son 7 günde ${pr.length} gün, ${pr.reduce((a, x) => a + x.ok, 0)}/${pn} doğru.</div>` : ""}</div>`;
  }
  async function renderSohbet(el, att, missed, exams) {
    const since = ymd(addDays(new Date(), -7));
    const [rd, hw] = await Promise.all([
      rest(`reading_log?select=read_on,book_title,pages,finished&student_id=eq.${sid()}&read_on=gte.${since}&order=read_on.desc&limit=5`).catch(() => []),
      rest(`homework?select=title,done_at&student_id=eq.${sid()}&done_at=gte.${since}&order=done_at.desc&limit=5`).catch(() => [])]);
    if (!el.isConnected) return;
    const by = {}; for (const a of att) { const x = (by[a.outcome_code] ||= { n: 0, ok: 0 }); x.n++; if (a.correct) x.ok++; }
    const L = Object.entries(by).filter(([k, x]) => x.n >= 5 && outcome(k)).map(([k, x]) => ({ t: outcome(k).title, p: Math.round((x.ok / x.n) * 100) }));
    const good = L.filter((x) => x.p >= 80).sort((a, b) => b.p - a.p)[0], weak = L.filter((x) => x.p < 60).sort((a, b) => a.p - b.p)[0];
    const o = [];
    if (good) o.push([`“${good.t}” testinde %${good.p} yaptı.`, "Bu konuyu bana anlatır mısın? En kolay gelen yeri neresiydi?"]);
    if (weak) o.push([`“${weak.t}” konusunda zorlandı (%${weak.p}).`, "Bu konunun neresi karışık geliyor? Birlikte bir soruya bakalım mı?"]);
    if (rd[0]) o.push([`“${rd[0].book_title}” kitabını okuyor.`, rd[0].finished ? "Kitabın sonunu sen yazsan nasıl biterdi?" : "Kitapta şu an ne oluyor? En sevdiğin karakter kim?"]);
    if (exams[0]) o.push([`Yaklaşan yazılı: ${exams[0].title} (${fmtShort(exams[0].exam_date)}).`, "Bu yazılı için kendini nasıl hissediyorsun? Benden ne istersin?"]);
    if (hw[0]) o.push([`Bu hafta ${hw.length >= 5 ? "en az 5" : hw.length} ödevini bitirdi.`, "Ödevlerini bitirmen güzel. Hangisi en çok vaktini aldı?"]);
    if (!att.length) o.push(["Bu hafta uygulamada hiç soru çözmemiş.", "Bu aralar okul nasıl gidiyor, yoruluyor musun? Uygulamada sana zor ya da sıkıcı gelen bir şey var mı?"]);
    else if (missed.length >= 3) o.push([`Bu hafta ${missed.length} görev yarım kaldı.`, "Program sana fazla mı geliyor? Hangi günler daha rahat, birlikte düzenleyelim mi?"]);
    const genel = [["Her zaman işe yarar:", "Bu hafta seni en çok güldüren şey neydi?"], ["Her zaman işe yarar:", "Bu hafta öğrendiğin en ilginç şey neydi?"], ["Her zaman işe yarar:", "Okulda en rahat hissettiğin ders hangisi, neden?"], ["Her zaman işe yarar:", "Önümüzdeki hafta birlikte ne yapalım?"]];
    const wk = Math.floor(Date.now() / (7 * 864e5)); o.push(genel[wk % genel.length], genel[(wk + 1) % genel.length]);
    let i = 0;
    const draw = () => {
      const [neden, soru] = o[i % o.length];
      el.innerHTML = `<div class="card"><div class="row"><b class="grow">${ic("messages-square")} Bu haftanın sohbet önerisi</b><button class="link small" id="shn">Başka öneri</button></div>
        <div class="muted small" style="margin-top:6px">${esc(neden)}</div><div style="margin-top:4px">“${esc(soru)}”</div></div>`;
      el.querySelector("#shn").onclick = () => { i++; draw(); };
    };
    draw();
  }
  const YENI = [
    { v: 19, t: "23 Aralık", m: ["Oğlunun yazılı sayfasında matematik, fen, din, İngilizce ve sosyal için 100 puanlık ikişer prova var (64 yeni açık uçlu soru). Puanları Özet'te görünür."] },
    { v: 18, t: "23 Aralık", m: ["Koyu tema: sağ üstteki ay düğmesi. Kontrol › Görünüm'den telefonun temasına da uydurabilirsin.", "Aşağı çekip yenileyince artık PIN ya da parmak izi sorulmaz ve bulunduğun sekmede kalırsın."] },
    { v: 17, t: "23 Aralık", m: ["Yazılı takvimi: tatile ya da hafta sonuna denk gelen tarihler kaydetmeden önce sorulur.", "Ocak yazılılarının 396 test sorusu ve açık uçlu soruları tek tek denetlendi; anlatımı kusurlu 9 soru düzeltildi."] },
    { v: 16, t: "23 Aralık", m: ["Bursluluk sınavı (25 Nisan): Program › Yazılı'da “girecek” dersen oğlunun Deneme sekmesinde 80 soruluk 4 deneme açılır. Netleri Özet'te görünür."] },
    { v: 15, t: "23 Aralık", m: ["Kontrol › Oğlunun telefonu: bildirim ve internetsiz çalışma kendiliğinden denetlenir; sorun olursa Özet'te uyarı çıkar. Buradan deneme bildirimi de gönderebilirsin."] },
    { v: 14, t: "23 Aralık", m: ["Dersler › Öğretmene soru inceletme: konuları seç, bağlantıyı gönder. Öğretmen sorulara bakıp sonucu sana mesajla iletir."] },
    { v: 13, t: "23 Aralık", m: ["Özet › İki haftalık deneme: günde 10 dakika, 14 günde 10 gün. Sen başlatırsın, sonunda önceki iki haftayla karşılaştırma çıkar.", "8. sınıf matematik ve fene 34 görselli soru eklendi.", "“Yedek indir” artık okul notlarını da kaydeder; bağlantı koparsa yarım dosya yerine uyarı verir."] },
    { v: 12, t: "23 Aralık", m: ["Dersler › Kâğıt test hazırla: soruları yazdır, kâğıtta çözsün, şıklarını telefonundan girsin. Cevap anahtarı ayrı sayfada çıkar.", "2. dönem matematik ve fen konularına 49 görselli ve zor soru eklendi."] },
    { v: 11, t: "23 Aralık", m: ["Matematik ve fene grafikli, şekilli 35 soru; sosyal, din ve İngilizceye 33 zor soru eklendi. Denemelerde ve LGS provasında da çıkarlar.", "Yazılı tarihleri belli değilse hatırlatmayı 3 gün erteleyebilirsin."] },
    { v: 10, t: "23 Aralık", m: ["Ocak yazılısının 17 matematik ve fen konusuna 51 zor soru eklendi: konunun Test sekmesinde ve yazılı sayfasında."] },
    { v: 9, t: "23 Aralık", m: ["LGS provası: oğlunun Deneme sekmesinde gerçek sınavdaki gibi iki oturum var (50 soru 75 dk, 40 soru 80 dk). Sonuç Rapor'da tek deneme olarak görünür.", "Denemelerde artık yalnız okulda işlenen konulardan soru çıkar."] },
    { v: 8, t: "23 Aralık", m: ["Kontrol › Ödül mağazası: hazır ödülleri tek dokunuşla ekle; kaç günde kazanılacağı yanında yazar.", "Hatırlatma bildirimine dokununca oğlunun günlük çalışması hemen açılır.", "Günün paragrafı: her gün 1 paragraf, 2 soru; Türkçe yazılı hazırlığı bitince Bugün ekranında görünür.", "8. sınıf testlerinde doğru cevap artık uzunluğundan belli olmuyor."] },
    { v: 7, t: "23 Aralık", m: ["Program › Yazılı: bütün derslerin yazılı tarihlerini tek ekranda gir. 5 Ocak ülke geneli Türkçe yazılısı hazır geliyor.", "Oğlunun Bugün ekranında 5 Ocak'a kadar 12 kısa Türkçe çalışması var; ilerlemesi Özet'te görünür.", "Ödevleri artık en üstte; yanında konusundan 5 soruluk ısınma var.", "“Bunu biliyorum”: 3 zor soruyu ipucusuz çözerse konu anlatımı görevi tamamlanmış sayılır.", "3 günden eski yapılmamış görevler tek satırda toplanır, silinmez."] },
    { v: 6, t: "23 Aralık", m: ["8. sınıf dersleri tamamlandı: matematik, fen, Türkçe, inkılap, din ve İngilizcenin bütün konuları konu anlatımı, örnek, 12 soruluk test, kart ve yazılı sorularıyla hazır (Dersler › 8. sınıf).", "İngilizce 8. sınıfın her ünitesinde kelimeler ve diyaloglar var."] },
    { v: 5, t: "23 Aralık", m: ["Akıllı plan artık günde en fazla 1 görev veriyor: önce konu anlatımı, o bitince testi. Yazılısı yaklaşan konular öne geçer.", "Türkçe ve İngilizce de akıllı plana girdi.", "Eklemeden önce hangi gün ne geleceğini gösterir.", "8. sınıfa 18 ders daha eklendi."] },
    { v: 4, t: "23 Aralık", m: ["Oğlunun Bugün ekranında tek düğmeyle başlayan “Bugünün 10 dakikası” var: okulda o hafta işlenen iki konudan 3 hatırlatma ve 6 soru. Yaptığı günler Özet'te görünür."] },
    { v: 3, t: "23 Aralık", m: ["Dersler › 8. sınıf: konular, oğlunun 2027-2028'de göreceği yeni programa (Maarif Modeli) göre yeniden düzenlendi. İngilizce o yıl da eski programda kalıyor.", "Yeni programda olmayan konular “Ek konular” başlığında duruyor; denemelere girmez.", "8. sınıfa 6 yeni ders eklendi."] },
    { v: 2, t: "23 Aralık", m: ["Özet: haftalık sohbet önerisi ve MEB okul takvimi; tatil modu tek dokunuşla ayarlanır.", "Akıllı plan tatil günlerine görev koymaz; Program'da tatiller yazar.", "Okul › ödevler: oğlunun eklediği ödev fotoğrafı görünür.", "Özet: aylık meydan okumalar. Rapor › Analiz: en verimli saatler."] },
    { v: 1, t: "17 Aralık", m: ["Dersler › konu › Videolar: konuya video ekleme.", "Özet: İngilizce Dinle & Konuş, oyun süresi, yazdığı çözümler, LGS hedefi.", "Analiz: denemelerde en çok net kaybettiği konular."] },
  ];
  const yeniSeen = () => { try { return +localStorage.getItem("cr.parent.yeni") || 0; } catch (_) { return 0; } };
  const yeniHtml = () => YENI.map((y) => `<h3 style="margin:10px 0 4px">${esc(y.t)}</h3><ul class="small" style="margin:0;padding-left:18px">${y.m.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`).join("");
  function renderPYeni(el) {
    if (yeniSeen() >= YENI[0].v) return;
    el.innerHTML = `<div class="card"><b>${ic("sparkles")} Ne yeni?</b>${yeniHtml()}<button class="btn primary" id="yok" style="margin-top:10px">Tamam</button></div>`;
    el.querySelector("#yok").onclick = () => { try { localStorage.setItem("cr.parent.yeni", YENI[0].v); } catch (_) {} el.innerHTML = ""; };
  }

  // Faz I-54: en verimli saat analizi (yanıt saatlerine göre doğru oranı ve hız)
  function saatAnalizHtml(rows, kim) {
    const B = Array.from({ length: 9 }, (_, i) => ({ h: 6 + i * 2, n: 0, ok: 0, sec: 0, sn: 0 }));
    const GUN = ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"], W = GUN.map(() => ({ n: 0, ok: 0 }));
    for (const r of rows) {
      const d = new Date(r.at), h = d.getHours(); if (isNaN(h) || h < 6) continue;
      const b = B[Math.min(8, Math.floor((h - 6) / 2))]; b.n++; b.ok += r.ok ? 1 : 0;
      if (r.sec > 0) { b.sec += Math.min(r.sec, 300); b.sn++; }
      const w = W[(d.getDay() + 6) % 7]; w.n++; w.ok += r.ok ? 1 : 0;
    }
    const tot = B.reduce((s, b) => s + b.n, 0);
    if (tot < 30) return `<h2>${ic("clock")} En verimli saatler</h2><div class="card muted small">Analiz için en az 30 çözülmüş soru gerekiyor (şu an ${tot}).</div>`;
    const pct = (x) => (x.n ? Math.round((x.ok / x.n) * 100) : 0);
    const ok = B.filter((b) => b.n >= 10), maxN = Math.max(...B.map((b) => b.n));
    const best = ok.length ? ok.reduce((a, b) => (pct(b) > pct(a) || (pct(b) === pct(a) && b.n > a.n) ? b : a)) : null;
    const worst = ok.length > 1 ? ok.reduce((a, b) => (pct(b) < pct(a) ? b : a)) : null;
    const lbl = (b) => `${String(b.h).padStart(2, "0")}–${String(b.h + 2).padStart(2, "0")}`;
    const wOk = W.map((w, i) => ({ ...w, g: GUN[i] })).filter((w) => w.n >= 10);
    const bestW = wOk.length ? wOk.reduce((a, b) => (pct(b) > pct(a) ? b : a)) : null;
    const tip = best ? `${kim} en verimli saat aralığı <b>${lbl(best)}</b> (%${pct(best)} doğru, ${best.n} soru)${worst && worst !== best && pct(best) - pct(worst) >= 8 ? `; en zayıfı <b>${lbl(worst)}</b> (%${pct(worst)})` : ""}.${bestW ? ` En iyi gün: <b>${bestW.g}</b> (%${pct(bestW)}).` : ""}${worst && worst !== best && pct(best) - pct(worst) >= 8 ? ` Zor konuları ve denemeleri ${lbl(best)} arasına koymak iyi olabilir.` : ""}` : "Her saat aralığında en az 10 soru birikince en iyi saat belirlenecek.";
    return `<h2>${ic("clock")} En verimli saatler</h2><div class="card"><p class="small" style="margin-top:0">${tip}</p>
      ${B.filter((b) => b.n).map((b) => `<div class="saat ${b === best ? "best" : ""}"><span class="sl">${lbl(b)}</span><span class="sb"><span style="width:${Math.max(4, Math.round((b.n / maxN) * 100))}%"></span></span><span class="sp">%${pct(b)}</span><span class="muted small sn">${b.n} soru${b.sn ? ` · ${Math.round(b.sec / b.sn)} sn` : ""}</span></div>`).join("")}
      <div class="row small muted" style="gap:10px;flex-wrap:wrap;margin-top:8px">${W.map((w, i) => (w.n ? `<span>${GUN[i]} %${pct(w)} (${w.n})</span>` : "")).join("")}</div>
      <p class="muted small" style="margin-bottom:0">Çubuk: çözülen soru sayısı · yüzde: doğru oranı · sn: soru başına ortalama süre. Son 60 gün.</p></div>`;
  }

  // ------------------------------------------------------------ TEST DETAYI (hangi soru doğru/yanlış)
  function openTest(spec) { S.tv = spec; navPush(); render(); window.scrollTo(0, 0); }
  function questionMap() {
    if (S.qmap) return S.qmap;
    const m = {};
    for (const l of Object.values(S.lessons || {})) for (const q of [...(l.sorular || []), ...(l.zor || [])]) m[q.id] = q;
    for (const st of S.setler || []) for (const q of st.sorular || []) m[q.id] = q;
    return (S.qmap = m);
  }
  async function viewTest(v) {
    if (S.tv === "analiz") return viewAnaliz(v);
    if (S.tv === "aylik") return viewAylik(v);
    if (S.tv === "aile") return viewAile(v);
    v.innerHTML = `<div class="muted center">Test yükleniyor…</div>`;
    const [kind, a1, a2] = S.tv.split(":");
    let filter, task = null;
    if (kind === "task") {
      filter = `task_id=eq.${encodeURIComponent(a1)}`;
      task = (await rest(`tasks?select=id,kind,subject,outcome_code,due_date,note&id=eq.${encodeURIComponent(a1)}`))[0] || null;
    } else {
      const s0 = a2 + "T00:00:00Z", s1 = new Date(Date.parse(s0) + 864e5).toISOString();
      filter = `outcome_code=eq.${encodeURIComponent(a1)}&answered_at=gte.${s0}&answered_at=lt.${s1}`;
    }
    const [att] = await Promise.all([
      rest(`attempts?select=outcome_code,question_id,chosen,correct,spent_sec,hint_used,answered_at&student_id=eq.${sid()}&${filter}&order=answered_at`),
      loadLessons()]);
    const Q = questionMap();
    const code = task?.outcome_code || (kind === "oc" ? a1 : att[0]?.outcome_code);
    const o = code ? outcome(code) : null;
    const ok = att.filter((a) => a.correct).length, bad = att.length - ok, pct = att.length ? Math.round((ok / att.length) * 100) : 0;
    const secs = att.reduce((x, a) => x + (a.spent_sec || 0), 0), hints = att.filter((a) => a.hint_used > 0).length;
    const f = S.tvf || "hepsi";
    const shown = att.map((a, i) => [a, i]).filter(([a]) => f === "hepsi" || (f === "yanlis" ? !a.correct : a.correct));
    const when = att[0] ? new Date(att[0].answered_at) : null;
    const hm = (d) => d.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
    v.innerHTML = `
      <button class="link" id="back">‹ Geri</button>
      <div class="muted small" style="margin-top:6px">${esc(subjName(o?.subject || task?.subject))}${task ? " · " + esc(KIND[task.kind] || "Görev") : ""}${code ? " · " + esc(code) : ""}</div>
      <h1 style="font-size:1.25rem">${esc(o?.title || code || "Test")}</h1>
      ${when ? `<div class="muted small">${esc(fmtShort(ymd(when)))} · ${hm(when)}–${hm(new Date(att[att.length - 1].answered_at))}${secs ? ` · ${mins(secs)} dk` : ""}</div>` : ""}
      ${!att.length ? `<div class="card muted" style="margin-top:12px">Bu görevde soru çözülmemiş.</div>` : `
      <div class="grid2" style="margin-top:12px">
        <div class="card stat"><div class="muted small">Doğru</div><div class="big ok">${ok} / ${att.length}</div><div class="bar"><i class="${pct >= 70 ? "ok" : pct >= 50 ? "mid" : "bad"}" style="width:${pct}%"></i></div></div>
        <div class="card stat"><div class="muted small">Yanlış / boş</div><div class="big" style="color:var(--bad)">${bad}</div><div class="muted small">${hints ? `${hints} soruda ipucu kullandı` : "ipucu kullanmadı"}</div></div>
      </div>
      <div class="seg">${[["hepsi", `Tümü (${att.length})`], ["yanlis", `Yanlışlar (${bad})`], ["dogru", `Doğrular (${ok})`]].map(([k, t]) => `<button data-tf="${k}" class="${f === k ? "on" : ""}">${t}</button>`).join("")}</div>
      <div class="stack">${shown.length ? shown.map(([a, i]) => {
        const q = Q[a.question_id];
        const head = `<div class="row small"><b>Soru ${i + 1}</b><span class="pill ${a.correct ? "ok" : "bad"}">${a.correct ? "Doğru" : a.chosen ? "Yanlış" : "Boş"}</span>
          <span class="muted grow">${a.spent_sec ? `${a.spent_sec} sn` : ""}${a.hint_used ? ` · ${a.hint_used} ipucu` : ""}</span></div>`;
        if (!q) return `<div class="card qres ${a.correct ? "ok" : "bad"}">${head}<div class="muted small">Soru içeriği bulunamadı (${esc(a.question_id)}). İşaretlediği: ${esc(a.chosen || "—")}</div></div>`;
        return `<div class="card prose qres ${a.correct ? "ok" : "bad"}">${head}
          ${q.baglam ? `<blockquote>${md(q.baglam)}</blockquote>` : ""}${md(q.soru)}
          <div class="small">${Object.entries(q.secenekler).map(([k, t]) => {
            const right = k === q.dogru, mine = k === a.chosen;
            return `<div class="opt ${right ? "right" : mine ? "wrong" : ""}"><span><b>${k})</b> ${mdi(t)}</span>${right && mine ? `<span class="tag">✓ işaretlediği</span>` : right ? `<span class="tag">doğru cevap</span>` : mine ? `<span class="tag">✗ işaretlediği</span>` : ""}</div>`; }).join("")}</div>
          ${!a.chosen ? `<div class="small badtext" style="margin-top:6px">Bu soruyu boş bıraktı.</div>` : ""}
          ${!a.correct && q.yanilgi?.[a.chosen] ? `<div class="yan small">${ic("brain")} <b>Olası yanılgı (${esc(S.yanilgiKat?.[q.yanilgi[a.chosen][0]] || q.yanilgi[a.chosen][0])}):</b> ${esc(q.yanilgi[a.chosen][1])}</div>` : ""}
          <details${a.correct ? "" : " open"}><summary class="small">Çözüm</summary>${md(q.cozum)}</details></div>`;
      }).join("") : `<div class="card muted">Bu filtrede soru yok.</div>`}</div>
      ${task && bad ? `<button class="btn wide" id="rev" style="margin-top:12px">${ic("plus")} Bu konuya tekrar görevi ver</button>` : ""}
      <button class="btn wide" data-tv="analiz" style="margin-top:8px">${ic("search-check")} Tüm yanlışların analizi</button>`}`;
    v.querySelector("#back").onclick = () => { if ((history.state?.d || 0) > 0) history.back(); else { S.tv = null; render(); } };
    v.querySelectorAll("[data-tf]").forEach((b) => (b.onclick = () => { S.tvf = b.dataset.tf; viewTest(v); }));
    const rv = v.querySelector("#rev");
    if (rv) rv.onclick = () => editTask({ due_date: ymd(addDays(new Date(), 1)), kind: "tekrar", subject: task.subject, outcome_code: task.outcome_code, duration_min: 20, note: `Testte ${bad} yanlış vardı` });
  }

  function viewDers(v, L, st) {
    const l = L[S.dCode], o = outcome(S.dCode), x = st.by[S.dCode];
    const tab = S.dTab || "konu";
    const tabs = [["konu", "Konu"], ...(l.kartlar?.length ? [["kartlar", `Kartlar (${l.kartlar.length})`]] : []), ["ornek", `Örnekler (${l.ornekler.length})`], ["soru", `Sorular (${l.sorular.length})`]];
    v.innerHTML = `
      <button class="link" id="back">‹ ${esc(subjName(o?.subject))}</button>
      <div class="muted small" style="margin-top:6px">${esc(o?.theme || "")} · ${esc(l.kod)} · ~${l.sure_dk} dk</div>
      <h1 style="font-size:1.3rem">${esc(l.baslik)}</h1>
      <div class="card row small"><span class="grow">${x ? `Oğlunun bu konudaki sonucu: <b>${x.ok}/${x.n} doğru</b> · son ${esc(ago(x.last))}` : "Bu konuda henüz soru çözmedi."}</span>
        <button class="btn" id="assign">${ic("plus")} Görev ver</button></div>
      <div id="pvid"></div>
      <div class="seg">${tabs.map(([k, t]) => `<button data-dt="${k}" class="${tab === k ? "on" : ""}">${t}</button>`).join("")}</div>
      <div id="dpane"></div>`;
    const pane = v.querySelector("#dpane");
    if (tab === "konu") pane.innerHTML = `<div class="card prose">${md(l.konu)}</div>`;
    else if (tab === "kartlar") pane.innerHTML = `<div class="stack">${l.kartlar.map((k) => `<details class="card"><summary class="prose"><b>${mdi(k.on)}</b></summary><div class="prose">${md(k.arka)}</div></details>`).join("")}</div>`;
    else if (tab === "ornek") pane.innerHTML = `<div class="stack">${l.ornekler.map((e, i) => `<div class="card prose"><div class="muted small">Örnek ${i + 1}</div><b>${esc(e.baslik)}</b>${md(e.soru)}
        <ol>${e.adimlar.map((a) => `<li>${md(a)}</li>`).join("")}</ol><div class="pill ok" style="display:inline-block">Cevap</div> ${md(e.cevap)}</div>`).join("")}</div>`;
    else pane.innerHTML = `<div class="stack">${[...l.sorular, ...(l.zor || [])].map((q, i) => { const y = st.recentById?.[q.id];
        return `<div class="card prose"><div class="muted small">${i < l.sorular.length ? `Soru ${i + 1} · zorluk ${q.zorluk}` : `Zor soru ${i + 1 - l.sorular.length}`}</div>${q.baglam ? `<blockquote>${md(q.baglam)}</blockquote>` : ""}${md(q.soru)}
        <div class="stack small">${Object.entries(q.secenekler).map(([k, t]) => `<div class="${k === q.dogru ? "rightopt" : ""}"><b>${k})</b> ${mdi(t)}</div>`).join("")}</div>
        <details><summary class="small">Çözüm</summary>${md(q.cozum)}</details></div>`; }).join("")}</div>`;
    v.querySelector("#back").onclick = () => { if ((history.state?.d || 0) > 0) history.back(); else { S.dCode = null; viewDersler(v); } };
    v.querySelectorAll("[data-dt]").forEach((b) => (b.onclick = () => { S.dTab = b.dataset.dt; viewDers(v, L, st); }));
    v.querySelector("#assign").onclick = () => editTask({ due_date: ymd(addDays(new Date(), 1)), kind: "konu", subject: o.subject, outcome_code: S.dCode, duration_min: l.sure_dk || 25, note: null });
    renderPVideos(v.querySelector("#pvid"), S.dCode);
  }
  // Faz I-51: derse video bağlantısı ekleme (öğrenci konu sayfasında "Ailenin önerdiği video" olarak görür)
  const ytId = (u) => { const m = String(u).match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/); return m ? m[1] : null; };
  async function renderPVideos(el, code) {
    let rows;
    try { rows = await rest(`lesson_videos?select=id,title,url,created_at&outcome_code=eq.${code}&order=created_at.desc`); }
    catch (e) { if (el.isConnected) el.innerHTML = /lesson_videos|find the table|does not exist|404/.test(e.message) ? "" : `<div class="card small muted">Videolar yüklenemedi.</div>`; return; }
    if (!el.isConnected) return;
    el.innerHTML = `<details class="card" ${rows.length ? "open" : ""}><summary><b>${ic("play")} Videolar (${rows.length})</b> <span class="muted small">— oğlun bu konunun sayfasında görür</span></summary>
      <div class="stack" style="margin-top:8px">${rows.map((r) => `<div class="row small" style="gap:8px">${ytId(r.url) ? `<img src="https://i.ytimg.com/vi/${ytId(r.url)}/default.jpg" alt="" style="width:64px;border-radius:6px">` : ic("link")}
        <a class="grow" href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.title)}</a><button class="btn ghost small" data-vdel="${r.id}">${ic("trash-2")}</button></div>`).join("") || `<div class="muted small">Henüz video yok. YouTube'da ya da MEBİ'de beğendiğin bir konu anlatımının bağlantısını ekleyebilirsin.</div>`}</div>
      <div class="stack" style="margin-top:10px"><input id="vt" maxlength="120" placeholder="Başlık (ör. Rasyonel sayılar – konu anlatımı)"><input id="vu" type="url" maxlength="500" placeholder="https://www.youtube.com/watch?v=…">
        <button class="btn primary" id="vadd">${ic("plus")} Video ekle</button></div></details>`;
    el.querySelectorAll("[data-vdel]").forEach((b) => (b.onclick = async () => {
      if (!confirm("Bu video bağlantısı silinsin mi?")) return;
      try { await rest(`lesson_videos?id=eq.${b.dataset.vdel}`, { method: "DELETE" }); renderPVideos(el, code); } catch (e) { toast("Silinemedi: " + e.message); }
    }));
    el.querySelector("#vadd").onclick = async () => {
      const title = el.querySelector("#vt").value.trim(), url = el.querySelector("#vu").value.trim();
      if (!title) return toast("Başlık yaz");
      if (!/^https:\/\/\S+$/.test(url)) return toast("Bağlantı https:// ile başlamalı");
      try { await rest("lesson_videos", { method: "POST", body: [{ family_id: S.me.family_id, outcome_code: code, title, url, created_by: S.me.id }], prefer: "return=minimal" }); toast("Video eklendi"); renderPVideos(el, code); }
      catch (e) { toast("Eklenemedi: " + e.message); }
    };
  }

  // ------------------------------------------------------------ OKUL: ödevler, okuma, odak
  async function viewOkul(v) {
    const seg = S.okulSeg || "odev";
    const segHtml = `<div class="seg">${[["odev", "Ödev ve okuma"], ["karne", "Notlar ve karne"]].map(([k, t]) => `<button data-os="${k}" class="${seg === k ? "on" : ""}">${t}</button>`).join("")}</div>`;
    const bindSeg = () => v.querySelectorAll("[data-os]").forEach((b) => (b.onclick = () => { S.okulSeg = b.dataset.os; viewOkul(v); }));
    if (seg === "karne") { v.innerHTML = segHtml + `<div id="karne"></div>`; bindSeg(); return viewKarne(v.querySelector("#karne")); }
    const t = today(), ws = ymd(monday(new Date()));
    const since14 = new Date(Date.now() - 14 * 864e5).toISOString();
    const [hw, rd, fs] = await Promise.all([
      rest(`homework?select=id,subject,title,details,due_date,created_by,done_at&student_id=eq.${sid()}&or=(done_at.is.null,done_at.gte.${encodeURIComponent(since14)})&order=due_date`),
      rest(`reading_log?select=id,read_on,book_title,author,pages,minutes,note,finished&student_id=eq.${sid()}&order=read_on.desc,id.desc&limit=60`),
      rest(`focus_sessions?select=started_at,minutes,completed&student_id=eq.${sid()}&started_at=gte.${ws}T00:00:00&order=started_at`),
    ]);
    const open = hw.filter((h) => !h.done_at), done = hw.filter((h) => h.done_at);
    const rdWeek = rd.filter((r) => r.read_on >= ws);
    const fsDone = fs.filter((f) => f.completed);
    const subjects = S.data.curricula.filter((c) => c.grade === S.student.grade);
    const hf = (await rest(`student_state?select=value&student_id=eq.${sid()}&key=eq.odevfoto`).catch(() => []))[0]?.value || {};
    const hwRow = (h) => {
      const late = !h.done_at && h.due_date < t;
      return `<div class="card row ${late ? "warn" : ""}"><button class="icon sm" data-hwt="${h.id}" data-v="${h.done_at ? 0 : 1}" title="Tamamlandı">${h.done_at ? ic("square-check-big") : ic("square")}</button>
        <div class="grow"><b style="${h.done_at ? "text-decoration:line-through;opacity:.6" : ""}">${esc(h.title)}</b>${hf[h.id]?.p && !hf[h.id].del ? ` <button class="link small" data-hwf="${esc(hf[h.id].p)}">${ic("image")} fotoğraf</button><div></div>` : ""}
          <div class="muted small">${h.subject ? esc(subjName(h.subject)) + " · " : ""}teslim ${esc(fmtShort(h.due_date))}${late ? " · gecikti" : ""}${h.done_at ? " · bitti " + esc(ago(h.done_at)) : ""}${h.created_by === S.me.id ? "" : h.created_by === sid() ? " · kendisi ekledi" : ""}</div>
          ${h.details ? `<div class="small">${esc(h.details)}</div>` : ""}</div>
        <button class="icon sm" data-hwd="${h.id}" title="Sil">${ic("trash-2")}</button></div>`;
    };
    v.innerHTML = segHtml + `
      <div class="grid2">
        <div class="card stat"><div class="muted small">Açık ödev</div><div class="big">${open.length}</div><div class="muted small">${open.filter((h) => h.due_date < t).length} gecikmiş</div></div>
        <div class="card stat"><div class="muted small">Bu hafta okuma</div><div class="big">${rdWeek.reduce((a, r) => a + r.pages, 0)} sf</div><div class="muted small">${rdWeek.reduce((a, r) => a + r.minutes, 0)} dk</div></div>
        <div class="card stat"><div class="muted small">Bu hafta odak</div><div class="big">${fsDone.length} tur</div><div class="muted small">${fs.reduce((a, f) => a + f.minutes, 0)} dk</div></div>
        <div class="card stat"><div class="muted small">Bitirilen kitap</div><div class="big">${new Set(rd.filter((r) => r.finished).map((r) => r.book_title.toLocaleLowerCase("tr"))).size}</div><div class="muted small">son kayıtlarda</div></div>
      </div>
      <h2>${ic("notebook-pen")} Ödevler</h2>
      <details class="card"><summary><b>${ic("plus")} Ödev ekle</b></summary>
        <form id="hf" class="stack" style="margin-top:10px">
          <label>Ders<select name="subject"><option value="">—</option>${subjects.map((c) => `<option value="${esc(c.subject)}">${esc(c.subject_name)}</option>`).join("")}</select></label>
          <label>Ödev<input name="title" maxlength="200" required placeholder="ör. Sayfa 42, 1–10"></label>
          <label>Açıklama<textarea name="details" maxlength="2000" rows="2"></textarea></label>
          <label>Teslim tarihi<input type="date" name="due" required value="${ymd(addDays(new Date(), 1))}"></label>
          <button class="btn primary">Ekle</button>
        </form></details>
      <div class="stack">${open.map(hwRow).join("") || `<div class="card muted">Açık ödev yok.</div>`}</div>
      ${done.length ? `<details class="card"><summary>Tamamlananlar (${done.length})</summary><div class="stack" style="margin-top:8px">${done.map(hwRow).join("")}</div></details>` : ""}
      <h2>${ic("book-open-text")} Okuma günlüğü</h2>
      <div class="stack">${rd.slice(0, 30).map((r) => `<div class="card"><div class="row"><b class="grow">${esc(r.book_title)}</b><span class="small muted">${esc(fmtShort(r.read_on))}</span></div>
        <div class="muted small">${r.author ? esc(r.author) + " · " : ""}${r.pages} sayfa · ${r.minutes} dk${r.finished ? " · bitirdi" : ""}</div>
        ${r.note ? `<div class="small">${ic("message-square")} ${esc(r.note)}</div>` : ""}</div>`).join("") || `<div class="card muted">Henüz okuma kaydı yok.</div>`}</div>`;
    bindSeg();
    v.querySelector("#hf").onsubmit = async (ev) => {
      ev.preventDefault();
      const f = ev.target;
      try {
        await rest("homework", { method: "POST", prefer: "return=minimal", body: { student_id: sid(), created_by: S.me.id,
          subject: f.subject.value || null, title: f.title.value.trim(), details: f.details.value.trim() || null, due_date: f.due.value } });
        toast("Ödev eklendi"); viewOkul(v);
      } catch (e) { toast(e.message, true); }
    };
    v.querySelectorAll("[data-hwf]").forEach((b) => (b.onclick = async () => {
      const box = b.nextElementSibling; if (box.innerHTML) { box.innerHTML = ""; return; }
      const u = await storageSign(b.dataset.hwf); if (!u) return toast("Fotoğraf açılamadı", true);
      box.innerHTML = `<img src="${esc(u)}" alt="Ödev fotoğrafı" style="max-width:100%;border-radius:10px;margin:6px 0">`;
    }));
    v.querySelectorAll("[data-hwt]").forEach((b) => (b.onclick = async () => {
      await rest(`homework?id=eq.${b.dataset.hwt}`, { method: "PATCH", prefer: "return=minimal", body: { done_at: b.dataset.v === "1" ? new Date().toISOString() : null } });
      viewOkul(v);
    }));
    v.querySelectorAll("[data-hwd]").forEach((b) => (b.onclick = async () => {
      if (!confirm("Ödev silinsin mi?")) return;
      await rest(`homework?id=eq.${b.dataset.hwd}`, { method: "DELETE", prefer: "return=minimal" });
      viewOkul(v);
    }));
  }

  // Oğlunun telefonu: uygulama kendi denetimini gönderir (state "denetim"). kisa=true → Özet'te yalnız sorun varsa görünür
  async function renderTelefon(el, kisa) {
    const D = (await rest(`student_state?select=key,value&student_id=eq.${sid()}&key=eq.denetim`).catch(() => null))?.find?.((x) => x.key === "denetim")?.value || {};
    if (!el?.isConnected) return;
    const t = D.tel, e = D.el || {}, B = { acik: [1, "Açık"], "izin-yok": [0, "Kapalı. Oğlun Bugün ekranında Aç'a dokunsun."], engelli: [0, "Engelli. Telefon ayarlarından ClasssRoom bildirimlerine izin verilmeli."], desteklenmiyor: [0, "Desteklenmiyor. Uygulamayı Chrome ya da APK ile açın."] };
    if (kisa) {
      if (!t || (B[t.b]?.[0] !== 0 && t.i)) return;
      el.innerHTML = `<div class="card warn row"><span class="grow small">${ic("smartphone")} <b>Oğlunun telefonu:</b> ${B[t.b]?.[0] === 0 ? "bildirimler gelmiyor" : "dersler internetsiz açılmıyor"}.</span><button class="link small" id="telg">Bak</button></div>`;
      el.querySelector("#telg").onclick = () => document.querySelector('[data-tab="ayar"]')?.click(); return;
    }
    const sat = (ad, d, n) => `<div class="row small" style="padding:6px 0"><span class="pill ${d === 1 ? "ok" : d === 0 ? "bad" : ""}">${d === 1 ? ic("check") : d === 0 ? "!" : "?"}</span><span class="grow"><b>${ad}</b> <span class="muted">${n}</span></span></div>`;
    const el_ = (k, ok, yok) => [e[k] ?? null, e[k] === 1 ? ok : e[k] === 0 ? yok : "Denenmedi"];
    el.innerHTML = `${t ? sat("Bildirim", e.b === 0 ? 0 : B[t.b]?.[0] ?? null, e.b === 0 ? "İzin var ama deneme bildirimi görünmedi" : B[t.b]?.[1] || "Bakılamadı") + sat("İnternetsiz çalışma", t.i, t.i ? "Hazır" : "Dersler henüz inmedi") + (t.bos != null && t.bos < 100 ? sat("Boş yer", 0, `${t.bos} MB kaldı`) : "") : `<div class="small">Bilgi, oğlun uygulamayı bir sonraki açışında gelir.</div>`}
      ${sat("Mikrofon", ...el_("m", "Çalışıyor", "Çalışmıyor"))}${sat("İngilizce ses", ...el_("s", "Çalışıyor", "Duyulmuyor"))}${sat("Ödev fotoğrafı", ...el_("f", "Çalışıyor", "Çalışmıyor"))}
      <p class="muted small" style="margin:6px 0">Son üçü için oğlun kendi uygulamasında <b>Ayar › Telefon denetimi</b>'ne dokunsun; bir dakika sürer.${t ? ` Son bakış: ${esc(ago(new Date(t.at).toISOString()))}.` : ""}</p>
      <button class="btn block" id="teld">${ic("bell")} Telefonuna deneme bildirimi gönder</button>`;
    el.querySelector("#teld").onclick = async (ev) => {
      const b = ev.currentTarget; b.disabled = true;
      try { await rest("parent_notes", { method: "POST", prefer: "return=minimal", body: { student_id: sid(), author_id: S.me.id, body: "Deneme bildirimi. Gördüysen dokunup “Gördüm” de." } }); b.innerHTML = `${ic("check")} Gönderildi`; toast("Görünce Özet'te “Gördü” yazar"); }
      catch (x) { b.disabled = false; toast(x.message, true); }
    };
  }
  // ------------------------------------------------------------ KONTROL
  async function viewAyar(v) {
    const c = (await rest(`controls?select=*&student_id=eq.${sid()}`))[0];
    const hm = (t) => t.slice(0, 5);
    v.innerHTML = `
      <h2>Öğrenci uygulaması kontrolleri (telefon)</h2>
      <form class="card stack" id="cf">
        <label>Günlük süre sınırı (dk, 0 = sınırsız)<input type="number" name="daily_limit_min" min="0" max="600" step="5" value="${c.daily_limit_min}"></label>
        <div class="grid2"><label>Başlangıç saati<input type="time" name="allowed_from" value="${hm(c.allowed_from)}"></label>
          <label>Bitiş saati<input type="time" name="allowed_until" value="${hm(c.allowed_until)}"></label></div>
        <label class="sw"><input type="checkbox" name="allow_free_study" ${c.allow_free_study ? "checked" : ""}> Program dışı konu açabilir (serbest çalışma)</label>
        <label class="sw"><input type="checkbox" name="show_answers" ${c.show_answers ? "checked" : ""}> Test sonunda çözümleri göster</label>
        <label class="sw"><input type="checkbox" name="auto_review" ${c.auto_review !== false ? "checked" : ""}> Testte %60 altı → ertesi güne otomatik tekrar görevi</label>
        <h2 style="margin:8px 0 0">${ic("gift")} Haftalık ödül</h2>
        <div class="grid2"><label>Hedef (görev/hafta, 0 = kapalı)<input type="number" name="reward_goal_tasks" min="0" max="100" value="${c.reward_goal_tasks ?? 0}"></label>
          <label>Ödül<input name="reward_text" maxlength="120" value="${esc(c.reward_text || "")}" placeholder="ör. +30 dk oyun"></label></div>
        <h2 style="margin:8px 0 0">${ic("bell")} Hatırlatma (öğrencinin telefonuna)</h2>
        <label class="sw"><input type="checkbox" name="reminder_on" ${c.reminder_on !== false ? "checked" : ""}> Her gün hatırlat (bitmemiş görev / yaklaşan ödev varsa)</label>
        <label>Hatırlatma saati<input type="time" name="reminder_time" value="${hm(c.reminder_time || "16:00")}"></label>
        <h2 style="margin:8px 0 0">${ic("timer")} Odak modu</h2>
        <div class="grid2"><label>Çalışma (dk)<input type="number" name="focus_min" min="10" max="60" value="${c.focus_min ?? 25}"></label>
          <label>Mola (dk)<input type="number" name="break_min" min="3" max="30" value="${c.break_min ?? 5}"></label></div>
        <h2 style="margin:8px 0 0">${ic("palmtree")} Tatil / yarıyıl modu</h2>
        <div class="grid2"><label>Başlangıç<input type="date" name="vacation_from" value="${esc(c.vacation_from || "")}"></label>
          <label>Bitiş<input type="date" name="vacation_until" value="${esc(c.vacation_until || "")}"></label></div>
        <label>Tatilde günlük süre sınırı (dk)<input type="number" name="vacation_limit_min" min="0" max="600" step="5" value="${c.vacation_limit_min ?? 60}"></label>
        <div class="row" style="gap:6px;flex-wrap:wrap">${takvim().filter((x) => x.tur === "okul" && x.u >= today()).slice(0, 3).map((x) => `<button type="button" class="btn sm" data-vac="${x.f}|${x.u}">${esc(x.ad.split(" (")[0])} (${esc(fmtShort(x.f))}–${esc(fmtShort(x.u))})</button>`).join("")}<button type="button" class="btn sm" data-vac="|">Kapat</button></div>
        <p class="muted small">Tatilde günlük süre bu sınırla değişir; otomatik cuma denemesi verilmez.</p>
        <label class="sw"><input type="checkbox" name="weekly_mini" ${c.weekly_mini !== false ? "checked" : ""}> Her cuma otomatik 20 soruluk karma mini deneme görevi</label>
        <p class="muted small">Son değişiklik: ${esc(ago(c.updated_at))}. Telefondaki uygulama açılınca ya da en geç birkaç dakika içinde uygulanır.</p>
        <button class="btn primary">Kaydet</button>
      </form>
      <h2>${ic("smartphone")} Oğlunun telefonu</h2>
      <div class="card" id="tel"><div class="muted small">Yükleniyor…</div></div>
      <h2>${ic("moon")} Görünüm</h2>
      <div class="card"><div class="seg" style="margin:0">${[["oto", "Telefona uy"], ["acik", "Açık"], ["koyu", "Koyu"]].map(([k, t]) => `<button type="button" data-tema="${k}">${t}</button>`).join("")}</div><p class="muted small" style="margin:8px 0 0">Yalnız bu telefon için.</p></div>
      <h2>${ic("bell")} Bana gelen bildirimler</h2>
      <form class="card stack" id="npf">
        <label class="sw"><input type="checkbox" name="task"> Görev tamamlanınca</label>
        <label class="sw"><input type="checkbox" name="homework"> Okul ödevi bitince</label>
        <label class="sw"><input type="checkbox" name="weekly"> Pazar akşamı haftalık özet</label>
        <p class="muted small">Bu ayar yalnız senin telefonun için; diğer ebeveyn kendi ayarını yapar.</p>
      </form>
      <h2>${ic("hard-drive-download")} Yedek</h2>
      <div class="card row"><div class="grow small">Tüm program, sonuç, ödev ve okuma kayıtlarını tek bir JSON dosyası olarak indir. Ayda bir önerilir.<br><span class="muted">Son yedek: ${esc(localStorage.getItem("cr.parent.backup") ? ago(JSON.parse(localStorage.getItem("cr.parent.backup"))) : "hiç")}</span></div>
        <button class="btn" id="bk">Yedek indir</button></div>
      <h2>${ic("gift")} Ödül mağazası</h2>
      <div class="card stack" id="shop"><div class="muted small">Yükleniyor…</div></div>
      <h2>${ic("share-2")} Öğretmenle paylaş</h2>
      <div class="card stack" id="share"><div class="muted small">Yükleniyor…</div></div>
      <h2>${ic("shield-check")} Güvenlik</h2>
      <div class="card stack" id="sec"><div class="muted small">Yükleniyor…</div></div>
      <div id="errlog"></div>
      <details class="card"><summary><b>${ic("sparkles")} Ne yeni?</b></summary>${yeniHtml()}</details>
      <h2>Hesap</h2>
      <div class="card row"><div class="grow">${esc(S.me.display_name)}<div class="muted small">ebeveyn</div></div><button class="btn" id="lo">Çıkış</button></div>
      <p class="muted small center-t">İçerik sürümü ${esc(S.data.version || "?")} · ${Object.keys(S.data.ready).length} konu hazır</p>`;
    v.querySelector("#lo").onclick = logout;
    v.querySelector("#bk").onclick = backup;
    renderShop(v.querySelector("#shop"));
    renderShare(v.querySelector("#share"));
    renderSecurity(v.querySelector("#sec")).catch((e) => (v.querySelector("#sec").innerHTML = `<div class="err small">${esc(e.message)}</div>`));
    renderErrLog(v.querySelector("#errlog"));
    v.querySelectorAll("[data-vac]").forEach((b) => (b.onclick = () => {
      const [f, u] = b.dataset.vac.split("|"), form = v.querySelector("#cf");
      form.vacation_from.value = f; form.vacation_until.value = u;
    }));
    const np = (await rest(`notify_prefs?select=task,homework,weekly&user_id=eq.${S.me.id}`).catch(() => []))[0] || { task: true, homework: true, weekly: true };
    const npf = v.querySelector("#npf");
    for (const k of ["task", "homework", "weekly"]) {
      npf[k].checked = np[k] !== false;
      npf[k].onchange = async () => {
        try {
          await rest("notify_prefs?on_conflict=user_id", { method: "POST", prefer: "resolution=merge-duplicates,return=minimal",
            body: [{ user_id: S.me.id, task: npf.task.checked, homework: npf.homework.checked, weekly: npf.weekly.checked }] });
          toast("Bildirim tercihi kaydedildi");
        } catch (e) { toast(e.message, true); }
      };
    }
    renderTelefon(v.querySelector("#tel"));
    v.querySelectorAll("[data-tema]").forEach((b) => (b.onclick = () => temaYaz(b.dataset.tema))); temaUygula();
    v.querySelector("#cf").onsubmit = async (ev) => {
      ev.preventDefault();
      const f = ev.target;
      try {
        await rest(`controls?student_id=eq.${sid()}`, { method: "PATCH", prefer: "return=minimal", body: {
          daily_limit_min: +f.daily_limit_min.value, allowed_from: f.allowed_from.value, allowed_until: f.allowed_until.value,
          allow_free_study: f.allow_free_study.checked, show_answers: f.show_answers.checked, auto_review: f.auto_review.checked,
          reward_goal_tasks: +f.reward_goal_tasks.value || 0, reward_text: f.reward_text.value.trim() || null,
          reminder_on: f.reminder_on.checked, reminder_time: f.reminder_time.value || "16:00",
          focus_min: Math.min(60, Math.max(10, +f.focus_min.value || 25)), break_min: Math.min(30, Math.max(3, +f.break_min.value || 5)),
          vacation_from: f.vacation_from.value || null, vacation_until: f.vacation_until.value || f.vacation_from.value || null,
          vacation_limit_min: Math.min(600, Math.max(0, +f.vacation_limit_min.value || 0)), weekly_mini: f.weekly_mini.checked, updated_by: S.me.id } });
        toast("Kaydedildi");
      } catch (e) { toast(e.message, true); }
    };
  }

  // ------------------------------------------------------------ ÖDÜL MAĞAZASI (ebeveyn tanımlar)
  const GUNLUK_PUAN = 40;  // görev 20 + ödev 10 + 5 doğru cevap 10
  const ODUL_SABLON = [["+30 dk oyun", 120], ["Akşam yemeğini sen seç", 160], ["Film gecesi", 200], ["Hafta sonu 1 saat geç yatma", 200], ["Bir ev işinden muafiyet", 160], ["Kitap ya da dergi", 400], ["Arkadaşlarla buluşma", 400], ["Sinema", 600]];
  async function renderShop(box) {
    const [items, pts] = await Promise.all([
      rest(`reward_items?select=id,title,cost,active&student_id=eq.${sid()}&order=cost`).catch(() => []),
      rest("rpc/points_summary", { method: "POST", body: { p_student: sid() } }).catch(() => null)]);
    const sab = ODUL_SABLON.map(([t, c], i) => [t, c, i]).filter(([t]) => !items.some((x) => x.title === t));
    box.innerHTML = `
      <div class="muted small">Öğrenci görev, doğru cevap, odak, ödev, okuma ve denemeden puan kazanır (görev 20, doğru 2, odak turu 10, ödev 10, okuma 5 dk'da 1, deneme 15).
        ${pts ? `Şu an <b>${pts.balance}</b> harcanabilir puanı var (toplam ${pts.earned}, seviye ${pts.level}).` : ""}</div>
      ${items.map((it) => `<div class="row"><label class="sw grow"><input type="checkbox" data-act="${it.id}" ${it.active ? "checked" : ""}> <b>${esc(it.title)}</b> · ${it.cost} puan</label>
        <button class="icon sm" data-idel="${it.id}" title="Sil">${ic("trash-2")}</button></div>`).join("") || `<div class="muted small">Henüz ödül yok. Hazır ödüllerden birine dokun ya da kendin yaz.</div>`}
      ${sab.length ? `<div class="small" style="margin-top:4px"><b>Hazır ödüller</b> <span class="muted">Her gün görevini, ödevini ve 10 dakikasını yapan yaklaşık ${GUNLUK_PUAN} puan toplar.</span></div>
      <div class="sablon">${sab.map(([t, c, i]) => `<button type="button" class="btn small" data-sab="${i}">＋ ${esc(t)} <span class="muted">${c} puan · ~${Math.ceil(c / GUNLUK_PUAN)} gün</span></button>`).join("")}</div>` : ""}
      <form id="if" class="row" style="gap:8px"><input name="t" maxlength="80" required placeholder="Ödül (ör. Sinema)" class="grow"><input name="c" type="number" min="10" max="100000" step="10" required placeholder="Puan" style="width:90px"><button class="btn primary">Ekle</button></form>`;
    box.querySelectorAll("[data-sab]").forEach((b) => (b.onclick = async () => {
      const [t, c] = ODUL_SABLON[+b.dataset.sab]; b.disabled = true;
      try { await rest("reward_items", { method: "POST", prefer: "return=minimal", body: { student_id: sid(), title: t, cost: c } }); toast(`“${t}” eklendi`); renderShop(box); }
      catch (e) { b.disabled = false; toast(e.message, true); }
    }));
    box.querySelector("#if").onsubmit = async (ev) => {
      ev.preventDefault();
      try { await rest("reward_items", { method: "POST", prefer: "return=minimal", body: { student_id: sid(), title: ev.target.t.value.trim(), cost: +ev.target.c.value } }); renderShop(box); }
      catch (e) { toast(e.message, true); }
    };
    box.querySelectorAll("[data-act]").forEach((c) => (c.onchange = () => rest(`reward_items?id=eq.${c.dataset.act}`, { method: "PATCH", prefer: "return=minimal", body: { active: c.checked } }).catch((e) => toast(e.message, true))));
    box.querySelectorAll("[data-idel]").forEach((b) => (b.onclick = async () => {
      if (!confirm("Ödül silinsin mi?")) return;
      await rest(`reward_items?id=eq.${b.dataset.idel}`, { method: "DELETE", prefer: "return=minimal" }); renderShop(box);
    }));
  }

  // ------------------------------------------------------------ ÖĞRETMEN BAĞLANTISI (salt okunur, süreli)
  const shareUrl = (t) => new URL(`ogretmen.html#t=${t}`, location.href).href;
  async function renderShare(box) {
    const links = await rest(`share_links?select=token,label,created_at,expires_at,revoked&student_id=eq.${sid()}&order=created_at.desc`).catch(() => []);
    const live = links.filter((l) => !l.revoked && Date.parse(l.expires_at) > Date.now());
    box.innerHTML = `
      <div class="muted small">Öğretmen, bağlantıyla son 30 günün özetini (ders başarısı, zayıf konular, ödev ve okuma) görür; hiçbir şeyi değiştiremez. Bağlantı 30 gün geçerlidir, istediğin an kapatabilirsin.</div>
      ${live.map((l) => `<div class="row small"><span class="grow"><b>${esc(l.label || "Bağlantı")}</b><br><span class="muted">${esc(fmtShort(l.expires_at.slice(0, 10)))} tarihine kadar</span></span>
        <button class="btn sm" data-cp="${l.token}">${ic("copy")} Kopyala</button><button class="btn sm" data-rv="${l.token}">Kapat</button></div>`).join("")}
      <form id="sf" class="row" style="gap:8px"><input name="l" maxlength="80" placeholder="ör. Matematik öğretmeni" class="grow"><button class="btn primary">Bağlantı oluştur</button></form>`;
    const give = async (t) => {
      const url = shareUrl(t);
      if (navigator.share) { try { await navigator.share({ title: `${S.student.display_name} – ClasssRoom raporu`, url }); return; } catch (_) {} }
      try { await navigator.clipboard.writeText(url); toast("Bağlantı kopyalandı"); } catch (_) { prompt("Bağlantı:", url); }
    };
    box.querySelector("#sf").onsubmit = async (ev) => {
      ev.preventDefault();
      try {
        const r = await rest("share_links", { method: "POST", prefer: "return=representation", body: { student_id: sid(), label: ev.target.l.value.trim() || null } });
        await renderShare(box); give(r[0].token);
      } catch (e) { toast(e.message, true); }
    };
    box.querySelectorAll("[data-cp]").forEach((b) => (b.onclick = () => give(b.dataset.cp)));
    box.querySelectorAll("[data-rv]").forEach((b) => (b.onclick = async () => {
      if (!confirm("Bu bağlantı kapatılsın mı? Öğretmen artık raporu açamaz.")) return;
      await rest(`share_links?token=eq.${b.dataset.rv}`, { method: "PATCH", prefer: "return=minimal", body: { revoked: true } }); renderShare(box);
    }));
  }

  // ------------------------------------------------------------ YEDEK: ailenin tüm kayıtları tek JSON dosyası
  async function backup(ev) {
    const btn = ev?.target?.closest?.("button");
    if (btn) { btn.disabled = true; btn.textContent = "Hazırlanıyor…"; }
    const q = sid();
    const T = {
      profiles: `profiles?select=*&family_id=eq.${S.me.family_id}`,
      controls: `controls?select=*&student_id=eq.${q}`,
      plans: `plans?select=*&student_id=eq.${q}`,
      tasks: `tasks?select=*&student_id=eq.${q}`,
      task_progress: `task_progress?select=*&student_id=eq.${q}`,
      attempts: `attempts?select=*&student_id=eq.${q}&order=id`,
      study_sessions: `study_sessions?select=*&student_id=eq.${q}`,
      deneme_results: `deneme_results?select=*&student_id=eq.${q}`,
      school_exams: `school_exams?select=*&student_id=eq.${q}`,
      homework: `homework?select=*&student_id=eq.${q}`,
      reading_log: `reading_log?select=*&student_id=eq.${q}`,
      focus_sessions: `focus_sessions?select=*&student_id=eq.${q}`,
      reward_claims: `reward_claims?select=*&student_id=eq.${q}`,
      student_state: `student_state?select=*&student_id=eq.${q}`,
      parent_notes: `parent_notes?select=*&student_id=eq.${q}`,
      question_reports: `question_reports?select=*&student_id=eq.${q}`,
      ...Object.fromEntries(["school_courses", "school_grades", "reward_items", "reward_requests", "help_requests", "student_settings", "presence", "audit_log"].map((t) => [t, `${t}?select=*&student_id=eq.${q}`])),
      ...Object.fromEntries(["family_quiz", "lesson_videos"].map((t) => [t, `${t}?select=*&family_id=eq.${S.me.family_id}`])),
    };
    const eksik = [];
    const out = { app: "ClasssRoom", created_at: new Date().toISOString(), student: S.student.display_name, tables: {} };
    for (const [k, p] of Object.entries(T)) {
      const rows = [];
      for (let off = 0; ; off += 1000) {
        let r; try { r = await rest(`${p}&limit=1000&offset=${off}`); } catch (_) { eksik.push(k); break; }
        rows.push(...r); if (r.length < 1000) break;
      }
      out.tables[k] = rows;
    }
    if (eksik.length) { // yarım yedek, yedek sanılmasın
      toast(`Yedek alınamadı: ${eksik.length} bölüm okunamadı. İnterneti denetleyip yeniden dene.`);
      if (btn) { btn.disabled = false; btn.textContent = "Yedek indir"; }
      return;
    }
    const blob = new Blob([JSON.stringify(out)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `classroom-yedek-${today()}.json`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    localStorage.setItem("cr.parent.backup", JSON.stringify(new Date().toISOString()));
    toast(`Yedek indirildi (${Object.values(out.tables).reduce((n, r) => n + r.length, 0)} kayıt)`);
    if (btn) { btn.disabled = false; btn.textContent = "Yedek indir"; }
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
      const show = (title, body, tag, url) => (reg ? reg.showNotification(title, { body, tag, icon: "icon-192.png", data: { url: url || "./" } }) : new Notification(title, { body }));
      if (done.length) show("Görev tamamlandı", `${S.student.display_name} ${done.length} görevi bitirdi.`, "done");
      const by = {};
      att.forEach((a) => { (by[a.outcome_code] ||= { ok: 0, n: 0, day: a.answered_at.slice(0, 10) }); by[a.outcome_code].n++; if (a.correct) by[a.outcome_code].ok++; });
      for (const [k, x] of Object.entries(by)) if (x.n >= 3) show("Test sonucu", `${outcome(k)?.title || k}: ${x.ok}/${x.n} doğru · dokun, cevapları gör`, "test-" + k, `./#test=oc:${k}:${x.day}`);
    } catch (_) {}
  }

  boot();
})();
