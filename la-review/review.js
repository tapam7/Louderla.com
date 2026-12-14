/* Louder LA pages: design review viewer with pinned comments, screenshots and per-page approval.
   Responses use the same store as the dashboard (config.js endpoint, or this browser in preview mode). */
(() => {
  "use strict";

  const CONFIG = Object.assign({ responsesEndpoint: "", refreshSeconds: 60 }, window.DASHBOARD_CONFIG || {});
  const LOCAL_KEY = "louder-dash-responses-v1";
  const NAME_KEY = "louder-dash-name";

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const st = { info: null, pages: [], cur: "01", dev: "d", remote: [], local: loadLocal(), commenting: false, pendingFocus: null };

  const f = $("#f"), stage = $("#stage"), bar = $("#bar"), pg = $("#pg");

  /* ---------- data ---------- */
  function loadLocal() { try { return JSON.parse(localStorage.getItem(LOCAL_KEY)) || []; } catch (e) { return []; } }
  function saveLocal() { try { localStorage.setItem(LOCAL_KEY, JSON.stringify(st.local)); return true; } catch (e) { return false; } }
  function esc(s) { return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
  function uid() { return "r-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function tid(n) { return "LA-" + n; }
  function getName() { return localStorage.getItem(NAME_KEY) || ""; }
  function safeUrl(u) { return /^https?:\/\//i.test(u || "") ? u : ""; }
  // Screenshots saved to Google Drive show inline through Drive's thumbnail link.
  function driveThumb(u) { const m = /drive\.google\.com\/file\/d\/([\w-]+)/.exec(u || ""); return m ? "https://drive.google.com/thumbnail?id=" + m[1] + "&sz=w1200" : ""; }

  function norm(r) {
    const o = Object.assign({}, r);
    if (typeof o.meta === "string") { try { o.meta = JSON.parse(o.meta); } catch (e) { o.meta = {}; } }
    o.meta = o.meta || {};
    return o;
  }
  function all() {
    const seen = new Set(), out = [];
    for (const r of [...st.remote, ...st.local]) { if (!r || seen.has(r.id)) continue; seen.add(r.id); out.push(norm(r)); }
    return out.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  }
  function forPage(n) { return all().filter(r => r.taskId === tid(n)); }
  // A reply is a message that points at another comment (meta.ref).
  function isReply(r) { return r.action === "message" && !!r.meta.ref; }
  function isTeam(name) { const a = String(st.team || "").toLowerCase(); return !!a && String(name || "").toLowerCase().startsWith(a); }
  function itemsFor(n) {
    const rs = forPage(n), done = {};
    rs.filter(r => r.action === "resolve" || r.action === "reopen").forEach(r => { done[r.meta.ref] = r.action === "resolve"; });
    const replies = rs.filter(isReply);
    let pin = 0;
    return rs.filter(r => ["message", "changes", "approve"].includes(r.action) && !isReply(r))
      .map(r => Object.assign(r, { resolved: !!done[r.id], pin: typeof r.meta.x === "number" ? ++pin : null, replies: replies.filter(x => x.meta.ref === r.id) }));
  }
  function statusOf(n) {
    const rs = forPage(n).filter(r => r.action === "approve" || r.action === "changes");
    const last = rs[rs.length - 1];
    const open = itemsFor(n).filter(i => !i.resolved && i.action !== "approve").length;
    if (last && last.action === "approve") return { k: "ok", label: "✓ Approved", open };
    if (last && last.action === "changes") return { k: "chg", label: "✎ Changes requested", open };
    return { k: "wait", label: open ? `${open} open comment${open > 1 ? "s" : ""}` : "Awaiting review", open };
  }

  async function fetchRemote() {
    if (!CONFIG.responsesEndpoint) return;
    try {
      const res = await fetch(CONFIG.responsesEndpoint, { cache: "no-store" });
      const data = await res.json();
      if (data && Array.isArray(data.responses)) {
        st.remote = data.responses.map(r => Object.assign({}, r, { timestamp: String(r.timestamp) }));
        const ids = new Set(st.remote.map(r => r.id));
        st.local = st.local.filter(r => !ids.has(r.id));
        saveLocal();
      }
    } catch (e) { console.warn("Could not load responses", e); }
  }

  // Comments made before the responses link was set up (or while offline) are sent once it works.
  async function flushLocal() {
    if (!CONFIG.responsesEndpoint) return;
    for (const r of st.local.filter(x => String(x.taskId).startsWith("LA-"))) {
      const body = Object.assign({}, r, { meta: JSON.stringify(r.meta || {}) });
      delete body.shot;
      if (r.shot) body.file = { name: r.fileName || "screenshot.jpg", type: "image/jpeg", data: r.shot.split(",")[1] };
      try { await fetch(CONFIG.responsesEndpoint, { method: "POST", body: JSON.stringify(body) }); } catch (e) { return; }
    }
  }

  async function submit(payload, shot) {
    const rec = Object.assign({
      id: uid(), timestamp: new Date().toISOString(), name: getName() || "Client",
      action: "message", message: "", link: "", fileName: shot ? `screenshot-${payload.taskId}.jpg` : "", meta: {}
    }, payload);
    const local = Object.assign({}, rec, shot ? { shot } : {});
    st.local.push(local);
    if (!saveLocal()) { delete local.shot; saveLocal(); if (shot && !CONFIG.responsesEndpoint) toast("Saved, but the screenshot was too large to keep in this browser."); }
    if (CONFIG.responsesEndpoint) {
      const body = Object.assign({}, rec, { meta: JSON.stringify(rec.meta) });
      if (shot) body.file = { name: rec.fileName, type: "image/jpeg", data: shot.split(",")[1] };
      try {
        await fetch(CONFIG.responsesEndpoint, { method: "POST", body: JSON.stringify(body) });
        await fetchRemote();
      } catch (e) { toast("Saved here. It will sync when you're back online."); }
    }
    return rec;
  }

  function compress(file) {
    return new Promise((resolve, reject) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => {
        const s = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement("canvas");
        c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
        const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL("image/jpeg", 0.8));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Not an image")); };
      img.src = url;
    });
  }

  /* ---------- viewer (same behaviour as the original review file) ---------- */
  function fit() {
    const top = bar.offsetHeight;
    stage.style.top = top + "px";
    $$(".code").forEach(c => { c.style.top = top + "px"; });
    $("#hint").style.top = (top + 10) + "px";
    const W = stage.clientWidth, H = stage.clientHeight;
    if (st.dev === "d") {
      const s = Math.min(1, W / 1440);
      f.style.width = "1440px"; f.style.height = (H / s) + "px"; f.style.transform = "scale(" + s + ")";
      stage.style.justifyContent = s < 1 ? "flex-start" : "center"; stage.classList.remove("m");
    } else {
      f.style.width = "390px"; f.style.height = H + "px"; f.style.transform = "none";
      stage.style.justifyContent = "center"; stage.classList.add("m");
    }
  }
  function page(n) { return st.pages.find(p => p.id === n); }
  function setHash(extra) {
    try { history.replaceState(null, "", "#" + st.cur + (st.dev === "m" ? "-m" : "") + (extra ? "~" + extra : "")); } catch (e) { /* file:// */ }
  }
  function show(n, focusId) {
    if (!page(n)) n = st.pages[0].id;
    st.cur = n;
    st.pendingFocus = focusId || null;
    pg.value = n;
    $("#info").textContent = "louderla.com" + page(n).url;
    setCommenting(false);
    f.src = "pages/" + n + ".html";
    setHash(focusId);
    renderStatus();
    if ($("#panel").classList.contains("open")) renderPanel();
  }
  function setDevice(d) {
    st.dev = d;
    $$(".seg button").forEach(x => x.setAttribute("aria-pressed", String(x.dataset.d === d)));
    fit();
  }

  function renderOptions() {
    pg.innerHTML = st.pages.map(p => {
      const s = statusOf(p.id);
      const suffix = s.k === "ok" ? "  ✓" : s.k === "chg" ? "  ✎" : s.open ? `  (${s.open})` : "";
      return `<option value="${p.id}">${esc(p.id + " · " + p.name + suffix)}</option>`;
    }).join("");
    pg.value = st.cur;
  }
  function renderStatus() {
    const s = statusOf(st.cur);
    const el = $("#pstatus");
    el.className = "pstatus " + s.k; el.textContent = s.label;
    const open = itemsFor(st.cur).filter(i => !i.resolved && i.action !== "approve").length;
    $("#ncount").textContent = open;
    const ap = $("#appr");
    ap.classList.toggle("is-done", s.k === "ok");
    ap.textContent = s.k === "ok" ? "✓ Approved" : "✓ Approve page";
    renderOptions();
  }

  /* ---------- in-page pins and comment mode ---------- */
  const FRAME_CSS = `
    .rv-commenting, .rv-commenting * { cursor: crosshair !important; }
    .rv-hover { outline: 2px dashed #ff4d2e !important; outline-offset: 2px !important; }
    #rv-layer { position: absolute; left: 0; top: 0; width: 100%; height: 0; z-index: 2147483000; pointer-events: none; }
    .rv-pin { pointer-events: auto; position: absolute; width: 30px; height: 30px; margin: -30px 0 0 -2px; border-radius: 50% 50% 50% 0;
      background: #ff4d2e; color: #fff; font: 700 13px/26px Arial, sans-serif; text-align: center; border: 2px solid #fff;
      box-shadow: 0 4px 14px rgba(0,0,0,.35); cursor: pointer; }
    .rv-pin.res { background: #8a8a86; }
    .rv-pin.flash { animation: rvflash .5s ease-in-out 4; }
    @keyframes rvflash { 50% { transform: scale(1.5); } }`;

  function doc() { try { return f.contentDocument; } catch (e) { return null; } }

  function setupFrame() {
    const d = doc();
    if (!d || !d.documentElement) return;
    const style = d.createElement("style"); style.textContent = FRAME_CSS; d.head.appendChild(style);
    const layer = d.createElement("div"); layer.id = "rv-layer"; d.documentElement.appendChild(layer);
    let hov = null;
    d.addEventListener("mouseover", e => {
      if (!st.commenting) return;
      if (hov) hov.classList.remove("rv-hover");
      hov = e.target.closest("#rv-layer") ? null : e.target;
      if (hov) hov.classList.add("rv-hover");
    }, true);
    d.addEventListener("click", e => {
      const pin = e.target.closest && e.target.closest(".rv-pin");
      if (pin) { e.preventDefault(); e.stopPropagation(); openPanel(); focusComment(pin.dataset.id); return; }
      if (!st.commenting) return;
      e.preventDefault(); e.stopPropagation();
      if (hov) { hov.classList.remove("rv-hover"); hov = null; }
      const el = e.target;
      const box = el.closest("section, header, footer, aside, [id]") || el;
      const hd = box.querySelector("h1, h2, h3") || (box.closest("section") || box).querySelector("h1, h2, h3");
      const where = ((hd && hd.textContent) || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80);
      const w = Math.max(d.documentElement.scrollWidth, 1);
      setCommenting(false);
      openForm({ action: "message", meta: { device: st.dev, x: +(e.pageX / w).toFixed(4), y: Math.round(e.pageY), where } });
    }, true);
    d.addEventListener("keydown", e => { if (e.key === "Escape") setCommenting(false); });
    drawPins();
    if (st.pendingFocus) { const id = st.pendingFocus; st.pendingFocus = null; setTimeout(() => { openPanel(); focusComment(id); }, 300); }
  }

  function drawPins() {
    const d = doc(); if (!d) return;
    const layer = d.getElementById("rv-layer"); if (!layer) return;
    layer.innerHTML = itemsFor(st.cur).filter(i => i.pin && i.meta.device === st.dev).map(i =>
      `<div class="rv-pin ${i.resolved ? "res" : ""}" data-id="${esc(i.id)}" style="left:${i.meta.x * 100}%;top:${i.meta.y}px" title="${esc(i.message.slice(0, 80))}">${i.pin}</div>`).join("");
  }

  function setCommenting(on) {
    st.commenting = on;
    $("#cmt").setAttribute("aria-pressed", String(on));
    $("#hint").hidden = !on;
    const d = doc();
    if (d && d.documentElement) {
      d.documentElement.classList.toggle("rv-commenting", on);
      if (!on) $$(".rv-hover", d).forEach(x => x.classList.remove("rv-hover"));
    }
  }

  function focusComment(id) {
    const it = itemsFor(st.cur).find(i => i.id === id);
    if (!it) return;
    if (it.pin && it.meta.device !== st.dev) { setDevice(it.meta.device); show(st.cur, id); return; }
    const card = $(`.cm[data-id="${CSS.escape(id)}"]`);
    if (card) { card.scrollIntoView({ block: "center", behavior: "smooth" }); card.style.outline = "2px solid #ff4d2e"; setTimeout(() => { card.style.outline = ""; }, 1800); }
    if (it.pin) {
      const d = doc(); const w = f.contentWindow;
      if (w) w.scrollTo({ top: Math.max(0, it.meta.y - 220), behavior: "smooth" });
      const p = d && d.querySelector(`.rv-pin[data-id="${CSS.escape(id)}"]`);
      if (p) { p.classList.remove("flash"); void p.offsetWidth; p.classList.add("flash"); }
    }
  }

  /* ---------- comments panel ---------- */
  function openPanel() {
    $("#code").classList.remove("open"); $("#cb").setAttribute("aria-pressed", "false");
    $("#panel").classList.add("open"); $("#lb").setAttribute("aria-pressed", "true");
    renderPanel();
  }
  function closePanel() { $("#panel").classList.remove("open"); $("#lb").setAttribute("aria-pressed", "false"); }

  function fmtWhen(t) { return new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }); }
  function cmHtml(i) {
    const when = fmtWhen(i.timestamp);
    const shot = i.shot ? `<img class="shot" src="${i.shot}" alt="Screenshot" data-zoom>`
      : driveThumb(i.fileUrl) ? `<a href="${esc(i.fileUrl)}" target="_blank" rel="noopener"><img class="shot" src="${esc(driveThumb(i.fileUrl))}" alt="Screenshot"></a>`
      : safeUrl(i.fileUrl) ? `<a class="shotlink" href="${esc(i.fileUrl)}" target="_blank" rel="noopener">🖼 View screenshot ↗</a>`
      : i.fileName ? `<span class="shotlink">🖼 ${esc(i.fileName)}</span>` : "";
    return `
      <div class="cm ${i.resolved ? "res" : ""}" data-id="${esc(i.id)}">
        <div class="cm-top">
          ${i.pin ? `<span class="pin-n">${i.pin}</span>` : ""}
          <b>${esc(i.name || "Client")}</b>${isTeam(i.name) ? `<span class="tag team">Louder team</span>` : ""}<span>${esc(when)}</span>
          ${i.action === "approve" ? `<span class="tag appr">Approved</span>` : ""}
          ${i.action === "changes" ? `<span class="tag chg">Changes requested</span>` : ""}
          ${i.pin ? `<span class="tag">${i.meta.device === "m" ? "Mobile" : "Desktop"}</span>` : ""}
        </div>
        ${i.meta.where ? `<div class="where">📍 Near “${esc(i.meta.where)}”</div>` : ""}
        ${i.message ? `<p>${esc(i.message)}</p>` : ""}
        ${shot}
        <div class="cm-acts">
          ${i.pin ? `<button type="button" data-show="${esc(i.id)}">Show on page</button>` : ""}
          ${i.action !== "approve" ? (i.resolved
            ? `<button type="button" data-reopen="${esc(i.id)}">↺ Reopen</button>`
            : `<button type="button" data-resolve="${esc(i.id)}">✓ Mark done</button>`) : ""}
          <button type="button" data-reply="${esc(i.id)}">↩ Reply${i.replies.length ? ` (${i.replies.length})` : ""}</button>
        </div>
        ${i.replies.length ? `<div class="replies">${i.replies.map(r => `
          <div class="rp ${isTeam(r.name) ? "team" : ""}">
            <div class="rp-top"><b>${esc(r.name || "Client")}</b>${isTeam(r.name) ? `<span class="tag team">Louder team</span>` : ""}<span>${esc(fmtWhen(r.timestamp))}</span></div>
            <p>${esc(r.message)}</p>
          </div>`).join("")}</div>` : ""}
        <form class="rpf" data-ref="${esc(i.id)}" ${st.replyOpen === i.id ? "" : "hidden"}>
          ${getName() ? "" : `<input type="text" name="name" required placeholder="Your name">`}
          <textarea name="msg" required placeholder="Write a reply…"></textarea>
          <div class="rpf-acts"><button type="button" data-cancel-reply>Cancel</button><button type="submit" class="go">Reply</button></div>
        </form>
      </div>`;
  }

  function renderPanel() {
    const p = page(st.cur), s = statusOf(st.cur);
    const items = itemsFor(st.cur).slice().reverse();
    const open = items.filter(i => !i.resolved), done = items.filter(i => i.resolved);
    $("#panelin").innerHTML = `
      <div class="ph"><h2>Comments</h2></div>
      <p><b>${esc(p.id + " · " + p.name)}</b> · ${esc(s.label)}</p>
      <div class="pacts">
        <button type="button" class="pbtn hot" data-act="comment">💬 Add comment</button>
        <button type="button" class="pbtn light" data-act="changes">Request changes</button>
        <button type="button" class="pbtn ok" data-act="approve">${s.k === "ok" ? "✓ Approved" : "✓ Approve page"}</button>
      </div>
      ${open.length ? open.map(cmHtml).join("") : `<div class="empty">No comments on this page yet.<br>Click <b>💬 Comment</b>, then click anywhere on the page to pin a note to that spot. You can attach a screenshot too.</div>`}
      ${done.length ? `<div class="sub">Done (${done.length})</div>${done.map(cmHtml).join("")}` : ""}`;
  }

  /* ---------- forms ---------- */
  function openModal(html, wire) {
    const m = $("#modal"); $(".mbox", m).innerHTML = html; m.hidden = false;
    wire && wire($(".mbox", m));
    setTimeout(() => { const t = $(".mbox textarea, .mbox input[type=text]", m); if (t) t.focus(); }, 30);
  }
  function closeModal() { $("#modal").hidden = true; document.onpaste = null; }

  function openForm({ action, meta }) {
    const p = page(st.cur);
    const isChg = action === "changes";
    let shot = null;
    openModal(`
      <h3 id="mt">${isChg ? "Request changes" : "Add a comment"}</h3>
      <p class="sm">${esc(p.id + " · " + p.name)} · ${st.dev === "m" ? "Mobile" : "Desktop"} view</p>
      <div class="pinfo">${meta && typeof meta.x === "number" ? `📍 Pinned to this spot${meta.where ? `, near “${esc(meta.where)}”` : ""}` : "💬 For the whole page"}</div>
      <form id="cf">
        ${getName() ? "" : `<label class="fl"><span>Your name</span><input type="text" name="name" required placeholder="So we know who's commenting"></label>`}
        <label class="fl"><span>${isChg ? "What should change?" : "Your comment"}</span><textarea name="msg" required placeholder="${isChg ? "Describe the changes you'd like on this page." : "e.g. Can this heading be shorter? / Swap this photo / Price should be $70"}"></textarea></label>
        <div class="fl"><span>Screenshot <small style="font-weight:400;color:#5c5c5c">(optional)</small></span>
          <div class="drop" id="drop" tabindex="0">📎 Paste a screenshot (Ctrl/⌘+V), drop an image here, or <u>browse</u><input type="file" accept="image/*" hidden></div>
        </div>
        <div class="mfoot"><button type="button" class="pbtn light" data-x>Cancel</button><button type="submit" class="pbtn ${isChg ? "hot" : ""}">${isChg ? "Send request" : "Post comment"}</button></div>
      </form>`, box => {
      const drop = $("#drop", box), input = $("input[type=file]", drop);
      const take = async file => {
        if (!file || !/^image\//.test(file.type)) { toast("Please use an image file."); return; }
        try { shot = await compress(file); drop.innerHTML = `<img src="${shot}" alt="">Screenshot attached · <u>change</u>`; drop.appendChild(input); }
        catch (e) { toast("Couldn't read that image."); }
      };
      drop.addEventListener("click", () => input.click());
      input.addEventListener("click", e => e.stopPropagation());
      input.addEventListener("change", () => take(input.files[0]));
      ["dragenter", "dragover"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add("over"); }));
      ["dragleave", "drop"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove("over"); }));
      drop.addEventListener("drop", e => take(e.dataTransfer.files[0]));
      document.onpaste = e => { const it = [...(e.clipboardData || {}).items || []].find(x => /^image\//.test(x.type)); if (it) { e.preventDefault(); take(it.getAsFile()); } };
      $("[data-x]", box).addEventListener("click", closeModal);
      $("#cf", box).addEventListener("submit", async e => {
        e.preventDefault();
        const fm = e.target;
        if (fm.elements.name && fm.elements.name.value.trim()) localStorage.setItem(NAME_KEY, fm.elements.name.value.trim());
        const btn = $("button[type=submit]", fm); btn.disabled = true; btn.textContent = "Sending…";
        const rec = await submit({ taskId: tid(st.cur), action, message: fm.elements.msg.value.trim(), meta: Object.assign({}, meta || {}, { page: p.name }) }, shot);
        closeModal();
        refresh();
        openPanel(); focusComment(rec.id);
        toast(isChg ? "Change request sent" : "Comment posted 💬");
      });
    });
  }

  function openApprove() {
    const p = page(st.cur);
    if (statusOf(st.cur).k === "ok") { openForm({ action: "changes" }); return; }
    openModal(`
      <h3 id="mt">Approve “${esc(p.name)}”?</h3>
      <p class="sm">Approving means the design and content of this page are good to go.</p>
      <form id="af">
        ${getName() ? "" : `<label class="fl"><span>Your name</span><input type="text" name="name" required></label>`}
        <label class="fl"><span>Anything to add? <small style="font-weight:400;color:#5c5c5c">(optional)</small></span><textarea name="msg" placeholder="e.g. Looks great!" style="min-height:70px"></textarea></label>
        <div class="mfoot"><button type="button" class="pbtn light" data-x>Cancel</button><button type="submit" class="pbtn ok">✓ Yes, approve</button></div>
      </form>`, box => {
      $("[data-x]", box).addEventListener("click", closeModal);
      $("#af", box).addEventListener("submit", async e => {
        e.preventDefault();
        const fm = e.target;
        if (fm.elements.name && fm.elements.name.value.trim()) localStorage.setItem(NAME_KEY, fm.elements.name.value.trim());
        await submit({ taskId: tid(st.cur), action: "approve", message: fm.elements.msg.value.trim(), meta: { page: p.name } });
        closeModal(); refresh(); toast("Page approved ✓");
        const nextOpen = st.pages.find(x => statusOf(x.id).k !== "ok");
        if (nextOpen && nextOpen.id !== st.cur) setTimeout(() => toast(`Next up: ${nextOpen.id} · ${nextOpen.name}`), 1600);
      });
    });
  }

  async function mark(id, resolve) {
    await submit({ taskId: tid(st.cur), action: resolve ? "resolve" : "reopen", meta: { ref: id } });
    refresh();
  }

  let tt;
  function toast(msg) { const t = $("#toast"); t.textContent = msg; t.hidden = false; clearTimeout(tt); tt = setTimeout(() => { t.hidden = true; }, 2600); }

  function typing() { return $$(".rpf textarea", $("#panelin")).some(t => t.value.trim()); }
  function refresh() { renderStatus(); drawPins(); if ($("#panel").classList.contains("open")) renderPanel(); }

  /* ---------- events ---------- */
  f.addEventListener("load", setupFrame);
  pg.addEventListener("change", () => show(pg.value));
  $("#prev").addEventListener("click", () => { const i = st.pages.findIndex(p => p.id === st.cur); show(st.pages[(i - 1 + st.pages.length) % st.pages.length].id); });
  $("#next").addEventListener("click", () => { const i = st.pages.findIndex(p => p.id === st.cur); show(st.pages[(i + 1) % st.pages.length].id); });
  $$(".seg button").forEach(b => b.addEventListener("click", () => { setDevice(b.dataset.d); show(st.cur); }));
  $("#cb").addEventListener("click", () => { const o = !$("#code").classList.contains("open"); closePanel(); $("#code").classList.toggle("open", o); $("#cb").setAttribute("aria-pressed", String(o)); });
  $("#cx").addEventListener("click", () => { $("#code").classList.remove("open"); $("#cb").setAttribute("aria-pressed", "false"); });
  $("#lb").addEventListener("click", () => { $("#panel").classList.contains("open") ? closePanel() : openPanel(); });
  $("#px").addEventListener("click", closePanel);
  $("#cmt").addEventListener("click", () => setCommenting(!st.commenting));
  $("#cancelc").addEventListener("click", () => setCommenting(false));
  $("#general").addEventListener("click", () => { setCommenting(false); openForm({ action: "message", meta: {} }); });
  $("#appr").addEventListener("click", openApprove);
  $("#modal").addEventListener("click", e => { if (e.target.id === "modal") closeModal(); });
  $("#panelin").addEventListener("click", e => {
    const b = e.target.closest("button, img[data-zoom]"); if (!b) return;
    if (b.dataset.act === "comment") { setCommenting(true); return; }
    if (b.dataset.act === "changes") return openForm({ action: "changes" });
    if (b.dataset.act === "approve") return openApprove();
    if (b.dataset.show) return focusComment(b.dataset.show);
    if (b.dataset.resolve) return mark(b.dataset.resolve, true);
    if (b.dataset.reopen) return mark(b.dataset.reopen, false);
    if (b.dataset.reply) {
      st.replyOpen = st.replyOpen === b.dataset.reply ? null : b.dataset.reply;
      $$(".rpf", $("#panelin")).forEach(f => { f.hidden = f.dataset.ref !== st.replyOpen; });
      const ta = st.replyOpen && $(`.rpf[data-ref="${CSS.escape(st.replyOpen)}"] textarea`);
      if (ta) ta.focus();
      return;
    }
    if (b.hasAttribute("data-cancel-reply")) { st.replyOpen = null; b.closest(".rpf").hidden = true; return; }
    if (b.hasAttribute("data-zoom")) { const w = window.open(); if (w) { w.document.write(`<title>Screenshot</title><body style="margin:0;background:#222"><img src="${b.src}" style="max-width:100%;display:block;margin:auto">`); } }
  });
  $("#panelin").addEventListener("submit", async e => {
    const f = e.target.closest(".rpf"); if (!f) return;
    e.preventDefault();
    const msg = f.elements.msg.value.trim(); if (!msg) return;
    if (f.elements.name && f.elements.name.value.trim()) localStorage.setItem(NAME_KEY, f.elements.name.value.trim());
    const btn = $("button[type=submit]", f); btn.disabled = true; btn.textContent = "Sending…";
    st.replyOpen = null;
    await submit({ taskId: tid(st.cur), action: "message", message: msg, meta: { ref: f.dataset.ref, reply: true, page: page(st.cur).name } });
    refresh(); focusComment(f.dataset.ref); toast("Reply sent ↩");
  });
  document.addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    if (!$("#modal").hidden) closeModal(); else if (st.commenting) setCommenting(false);
  });
  addEventListener("message", e => {
    if (!e.data || e.data.la !== "nav") return;
    const h = String(e.data.href).split("#")[0].split("?")[0];
    const p = st.pages.find(x => x.url === h);
    if (p) { show(p.id); return; }
    window.open(/^https?:/.test(e.data.href) ? e.data.href : "https://www.louderla.com" + e.data.href, "_blank", "noopener");
  });
  addEventListener("resize", fit);

  /* ---------- boot ---------- */
  (async function boot() {
    try { st.info = await (await fetch("pages.json", { cache: "no-store" })).json(); }
    catch (e) { document.body.insertAdjacentHTML("beforeend", "<p style='padding:80px 20px'>Couldn't load the pages. Open this from the dashboard link.</p>"); return; }
    st.pages = st.info.pages;
    try { const pj = await (await fetch("../data/project.json", { cache: "no-store" })).json(); st.team = ((pj.agency && pj.agency.name) || "").split(" ")[0]; } catch (e) { /* badge is optional */ }
    $("#codein").innerHTML = st.info.notesHtml + (CONFIG.responsesEndpoint ? "" :
      "<p style='margin-top:18px;padding:10px;background:#fff7d6;border:1px solid #f3e19a;color:#6b5800'><b>Preview mode:</b> comments and approvals are saved in this browser only until the dashboard's responses link is set up.</p>");
    const h = (location.hash || "#01").slice(1).split("~");
    const [n, d] = h[0].split("-");
    if (d === "m") setDevice("m");
    fit();
    show(page(n) ? n : st.pages[0].id, h[1] || null);
    await fetchRemote(); refresh();
    if (st.local.some(x => String(x.taskId).startsWith("LA-"))) { await flushLocal(); await fetchRemote(); refresh(); }
    if (CONFIG.responsesEndpoint && CONFIG.refreshSeconds > 0) setInterval(async () => { if (document.visibilityState === "visible" && $("#modal").hidden && !typing()) { await fetchRemote(); refresh(); } }, CONFIG.refreshSeconds * 1000);
  })();
})();
