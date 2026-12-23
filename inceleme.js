// ClasssRoom – öğretmen soru incelemesi. Bağlantı: inceleme.html#k=MAT.7.4.2,MAT.7.4.3
// Giriş yok, sunucuya bir şey yazılmaz, öğrenci bilgisi yoktur. İşaretler bu telefonda saklanır; sonuç metin olarak paylaşılır.
(function () {
  const $ = (id) => document.getElementById(id), v = $("v");
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const NEDEN = ["Cevap yanlış", "Birden çok doğru şık", "Anlaşılmıyor", "Bu sınıfa uygun değil", "Konu dışı", "Yazım hatası"];
  const uyari = (t) => { v.innerHTML = `<div class="center"><div class="card">${t}</div></div>`; };

  async function main() {
    const kod = [...new Set((new URLSearchParams(location.hash.slice(1)).get("k") || "").split(",").filter((x) => /^[A-ZÇĞİÖŞÜ]+(\.\d+)+$/.test(x)))].slice(0, 10);
    if (!kod.length) return uyari("Bağlantı eksik. Veliden bağlantıyı yeniden göndermesini isteyin.");
    let L;
    try { L = (await (await fetch("/ogrenci/data/content.bundle.json")).json()).lessons; }
    catch (_) { return uyari("Sorular yüklenemedi. İnternet bağlantısını kontrol edip sayfayı yenileyin."); }
    const dersler = kod.map((k) => L[k]).filter(Boolean);
    if (!dersler.length) return uyari("Bu konular bulunamadı. Veliden yeni bir bağlantı isteyin.");
    const sorular = dersler.flatMap((d) => [...d.sorular, ...(d.zor || [])]), KEY = "cr.inceleme";
    let R = {}; try { R = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (_) {}
    const kaydet = () => { try { localStorage.setItem(KEY, JSON.stringify(R)); } catch (_) {} };

    const kart = (q, i) => `<div class="card soru" data-q="${esc(q.id)}"><div class="muted small">Soru ${i + 1} · ${esc(q.id)}</div>
      <div class="prose">${q.baglam ? Render.md(q.baglam) : ""}${Render.md(q.soru)}</div>
      <div class="ops prose">${Object.entries(q.secenekler).map(([h, t]) => `<div class="${h === q.dogru ? "d" : ""}"><b>${h})</b> ${Render.md(t, { inline: true })}${h === q.dogru ? ` <b class="small">(cevap)</b>` : ""}</div>`).join("")}</div>
      <details class="small" style="margin-top:10px"><summary>Çözüm</summary><div class="prose">${Render.md(q.cozum || "")}</div></details>
      <div class="karar"><button class="btn uy" aria-pressed="false">Uygun</button><button class="btn so" aria-pressed="false">Sorunlu</button></div>
      <div class="ayr" hidden><div class="ned">${NEDEN.map((n) => `<button type="button" data-n="${n}">${n}</button>`).join("")}</div><textarea maxlength="400" placeholder="İsterseniz kısaca yazın"></textarea></div></div>`;
    v.innerHTML = `<h1>Soru incelemesi</h1>
      <p>Bu sorular bir öğrencinin evde çalışması için yapay zekâ ile hazırlandı ve henüz bir öğretmen tarafından incelenmedi. Her soruya <b>Uygun</b> ya da <b>Sorunlu</b> deyin; hepsini bitirmeniz gerekmez. Sonunda <b>Sonucu gönder</b>'e dokunup veliye iletin.</p>
      <p class="muted small">Giriş gerekmez. İşaretleriniz yalnız bu cihazda saklanır; kapatıp sonra sürdürebilirsiniz.</p>
      ${dersler.map((d) => `<h2>${esc(d.baslik)}</h2><details class="card"><summary><b>Konu anlatımı</b></summary><div class="prose">${Render.md(d.konu || "")}</div></details>${[...d.sorular, ...(d.zor || [])].map(kart).join("")}`).join("")}`;
    const say = () => { const n = sorular.filter((q) => R[q.id]?.k).length; $("say").textContent = `${n} / ${sorular.length} soru incelendi`; $("gonder").disabled = !n; };
    const boya = (el) => { const x = R[el.dataset.q] || {};
      for (const [c, k] of [[".uy", "u"], [".so", "s"]]) { const b = el.querySelector(c); b.classList.toggle("on", x.k === k); b.setAttribute("aria-pressed", x.k === k); }
      el.querySelector(".ayr").hidden = x.k !== "s"; el.querySelectorAll("[data-n]").forEach((b) => b.classList.toggle("on", (x.n || []).includes(b.dataset.n)));
      const t = el.querySelector("textarea"); if (t.value !== (x.t || "")) t.value = x.t || ""; };
    v.querySelectorAll(".soru").forEach((el) => {
      const id = el.dataset.q, sec = (k) => { R[id] = { ...(R[id] || {}), k: R[id]?.k === k ? "" : k }; kaydet(); boya(el); say(); };
      el.querySelector(".uy").onclick = () => sec("u"); el.querySelector(".so").onclick = () => sec("s");
      el.querySelectorAll("[data-n]").forEach((b) => (b.onclick = () => { const s = new Set(R[id].n || []); s.has(b.dataset.n) ? s.delete(b.dataset.n) : s.add(b.dataset.n); R[id].n = [...s]; kaydet(); boya(el); }));
      el.querySelector("textarea").oninput = (e) => { R[id].t = e.target.value; kaydet(); };
      boya(el);
    });
    say(); $("alt").hidden = false;

    const metin = () => "ClasssRoom soru incelemesi\n" + dersler.map((d) => {
      const Q = [...d.sorular, ...(d.zor || [])], b = Q.filter((q) => R[q.id]?.k), s = b.filter((q) => R[q.id].k === "s");
      return b.length ? `\n${d.baslik} (${d.kod}): ${b.length}/${Q.length} incelendi, ${b.length - s.length} uygun, ${s.length} sorunlu` + s.map((q) => { const x = R[q.id], a = [(x.n || []).join(", "), (x.t || "").trim().replace(/\s+/g, " ")].filter(Boolean).join(". "); return `\n- ${q.id}: ${a || "sorunlu"}`; }).join("") : ""; }).filter(Boolean).join("\n");
    $("gonder").onclick = async () => {
      const m = metin();
      if (navigator.share) { try { await navigator.share({ text: m }); return; } catch (e) { if (e.name === "AbortError") return; } }
      try { await navigator.clipboard.writeText(m); $("say").textContent = "Sonuç kopyalandı. Veliye mesaj olarak yapıştırın."; }
      catch (_) { window.prompt("Bu metni kopyalayıp veliye gönderin:", m); }
    };
  }
  main();
})();
