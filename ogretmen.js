// ClasssRoom – öğretmen için salt okunur rapor sayfası.
// Bağlantı: ogretmen.html#t=<jeton>  (jeton adres çubuğunun # kısmında; sunucu kayıtlarına düşmez)
(function () {
  const CFG = window.CR_CONFIG, $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (d) => new Date(d).toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" });
  const pill = (ok, n) => { const p = Math.round((ok / n) * 100); return `<span class="pill ${p >= 70 ? "ok" : p >= 50 ? "mid" : "bad"}">%${p} · ${ok}/${n}</span>`; };
  async function main() {
    const t = new URLSearchParams(location.hash.slice(1)).get("t") || "";
    const v = $("v");
    if (!/^[0-9a-f]{64}$/.test(t)) { v.innerHTML = `<div class="center"><div class="card">Bağlantı geçersiz.</div></div>`; return; }
    let R, D;
    try {
      [R, D] = await Promise.all([
        fetch(`${CFG.url}/functions/v1/share?t=${t}`).then((r) => r.json()),
        fetch("data.json").then((r) => r.json()).catch(() => ({ curricula: [] }))]);
    } catch (e) { v.innerHTML = `<div class="center"><div class="card">Rapor alınamadı. İnternet bağlantısını kontrol edin.</div></div>`; return; }
    if (!R.ok) { v.innerHTML = `<div class="center"><div class="card">${esc(R.error || "Rapor açılamadı.")}<p class="muted small">Bağlantının süresi dolmuş ya da veli tarafından kapatılmış olabilir.</p></div></div>`; return; }
    const idx = {};
    for (const c of D.curricula || []) for (const th of c.themes) for (const o of th.outcomes) idx[o.code] = { title: o.title, subject: c.subject_name, grade: c.grade };
    const bySub = {};
    for (const [k, x] of Object.entries(R.outcomes)) { const s = idx[k]?.subject || k.split(".")[0]; (bySub[s] ||= { ok: 0, n: 0 }); bySub[s].ok += x.ok; bySub[s].n += x.n; }
    const outs = Object.entries(R.outcomes).map(([k, x]) => ({ k, ...x, p: x.ok / x.n })).filter((o) => o.n >= 3).sort((a, b) => a.p - b.p);
    const weak = outs.filter((o) => o.p < 0.6).slice(0, 8), strong = outs.filter((o) => o.p >= 0.8).slice(-6).reverse();
    const row = (o) => `<div class="row small"><span class="grow">${esc(idx[o.k]?.title || o.k)} <span class="muted">· ${esc(idx[o.k]?.subject || "")}</span></span>${pill(o.ok, o.n)}</div>`;
    v.innerHTML = `
      <div class="hd"><div class="grow"><h1>${esc(R.student.name)}</h1><div class="muted">${R.student.grade ? R.student.grade + ". sınıf · " : ""}son ${R.days} gün · ${esc(fmt(R.generated_at))}</div></div><span class="tag">salt okunur</span></div>
      <div class="grid2" style="margin-top:12px">
        <div class="card stat"><div class="muted small">Çalışma</div><div class="big">${Math.round(R.study_min / 60)} sa ${R.study_min % 60} dk</div></div>
        <div class="card stat"><div class="muted small">Planlı görev</div><div class="big">${R.tasks.done} / ${R.tasks.total}</div></div>
        <div class="card stat"><div class="muted small">Okul ödevi</div><div class="big">${R.homework.done} / ${R.homework.total}</div><div class="muted small">${R.homework.late} gecikmiş</div></div>
        <div class="card stat"><div class="muted small">Okuma</div><div class="big">${R.reading.pages} sf</div><div class="muted small">${R.reading.minutes} dk</div></div>
      </div>
      <h2>Ders bazında başarı (çözülen sorular)</h2>
      <div class="card stack">${Object.entries(bySub).map(([s, x]) => { const p = Math.round((x.ok / x.n) * 100);
        return `<div><div class="row"><b class="grow">${esc(s)}</b><span class="small">${x.ok}/${x.n} · %${p}</span></div><div class="bar"><i class="${p >= 70 ? "ok" : p >= 50 ? "mid" : "bad"}" style="width:${p}%"></i></div></div>`; }).join("") || `<span class="muted">Bu dönemde soru çözülmemiş.</span>`}</div>
      ${weak.length ? `<h2>Desteklenmesi gereken konular</h2><div class="card stack">${weak.map(row).join("")}</div>` : ""}
      ${strong.length ? `<h2>Güçlü olduğu konular</h2><div class="card stack">${strong.map(row).join("")}</div>` : ""}
      ${R.deneme.length ? `<h2>Deneme sınavları</h2><div class="card stack">${R.deneme.map((d) => `<div class="row small"><span class="grow">${esc(fmt(d.taken_at))}</span><b>${(+d.net).toFixed(2).replace(".", ",")} net</b><span class="muted">/ ${d.total_q} soru</span></div>`).join("")}</div>` : ""}
      ${R.reading.finished.length ? `<h2>Bitirdiği kitaplar</h2><div class="card small">${R.reading.finished.map(esc).join(" · ")}</div>` : ""}
      ${R.exams.length ? `<h2>Kayıtlı yaklaşan yazılılar</h2><div class="card stack">${R.exams.map((e) => `<div class="row small"><span class="grow">${esc(e.title)}</span><span>${esc(fmt(e.exam_date))}</span></div>`).join("")}</div>` : ""}
      <p class="muted small" style="margin-top:18px">Bu sayfa veli tarafından paylaşıldı ve ${esc(fmt(R.expires_at))} tarihine kadar geçerlidir. Veriler öğrencinin ClasssRoom çalışma uygulamasından gelir.</p>`;
  }
  main();
})();
