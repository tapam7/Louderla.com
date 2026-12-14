/* Louder Growth Dashboard: plain JavaScript, no build step. */
(() => {
  "use strict";

  const CONFIG = Object.assign({ responsesEndpoint: "", refreshSeconds: 60 }, window.DASHBOARD_CONFIG || {});
  const LOCAL_KEY = "louder-dash-responses-v1";
  const NAME_KEY = "louder-dash-name";
  const SEEN_KEY = "louder-dash-seen-help";
  const MAX_FILE_MB = 10;

  const STATUS = {
    todo:   { label: "Up next",       cls: "st-todo" },
    doing:  { label: "In progress",   cls: "st-doing" },
    input:  { label: "Need from you", cls: "st-input" },
    review: { label: "Needs your OK", cls: "st-review" },
    done:   { label: "Done",          cls: "st-done" }
  };
  const BOARD_ORDER = ["todo", "doing", "input", "review", "done"];

  const state = {
    notes: {},
    project: null,
    remote: [],
    local: loadLocal(),
    tab: "overview",
    viewMode: {},
    search: "",
    openTask: null,
    openPage: null,
    showAllAsks: false,
    showPlan: false
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  /* ---------------- Utilities ---------------- */
  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function fmtDate(d, opts = { month: "short", day: "numeric" }) {
    if (!d) return "";
    const date = typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(d + "T12:00:00") : new Date(d);
    return isNaN(date) ? "" : date.toLocaleDateString(undefined, opts);
  }
  function relDays(d) {
    const date = new Date(d + "T12:00:00");
    const today = new Date(); today.setHours(12, 0, 0, 0);
    const n = Math.round((date - today) / 864e5);
    if (n === 0) return "today";
    if (n === 1) return "tomorrow";
    if (n === -1) return "yesterday";
    return n > 0 ? `in ${n} days` : `${-n} days ago`;
  }
  function uid() { return "r-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function loadLocal() { try { return JSON.parse(localStorage.getItem(LOCAL_KEY)) || []; } catch { return []; } }
  function saveLocal() { try { localStorage.setItem(LOCAL_KEY, JSON.stringify(state.local)); } catch { /* storage full */ } }
  function section(id) {
    return state.project.sections.find(s => s.id === id)
      || { id, name: id ? id.charAt(0).toUpperCase() + id.slice(1) : "Other", emoji: "📌", color: "#85827c" };
  }
  // Tasks may have no due date: sort those last, and fall back to the last-updated date in labels.
  function cmpDue(a, b) { return (a.due || "9999").localeCompare(b.due || "9999"); }
  function whenText(t) {
    if (t.status === "done") return t.updated ? "✓ " + fmtDate(t.updated) : "✓ done";
    if (t.due) return "due " + fmtDate(t.due);
    return t.updated ? "updated " + fmtDate(t.updated) : "";
  }
  function sortedUpdates() { return [...(state.project.updates || [])].sort((a, b) => String(b.date).localeCompare(String(a.date))); }
  function initials(name) { return (name || "?").split(/\s+/).map(p => p[0]).join("").slice(0, 2).toUpperCase(); }

  // Wrap known jargon in friendly tooltips (one pass, so tooltip text is never re-processed).
  let glossRe = null;
  function gloss(text) {
    const g = state.project.glossary || {};
    const terms = Object.keys(g).sort((a, b) => b.length - a.length);
    if (!terms.length) return esc(text);
    if (!glossRe) glossRe = new RegExp("\\b(" + terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")\\b", "gi");
    const used = new Set();
    return esc(text).replace(glossRe, m => {
      const key = terms.find(t => t.toLowerCase() === m.toLowerCase());
      if (!key || used.has(key)) return m;
      used.add(key);
      return `<span class="term" tabindex="0" data-tip="${esc(g[key])}">${m}</span>`;
    });
  }

  /* ---------------- Responses (client actions) ---------------- */
  function allResponses() {
    const seen = new Set();
    const out = [];
    for (const r of [...state.remote, ...state.local]) {
      if (!r || seen.has(r.id)) continue;
      seen.add(r.id);
      out.push(r);
    }
    return out.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  }

  /* Design review (la-review/): per-page approvals and pinned comments, stored as responses with taskId PREFIX+NN. */
  function parseMeta(r) {
    if (r.meta && typeof r.meta === "object") return r.meta;
    try { return JSON.parse(r.meta || "{}") || {}; } catch (e) { return {}; }
  }
  function applyOps(rs) {
    const isOp = r => r.action === "message" && !!parseMeta(r).op;
    const ed = {}, del = new Set();
    rs.filter(isOp).forEach(r => { const m = parseMeta(r); if (m.op === "edit") ed[m.ref] = r.message; if (m.op === "delete") del.add(m.ref); });
    return rs.filter(r => !isOp(r) && !del.has(r.id)).map(r => r.id in ed ? Object.assign({}, r, { message: ed[r.id], edited: true }) : r);
  }
  function designReview(prefix) {
    const rs = applyOps(allResponses().filter(r => String(r.taskId || "").startsWith(prefix)));
    const done = {}, pages = {};
    rs.forEach(r => { if (r.action === "resolve" || r.action === "reopen") done[parseMeta(r).ref] = r.action === "resolve"; });
    const isReply = r => r.action === "message" && !!parseMeta(r).ref;
    const replies = rs.filter(isReply).map(r => Object.assign({}, r, { meta: parseMeta(r) }));
    rs.filter(r => !isReply(r)).forEach(r => {
      const n = String(r.taskId).slice(prefix.length);
      const p = pages[n] || (pages[n] = { status: null, comments: [], pins: 0 });
      if (r.action === "approve" || r.action === "changes") p.status = r.action;
      if (["message", "changes", "approve"].includes(r.action)) {
        const meta = parseMeta(r);
        const pin = typeof meta.x === "number" ? ++p.pins : null;
        if (r.action !== "approve") p.comments.push(Object.assign({}, r, { meta, pin, n, resolved: !!done[r.id], replies: replies.filter(x => x.meta.ref === r.id) }));
      }
    });
    const list = Object.values(pages);
    return {
      pages,
      approved: list.filter(p => p.status === "approve").length,
      open: list.reduce((a, p) => a + p.comments.filter(c => !c.resolved).length, 0),
      comments: Object.values(pages).flatMap(p => p.comments).sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
    };
  }
  function driveThumb(u) { const m = /drive\.google\.com\/file\/d\/([\w-]+)/.exec(u || ""); return m ? "https://drive.google.com/thumbnail?id=" + m[1] + "&sz=w1200" : ""; }
  function noteReplies(rv, n) {
    return applyOps(allResponses().filter(r => r.taskId === rv.notesTask)).filter(r => r.action === "message" && parseMeta(r).ref === "note-" + n);
  }
  function notesStats(rv) {
    const qs = rv.notesTask && state.notes[rv.notesTask];
    if (!qs) return null;
    const answered = qs.filter(q => noteReplies(rv, q.n).some(r => !isTeam(r.name))).length;
    return { total: qs.length, answered };
  }
  async function loadNotes() {
    const rvs = (state.project.redesign.pages || []).map(p => p.review).filter(rv => rv && rv.notesTask && rv.source);
    for (const rv of rvs) {
      try {
        const info = await (await fetch(rv.source, { cache: "no-store" })).json();
        const docu = new DOMParser().parseFromString(info.notesHtml || "", "text/html");
        state.notes[rv.notesTask] = $$("ol.nl > li", docu).map((li, i) => {
          const b = $("b", li), title = b ? b.textContent.trim() : "";
          return { n: i + 1, title, text: li.textContent.replace(title, "").trim() };
        });
      } catch (e) { console.warn("Could not load review notes", e); }
    }
    render();
  }
  function notesHtml(pg) {
    const rv = pg.review, qs = state.notes[rv.notesTask], ns = notesStats(rv);
    if (!qs || !ns) return "";
    return `<div class="thread"><h4>Questions for you (${ns.answered} of ${ns.total} answered)</h4>
      <div class="fb-list">${qs.map(q => {
        const rs = noteReplies(rv, q.n), answered = rs.some(r => !isTeam(r.name));
        return `
        <div class="fb">
          <div class="fb-top"><b>${q.n}. ${esc(q.title)}</b>${answered ? `<span class="fb-tag ok">Answered</span>` : ""}</div>
          <p class="fb-q">${esc(q.text)}</p>
          ${rs.length ? `<div class="fb-replies">${rs.map(r => `
            <div class="fb-rp ${isTeam(r.name) ? "team" : ""}"><small><b>${esc(r.name || "Client")}</b>${isTeam(r.name) ? " · Louder team" : ""} · ${esc(fmtDate(r.timestamp, { month: "short", day: "numeric" }))}${opsLinks(r)}</small>${fbMsg(r)}</div>`).join("")}</div>` : ""}
          <form class="composer fb-reply" data-reply-ref="note-${q.n}" data-reply-task="${esc(rv.notesTask)}" data-reply-note="${esc(q.title)}">
            <textarea name="msg" placeholder="${answered ? "Reply…" : "Your answer…"}" required style="min-height:40px"></textarea>
            <button class="btn btn-primary btn-sm" type="submit">${answered ? "Reply" : "Answer"}</button>
          </form>
        </div>`;
      }).join("")}</div></div>`;
  }
  function reviewUrl(rv, n, id) { return rv.url + (n ? "#" + n + (id ? "~" + id : "") : ""); }

  function effective(task) {
    if (task.review && task.status === "review") {
      const dr = designReview(task.review.prefix);
      if (dr.approved >= task.review.total) return Object.assign({}, task, { status: "done", flag: "approved", origStatus: task.status });
    }
    const since = new Date((task.updated || "1970-01-01") + "T00:00:00");
    const rs = allResponses().filter(r => r.taskId === task.id && ["approve", "changes", "input"].includes(r.action) && new Date(r.timestamp) >= since);
    const last = rs[rs.length - 1];
    let status = task.status, flag = null;
    if (last) {
      if (last.action === "approve" && task.status === "review") { status = "done"; flag = "approved"; }
      else if (last.action === "changes" && task.status === "review") { status = "doing"; flag = "changes"; }
      else if (last.action === "input" && task.status === "input") { status = "doing"; flag = "received"; }
    }
    return Object.assign({}, task, { status, flag, origStatus: task.status });
  }
  function tasks() { return state.project.tasks.map(effective); }

  async function fetchRemote() {
    if (!CONFIG.responsesEndpoint) return;
    try {
      const res = await fetch(CONFIG.responsesEndpoint, { cache: "no-store" });
      const data = await res.json();
      if (data && Array.isArray(data.responses)) {
        state.remote = data.responses.map(r => Object.assign({}, r, { timestamp: String(r.timestamp) }));
        // Anything the server now has no longer needs a local copy.
        const ids = new Set(state.remote.map(r => r.id));
        state.local = state.local.filter(r => !ids.has(r.id));
        saveLocal();
      }
    } catch (e) {
      console.warn("Could not load responses", e);
    }
  }

  // Responses saved before the responses link was set up (or while offline) are sent once it works.
  // Design-review comments (LA-…) are sent by the review page itself, with their screenshots.
  async function flushLocal() {
    if (!CONFIG.responsesEndpoint) return false;
    const pending = state.local.filter(r => !/^LA-|^NOTES-LA$/.test(String(r.taskId)));
    for (const r of pending) {
      try { await fetch(CONFIG.responsesEndpoint, { method: "POST", body: JSON.stringify(r) }); } catch (e) { break; }
    }
    return pending.length > 0;
  }

  async function submit(payload, file) {
    const record = Object.assign({
      id: uid(),
      timestamp: new Date().toISOString(),
      name: getName() || "Client",
      taskId: "GENERAL",
      action: "message",
      message: "",
      link: "",
      fileName: file ? file.name : ""
    }, payload);

    state.local.push(record);
    saveLocal();

    if (CONFIG.responsesEndpoint) {
      const body = Object.assign({}, record);
      if (file) body.file = { name: file.name, type: file.type, data: await toBase64(file) };
      try {
        await fetch(CONFIG.responsesEndpoint, { method: "POST", body: JSON.stringify(body) });
        await fetchRemote();
      } catch (e) {
        console.warn("Send failed, kept on this device", e);
        toast("Saved. We'll sync it when you're back online.");
      }
    }
    return record;
  }

  function toBase64(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(",")[1]);
      r.onerror = reject;
      r.readAsDataURL(file);
    });
  }

  function getName() { return localStorage.getItem(NAME_KEY) || ""; }

  /* ---------------- Rendering: chrome ---------------- */
  function renderChrome() {
    const p = state.project;
    $("#brand-logo").src = p.client.logo;
    $("#brand-logo").alt = p.client.name;
    $("#brand-logo").onerror = function () { this.outerHTML = `<span class="brand-text">${esc(p.client.name)}</span>`; };
    $("#last-updated").textContent = "Updated " + fmtDate(p.lastUpdated, { month: "short", day: "numeric", year: "numeric" });
    $("#footer-text").innerHTML = `Built for ${esc(p.client.name)} by ${esc(p.agency.name)} · ${esc(p.agency.role)}`;
    if (!CONFIG.responsesEndpoint) {
      const b = $("#mode-banner");
      b.hidden = false;
      b.innerHTML = "<b>Preview mode:</b> approvals and messages are saved in this browser only. Add the responses link in <code>config.js</code> to send them to the team.";
    }
  }

  function renderHero() {
    const p = state.project;
    const all = tasks();
    const done = all.filter(t => t.status === "done").length;
    const doing = all.filter(t => t.status === "doing").length;
    const waiting = all.filter(t => t.status === "review" || t.status === "input").length;
    const pct = all.length ? Math.round((done / all.length) * 100) : 0;
    const phase = (p.phases || []).find(x => x.featured && x.status === "current") || (p.phases || []).find(x => x.status === "current");
    const C = 2 * Math.PI * 78;

    $("#hero").innerHTML = `
      <div>
        <div class="hero-eyebrow">${phase ? "Now: " + esc([phase.name, phase.dates].filter(Boolean).join(" · ")) : "Project dashboard"}</div>
        <h1>Hi ${esc(p.client.contactFirstName)} 👋<br/>Here's where ${esc(p.client.name)} is at.</h1>
        <p class="lead">${esc(p.headline)}</p>
        <div class="hero-stats">
          <div class="stat-chip"><b>${done}</b><span>done</span></div>
          <div class="stat-chip"><b>${doing}</b><span>in progress</span></div>
          <button class="stat-chip ${waiting ? "hot" : ""}" id="jump-attention" type="button"><b>${waiting}</b><span>${waiting ? "waiting on you →" : "waiting on you"}</span></button>
        </div>
      </div>
      <div class="ring" aria-label="${pct}% of tasks complete">
        <svg width="180" height="180" viewBox="0 0 180 180">
          <circle class="track" cx="90" cy="90" r="78" fill="none" stroke-width="14"></circle>
          <circle class="bar" cx="90" cy="90" r="78" fill="none" stroke-width="14" stroke-dasharray="${C}" stroke-dashoffset="${C}"></circle>
        </svg>
        <div class="ring-label"><b>${pct}%</b><span>of tasks done</span></div>
      </div>`;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const bar = $(".ring .bar");
      if (bar) bar.style.strokeDashoffset = String(C * (1 - pct / 100));
    }));
    $("#jump-attention").addEventListener("click", () => $("#attention").scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  function renderAttention() {
    const waiting = tasks().filter(t => t.status === "review" || t.status === "input")
      .sort((a, b) => (a.priority === "high" ? -1 : 0) - (b.priority === "high" ? -1 : 0) || cmpDue(a, b));
    const el = $("#attention");
    if (!waiting.length) {
      el.innerHTML = `
        <div class="section-head"><div><h2>👋 Needs you</h2></div></div>
        <div class="allclear"><b>You're all caught up 🎉</b>Nothing needs you right now. We'll put anything new right here.</div>`;
      return;
    }
    el.innerHTML = `
      <div class="section-head">
        <div>
          <h2>👋 Needs you <span class="pill-count">${waiting.length}</span></h2>
          <p>Quick approvals and answers. Each takes a minute or two.</p>
        </div>
      </div>
      <div class="ask-grid">
        ${waiting.slice(0, state.showAllAsks ? waiting.length : 3).map(t => {
          const s = section(t.section);
          const isApprove = t.status === "review";
          return `
          <article class="ask-card" style="--c:${s.color}">
            <div class="meta">
              <span class="kind ${isApprove ? "kind-approve" : "kind-input"}">${isApprove ? "✓ Approve" : "↑ Send us"}</span>
              <span>${s.emoji} ${esc(s.name)}${t.due ? " · due " + esc(relDays(t.due)) : ""}</span>
            </div>
            <h3 data-open="${esc(t.id)}">${esc(t.title)}</h3>
            <p class="ask">${gloss(t.ask || t.what)}</p>
            ${t.review ? reviewProgress(t.review) : ""}
            <div class="actions">
              ${t.review ? `<a class="btn btn-approve btn-sm" href="${esc(safeUrl(t.review.url))}">🎨 Open the designs →</a>`
                : isApprove
                ? `<button class="btn btn-approve btn-sm" data-approve="${esc(t.id)}">✓ Approve</button>
                   <button class="btn btn-change btn-sm" data-changes="${esc(t.id)}">Request changes</button>`
                : `<button class="btn btn-send btn-sm" data-input="${esc(t.id)}">↑ Send it</button>`}
              <button class="btn btn-ghost btn-sm" data-open="${esc(t.id)}">Details</button>
            </div>
          </article>`;
        }).join("")}
      </div>
      ${waiting.length > 3 ? `<div class="more-row"><button class="btn btn-ghost btn-sm" data-toggle-asks>${state.showAllAsks ? "Show fewer" : `Show all ${waiting.length} →`}</button></div>` : ""}`;
  }

  function reviewProgress(rv) {
    const dr = designReview(rv.prefix);
    const pct = Math.round(dr.approved / rv.total * 100);
    return `<div class="rv-prog"><span class="progress" style="--c:var(--ok)"><i style="width:${pct}%"></i></span>
      <small>${dr.approved} of ${rv.total} pages approved${dr.open ? ` · ${dr.open} open comment${dr.open > 1 ? "s" : ""}` : ""}${(ns => ns ? ` · ${ns.answered} of ${ns.total} questions answered` : "")(notesStats(rv))}</small></div>`;
  }

  /* ---------------- Now in focus ---------------- */
  function renderFocus() {
    const f = state.project.focus || [], el = $("#focus");
    if (!f.length) { el.innerHTML = ""; return; }
    el.innerHTML = `
      <div class="section-head"><div><h2>🎯 Now in focus</h2><p>What we're working on right now.</p></div></div>
      <div class="focus-list">${f.map((x, i) => `
        <button class="focus-item" ${x.page ? `data-page="${esc(x.page)}"` : x.task ? `data-open="${esc(x.task)}"` : ""}>
          <span class="fi-num">${i + 1}</span>
          <span class="fi-body"><b>${x.emoji ? esc(x.emoji) + " " : ""}${esc(x.title)}</b><small>${esc(x.note || "")}</small></span>
          <span class="fi-go">→</span>
        </button>`).join("")}</div>`;
  }

  /* ---------------- Wins strip ---------------- */
  function renderWins() {
    const wins = state.project.wins || [];
    const el = $("#wins");
    if (!wins.length) { el.innerHTML = ""; return; }
    el.innerHTML = `
      <div class="section-head"><div><h2>💪 Value delivered so far</h2><p>The groundwork behind every change you see.</p></div></div>
      <div class="wins-row">${wins.map(w => `
        <div class="win" title="${esc(w.source || "")}"><b>${esc(w.value)}</b><span>${esc(w.label)}</span></div>`).join("")}
      </div>`;
  }

  /* ---------------- Redesign tracker ---------------- */
  function stageIndex(stage) { return Math.max(0, (state.project.redesign.stages || []).indexOf(stage)); }
  function stepper(stage, big = false) {
    const stages = state.project.redesign.stages || [];
    const cur = stageIndex(stage);
    return `<ol class="stepper ${big ? "big" : ""}" aria-label="Stage: ${esc(stage)}">${stages.map((st, i) => `
      <li class="${i < cur ? "past" : i === cur ? "now" : ""}"><i></i><span>${esc(st)}</span></li>`).join("")}</ol>`;
  }
  function pageWaiting(pg) {
    const all = tasks();
    return (pg.tasks || []).map(id => all.find(t => t.id === id)).filter(t => t && (t.status === "review" || t.status === "input"));
  }
  function renderRedesign() {
    const rd = state.project.redesign;
    const el = $("#redesign");
    if (!rd || !rd.pages) { el.innerHTML = ""; return; }
    const live = rd.pages.filter(p => p.stage === "Live").length;
    el.innerHTML = `
      <div class="section-head">
        <div>
          <h2>🎨 Your website, page by page</h2>
          <p>${esc(rd.intro)}</p>
        </div>
        <div class="rd-score"><b>${live}</b>/<span>${rd.pages.length}</span> live</div>
      </div>
      ${[...new Set(rd.pages.map(p => p.group || ""))].map(grp => `
      ${grp ? `<h3 class="rd-group">${esc(grp)}</h3>` : ""}
      <div class="rd-grid">${rd.pages.filter(p => (p.group || "") === grp).map(pg => {
        const wait = pageWaiting(pg);
        const done = pg.changes.filter(c => c.done).length;
        const isLive = pg.stage === "Live";
        const dr = pg.review ? designReview(pg.review.prefix) : null;
        return `
        <article class="rd-card ${isLive ? "is-live" : ""}">
          <div class="rd-top">
            <span class="rd-type">${pg.emoji} ${esc(pg.type)} · ${esc(pg.count)}</span>
            ${wait.length ? `<span class="flag-inline">${wait.length} for you</span>` : ""}
          </div>
          <h3 data-page="${esc(pg.id)}">${esc(pg.name)}</h3>
          ${stepper(pg.stage)}
          <p class="rd-sum">${esc(pg.summary)}</p>
          <div class="rd-foot">
            <span class="rd-count">${dr ? `${dr.approved}/${pg.review.total} approved${dr.open ? ` · ${dr.open} comment${dr.open > 1 ? "s" : ""}` : ""}` : `${done}/${pg.changes.length} changes done`}</span>
            <span class="rd-actions">
              ${dr ? `<a class="btn btn-approve btn-sm" href="${esc(safeUrl(pg.review.url))}">🎨 Review designs</a>` : ""}
              ${pg.url ? `<a class="btn btn-ghost btn-sm" href="${esc(safeUrl(pg.url))}" target="_blank" rel="noopener">${isLive ? "View live ↗" : "Current page ↗"}</a>` : ""}
              <button class="btn btn-primary btn-sm" data-page="${esc(pg.id)}">Details</button>
            </span>
          </div>
        </article>`;
      }).join("")}</div>`).join("")}`;
  }

  /* ---------------- Plan: everything done so far ---------------- */
  function renderPlan() {
    const pl = state.project.plan, el = $("#plan");
    if (!pl || !pl.groups) { el.innerHTML = ""; return; }
    const items = pl.groups.flatMap(g => g.items).filter(i => i.status !== "later");
    const done = items.filter(i => i.status === "done").length;
    const icon = { done: "✓", doing: "●", todo: "○", later: "…" };
    const label = { done: "Done", doing: "In progress", todo: "Up next", later: "Later" };
    if (!state.showPlan) {
      el.innerHTML = `<div class="more-row"><button class="btn btn-ghost" data-toggle-plan>📋 See the full work log: ${done} of ${items.length} plan tasks done →</button></div>`;
      return;
    }
    el.innerHTML = `
      <div class="plan-head">
        <div><h3>📋 ${esc(pl.title)}</h3><p>${esc(pl.source)}</p></div>
        <button class="btn btn-ghost btn-sm" data-toggle-plan>Hide</button>
      </div>
      <div class="plan-list">${pl.groups.map(g => {
        const n = g.items.filter(i => i.status === "done").length;
        const later = g.items.every(i => i.status === "later");
        const pct = g.items.length ? Math.round(n / g.items.length * 100) : 0;
        return `
        <details class="plan-group ${later ? "is-later" : ""}">
          <summary>
            <span class="pg-name">${esc(g.name)}</span>
            <span class="pg-meta">${later ? `${g.items.length} ideas` : `${n} of ${g.items.length} done`}</span>
            ${later ? "" : `<span class="progress pg-bar" style="--c:${pct === 100 ? "var(--ok)" : "var(--ink)"}"><i data-w="${pct}"></i></span>`}
          </summary>
          <ul class="plan-items">${g.items.map(i => `
            <li class="pi-${i.status}">
              <span class="pi-icon" title="${label[i.status]}">${icon[i.status]}</span>
              <div><b>${esc(i.text)}</b>${i.detail ? `<small>${esc(i.detail)}</small>` : ""}</div>
              <span class="pi-st">${label[i.status]}</span>
            </li>`).join("")}</ul>
        </details>`;
      }).join("")}</div>`;
    requestAnimationFrame(() => $$("#plan .progress > i[data-w]").forEach(i => { i.style.width = i.dataset.w + "%"; }));
  }

  function openPageDrawer(id) {
    state.openTask = null;
    state.openPage = id;
    renderPageDrawer(id);
    $("#scrim").hidden = false;
    const d = $("#drawer");
    d.setAttribute("aria-hidden", "false");
    requestAnimationFrame(() => { d.classList.add("open"); $(".close", d)?.focus(); });
  }

  function renderPageDrawer(id) {
    const pg = (state.project.redesign.pages || []).find(p => p.id === id);
    if (!pg) return closeDrawer();
    const all = tasks();
    const linked = (pg.tasks || []).map(t => all.find(x => x.id === t)).filter(Boolean);
    const wait = linked.filter(t => (t.status === "review" || t.status === "input") && !t.review);
    const kindCls = { ok: "st-done", you: "st-input", fix: "st-review", plan: "st-todo" };
    const dr = pg.review ? designReview(pg.review.prefix) : null;
    const subStatus = sp => {
      if (!dr || !sp.review) return `<span class="status ${kindCls[sp.kind] || "st-todo"}">${esc(sp.note)}</span>`;
      const p = dr.pages[sp.review];
      const open = p ? p.comments.filter(c => !c.resolved).length : 0;
      if (p && p.status === "approve") return `<span class="status st-done">✓ Approved</span>`;
      if (p && p.status === "changes") return `<span class="status st-review">✎ Changes requested</span>`;
      if (open) return `<span class="status st-input">💬 ${open} comment${open > 1 ? "s" : ""}</span>`;
      return `<span class="status st-input">${esc(sp.note)}</span>`;
    };
    $("#drawer").innerHTML = `
      <div class="drawer-head">
        <div class="top">
          <span class="mini-tag" style="--c:#ff4d2e">${pg.emoji} ${esc(pg.type)} · ${esc(pg.count)}</span>
          <button class="close" data-close aria-label="Close">×</button>
        </div>
        <h2 id="drawer-title">${esc(pg.name)}</h2>
        <div style="margin-top:14px">${stepper(pg.stage, true)}</div>
      </div>
      <div class="drawer-body">
        <div class="explain"><h4>Where it's at</h4><p>${esc(pg.summary)}</p></div>
        ${dr ? `<div class="ask-box"><h4>🎨 ${esc(pg.review.label)}</h4>
          <p>${esc(pg.review.how)}</p>
          ${reviewProgress(pg.review)}
          <div class="actions"><a class="btn btn-approve" href="${esc(safeUrl(pg.review.url))}">Open the designs →</a></div>
        </div>` : ""}
        ${wait.length ? `<div class="ask-box"><h4>Waiting on you</h4>${wait.map(t => `
          <div class="wait-row"><p>${esc(t.title)}</p>
            ${t.status === "review"
              ? `<span><button class="btn btn-approve btn-sm" data-approve="${esc(t.id)}">✓ Approve</button> <button class="btn btn-change btn-sm" data-changes="${esc(t.id)}">Changes</button></span>`
              : `<button class="btn btn-send btn-sm" data-input="${esc(t.id)}">↑ Send it</button>`}
          </div>`).join("")}</div>` : ""}
        <div class="explain"><h4>What's changing</h4>
          <ul class="checks big">${pg.changes.map(c => `<li class="${c.done ? "done" : ""}">${esc(c.text)}</li>`).join("")}</ul>
        </div>
        ${pg.url || pg.link ? `<div style="display:grid;gap:8px;margin-bottom:12px">
          ${pg.url ? `<a class="deliverable" href="${esc(safeUrl(pg.url))}" target="_blank" rel="noopener"><span>🌐 ${pg.stage === "Live" ? "See it live" : "See the current page"}</span><span>↗</span></a>` : ""}
          ${pg.link ? `<a class="deliverable" href="${esc(safeUrl(pg.link.url))}" target="_blank" rel="noopener"><span>📄 ${esc(pg.link.label)}</span><span>↗</span></a>` : ""}
        </div>` : ""}
        ${pg.subpages ? `<div class="thread"><h4>Pages (${pg.subpages.length})</h4>
          <div class="sub-list">${pg.subpages.map(sp => `
            <div class="sub-row">
              ${dr && sp.review ? `<a href="${esc(safeUrl(reviewUrl(pg.review, sp.review)))}">${esc(sp.name)} →</a>`
                : sp.url ? `<a href="${esc(safeUrl(sp.url))}" target="_blank" rel="noopener">${esc(sp.name)} ↗</a>` : `<span>${esc(sp.name)}</span>`}
              ${subStatus(sp)}
            </div>`).join("")}</div>
          ${pg.subpagesNote ? `<p class="hint">${esc(pg.subpagesNote)}</p>` : ""}
        </div>` : ""}
        ${dr ? notesHtml(pg) : ""}
        ${dr ? feedbackHtml(pg, dr) : ""}
        ${linked.length ? `<div class="thread"><h4>Related tasks</h4>
          <div class="list">${linked.map(t => { const s = section(t.section); return `
            <button class="list-row" style="--c:${s.color};grid-template-columns:1fr auto" data-open="${esc(t.id)}">
              <span class="t"><i></i>${esc(t.title)}</span><span>${statusPill(t)}</span>
            </button>`; }).join("")}</div></div>` : ""}
      </div>`;
  }

  // Your own comments and replies can be edited or deleted.
  function opsLinks(r) {
    if (!getName() || r.name !== getName()) return "";
    return `<span class="fb-ops"><button type="button" data-fb-edit="${esc(r.id)}" data-fb-task="${esc(r.taskId)}" data-fb-text="${esc(r.message)}">Edit</button><button type="button" data-fb-del="${esc(r.id)}" data-fb-task="${esc(r.taskId)}">Delete</button></span>`;
  }
  function fbMsg(r) { return `<p>${esc(r.message)}${r.edited ? ` <span class="fb-edited">(edited)</span>` : ""}</p>`; }
  function isTeam(name) {
    const a = String(((state.project.agency || {}).name || "").split(" ")[0]).toLowerCase();
    return !!a && String(name || "").toLowerCase().startsWith(a);
  }
  function feedbackHtml(pg, dr) {
    const names = {};
    (pg.subpages || []).forEach(sp => { if (sp.review) names[sp.review] = sp.name; });
    const open = dr.comments.filter(c => !c.resolved), done = dr.comments.length - open.length;
    return `<div class="thread"><h4>Design feedback (${open.length} open${done ? `, ${done} done` : ""})</h4>
      ${open.length ? `<div class="fb-list">${open.map(c => `
        <div class="fb">
          <div class="fb-top">
            ${c.pin ? `<span class="fb-pin">${c.pin}</span>` : ""}
            <b>${esc(c.n)} · ${esc(names[c.n] || c.meta.page || "Page")}</b>
            ${c.action === "changes" ? `<span class="fb-tag chg">Changes requested</span>` : ""}
            ${c.pin ? `<span class="fb-tag">${c.meta.device === "m" ? "Mobile" : "Desktop"}</span>` : ""}
          </div>
          <small>${esc(c.name || "Client")} · ${esc(fmtDate(c.timestamp, { month: "short", day: "numeric" }))}${c.meta.where ? ` · near “${esc(c.meta.where)}”` : ""}</small>
          ${c.message ? fbMsg(c) : ""}${opsLinks(c) ? `<div class="fb-own">${opsLinks(c)}</div>` : ""}
          ${c.shot ? `<img class="fb-shot" src="${esc(c.shot)}" alt="Screenshot">`
            : driveThumb(c.fileUrl) ? `<a href="${esc(c.fileUrl)}" target="_blank" rel="noopener"><img class="fb-shot" src="${esc(driveThumb(c.fileUrl))}" alt="Screenshot"></a>`
            : safeUrl(c.fileUrl) !== "#" ? `<a href="${esc(c.fileUrl)}" target="_blank" rel="noopener">🖼 View screenshot ↗</a>` : ""}
          ${c.replies.length ? `<div class="fb-replies">${c.replies.map(r => `
            <div class="fb-rp ${isTeam(r.name) ? "team" : ""}"><small><b>${esc(r.name || "Client")}</b>${isTeam(r.name) ? " · Louder team" : ""} · ${esc(fmtDate(r.timestamp, { month: "short", day: "numeric" }))}${opsLinks(r)}</small>${fbMsg(r)}</div>`).join("")}</div>` : ""}
          <div class="fb-acts">
            <a class="fb-open" href="${esc(safeUrl(reviewUrl(pg.review, c.n, c.id)))}">Show on the page →</a>
          </div>
          <form class="composer fb-reply" data-reply-ref="${esc(c.id)}" data-reply-task="${esc(c.taskId)}">
            <textarea name="msg" placeholder="Reply…" required style="min-height:40px"></textarea>
            <button class="btn btn-primary btn-sm" type="submit">Reply</button>
          </form>
        </div>`).join("")}</div>` : `<p style="color:var(--ink-3)">No open comments yet. Comments pinned on the designs show up here.</p>`}
    </div>`;
  }

  function renderTabs() {
    const all = tasks();
    const items = [
      { id: "overview", label: "Overview", dot: "#0f0e0c" },
      ...state.project.sections.map(s => ({ id: s.id, label: `${s.emoji} ${s.name}`, n: all.filter(t => t.section === s.id).length })),
      { id: "results", label: "📈 Results" },
      { id: "updates", label: "📰 Updates" }
    ];
    $("#tabs").innerHTML = items.map(i => `
      <button class="tab" role="tab" aria-selected="${state.tab === i.id}" data-tab="${i.id}">
        ${esc(i.label)}${i.n != null ? ` <span class="n">${i.n}</span>` : ""}
      </button>`).join("");
  }

  function render() {
    renderHero();
    renderWins();
    renderAttention();
    renderFocus();
    renderRedesign();
    renderPlan();
    renderTabs();
    renderView();
    if (state.openTask) renderDrawer(state.openTask);
    else if (state.openPage) renderPageDrawer(state.openPage);
  }

  /* ---------------- Views ---------------- */
  function renderView() {
    const v = $("#view");
    v.style.animation = "none"; void v.offsetWidth; v.style.animation = "";
    if (state.tab === "overview") v.innerHTML = viewOverview();
    else if (state.tab === "results") v.innerHTML = viewResults();
    else if (state.tab === "updates") v.innerHTML = viewUpdates();
    else v.innerHTML = viewSection(state.tab);
    requestAnimationFrame(() => $$(".progress > i[data-w]").forEach(i => { i.style.width = i.dataset.w + "%"; }));
    const s = $("#task-search");
    if (s) {
      s.addEventListener("input", e => {
        state.search = e.target.value;
        const pos = e.target.selectionStart;
        renderView();
        const again = $("#task-search");
        again.focus();
        again.setSelectionRange(pos, pos);
      });
    }
  }

  function viewOverview() {
    const p = state.project, all = tasks();
    const secCards = p.sections.map(s => {
      const ts = all.filter(t => t.section === s.id);
      const done = ts.filter(t => t.status === "done").length;
      const wait = ts.filter(t => t.status === "review" || t.status === "input").length;
      const pct = ts.length ? Math.round(done / ts.length * 100) : 0;
      return `
        <button class="sec-card" style="--c:${s.color}" data-tab="${s.id}">
          ${wait ? `<span class="flag">${wait} for you</span>` : ""}
          <div class="emoji">${s.emoji}</div>
          <h4>${esc(s.name)}</h4>
          <p>${gloss(s.plain)}</p>
          <div class="row"><span>${done} of ${ts.length} done</span><b>${pct}%</b></div>
          <div class="progress"><i data-w="${pct}"></i></div>
        </button>`;
    }).join("");

    const phases = (p.phases || []).map(ph => `
      <div class="phase ${ph.status}">
        <div class="bar"></div>
        <div class="tag">${ph.status === "current" ? "● We're here" : ph.status === "done" ? "Complete" : ph.status === "next" ? "Next" : "Later"}</div>
        <h5>${esc(ph.name)}</h5>
        <small>${esc(ph.dates)}</small>
        <p>${esc(ph.summary)}</p>
      </div>`).join("");

    const latest = sortedUpdates().slice(0, 2);
    return `
      <div class="section-head"><div><h2>Every area at a glance</h2><p>Tap any card to see its tasks.</p></div></div>
      <div class="section-cards">${secCards}</div>

      <div class="grid-2" style="margin-top:18px">
        <div>
          <div class="panel">
            <h3>🗺️ The plan</h3>
            <div class="roadmap">${phases}</div>
          </div>
          <div class="panel">
            <h3>📰 Latest updates</h3>
            ${feedHtml(latest)}
            <button class="btn btn-ghost btn-sm" data-tab="updates">See all updates →</button>
          </div>
        </div>
        <div class="panel">
          <h3>📈 Results snapshot</h3>
          <div class="kpi-mini">${(p.kpis || []).slice(0, 4).map(k => kpiHtml(k)).join("")}</div>
          <div style="margin-top:12px"><button class="btn btn-ghost btn-sm" data-tab="results">Full results →</button></div>
        </div>
      </div>`;
  }

  function kpiHtml(k) {
    const hasChange = k.change !== null && k.change !== undefined;
    const dir = !hasChange ? "flat" : k.change > 0 ? "up" : k.change < 0 ? "down" : "flat";
    const arrow = dir === "up" ? "▲" : dir === "down" ? "▼" : "•";
    const deltaText = !hasChange ? "Starting point" : k.change === 0 ? "No change since last check"
      : `${arrow} ${Math.abs(k.change).toLocaleString()}${k.changeUnit || ""} <span style="color:var(--ink-3);font-weight:500">since last check</span>`;
    return `
      <div class="kpi">
        <div class="label"><span>${esc(k.label)}</span>${k.sample ? `<span class="sample" title="Example numbers until real data is connected">sample</span>` : ""}</div>
        <div class="value">${Number(k.value).toLocaleString()}<small>${esc(k.unit || "")}</small></div>
        <div class="delta ${dir}">${deltaText}</div>
        ${sparkline(k.trend || [], dir === "down" ? "#c2311a" : "#00a676")}
        <p class="plain">${gloss(k.plain || "")}</p>
      </div>`;
  }

  function sparkline(data, color) {
    if (data.length < 2) return "";
    const w = 240, h = 48, pad = 4;
    const min = Math.min(...data), max = Math.max(...data), span = max - min || 1;
    const pts = data.map((v, i) => [pad + i * (w - pad * 2) / (data.length - 1), h - pad - ((v - min) / span) * (h - pad * 2)]);
    const line = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
    const area = line + ` L${pts[pts.length - 1][0].toFixed(1)} ${h} L${pts[0][0].toFixed(1)} ${h} Z`;
    const gid = "g" + Math.random().toString(36).slice(2, 7);
    const last = pts[pts.length - 1];
    return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".22"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
      <path d="${area}" fill="url(#${gid})"/>
      <path d="${line}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
      <circle cx="${last[0]}" cy="${last[1]}" r="3.5" fill="${color}"/>
    </svg>`;
  }

  function feedHtml(items) {
    if (!items.length) return `<p style="color:var(--ink-3)">No updates yet.</p>`;
    return `<ul class="feed">${items.map(u => `
      <li>
        <span class="pip"></span>
        <div>
          <time>${fmtDate(u.date, { weekday: "short", month: "short", day: "numeric" })}</time>
          <h4>${esc(u.title)}</h4>
          <p>${gloss(u.body)}</p>
          <div class="tags">${(u.tags || []).map(t => { const s = section(t); return `<span class="mini-tag" style="--c:${s.color}">${s.emoji} ${esc(s.name)}</span>`; }).join("")}</div>
        </div>
      </li>`).join("")}</ul>`;
  }

  function viewSection(id) {
    const s = section(id);
    const q = state.search.trim().toLowerCase();
    const ts = tasks().filter(t => t.section === id)
      .filter(t => !q || (t.title + " " + t.what + " " + (t.why || "")).toLowerCase().includes(q));
    const mode = state.viewMode[id] || (window.innerWidth < 640 ? "list" : "board");
    const all = tasks().filter(t => t.section === id);
    const done = all.filter(t => t.status === "done").length;
    const pct = all.length ? Math.round(done / all.length * 100) : 0;

    const head = `
      <div class="sec-intro" style="--c:${s.color}">
        <div class="title">
          <div class="big-emoji">${s.emoji}</div>
          <div>
            <h2>${esc(s.name)}</h2>
            <p>${gloss(s.plain)}</p>
          </div>
        </div>
        <div class="toolbar">
          <input class="search" id="task-search" type="search" placeholder="Search tasks…" value="${esc(state.search)}" aria-label="Search tasks" />
          <div class="seg" role="group" aria-label="View">
            <button data-mode="board" aria-pressed="${mode === "board"}">Board</button>
            <button data-mode="list" aria-pressed="${mode === "list"}">List</button>
          </div>
        </div>
      </div>
      <div style="--c:${s.color};margin-bottom:16px">
        <div class="row" style="display:flex;justify-content:space-between;font-size:13px;color:var(--ink-2);margin-bottom:6px"><span>${done} of ${all.length} tasks done</span><b>${pct}%</b></div>
        <div class="progress"><i data-w="${pct}"></i></div>
      </div>`;

    if (mode === "list") {
      const order = { input: 0, review: 1, doing: 2, todo: 3, done: 4 };
      const rows = ts.sort((a, b) => order[a.status] - order[b.status] || cmpDue(a, b));
      return head + `<div class="list">${rows.length ? rows.map(t => `
        <button class="list-row" style="--c:${s.color}" data-open="${esc(t.id)}">
          <span class="t"><i></i>${esc(t.title)}</span>
          <span>${statusPill(t)}</span>
          <small class="hide-sm">${esc(whenText(t))}</small>
          <span class="hide-sm"><span class="prio prio-${t.priority}">${esc(t.priority)}</span></span>
        </button>`).join("") : `<div class="col-empty">No tasks match.</div>`}</div>`;
    }

    return head + `<div class="board">${BOARD_ORDER.map(st => {
      const col = ts.filter(t => t.status === st);
      return `
        <div class="col">
          <div class="col-head"><span class="status ${STATUS[st].cls}">${STATUS[st].label}</span><span class="n">${col.length}</span></div>
          ${col.length ? col.map(t => taskCard(t, s)).join("") : `<div class="col-empty">Nothing here</div>`}
        </div>`;
    }).join("")}</div>`;
  }

  function statusPill(t) {
    const st = STATUS[t.status];
    return `<span class="status ${st.cls}">${st.label}</span>`;
  }
  function flagHtml(t) {
    if (t.flag === "approved") return `<span class="client-flag">✓ You approved</span>`;
    if (t.flag === "changes") return `<span class="client-flag changes">✎ Changes requested</span>`;
    if (t.flag === "received") return `<span class="client-flag">✓ Received, thanks!</span>`;
    return "";
  }
  function taskCard(t, s) {
    const n = threadFor(t).length;
    return `
      <button class="task" style="--c:${s.color}" data-open="${esc(t.id)}">
        <div class="t">${esc(t.title)}</div>
        <div class="m">
          <span class="prio prio-${t.priority}">${esc(t.priority)}</span>
          ${whenText(t) ? `<span>${esc(whenText(t))}</span>` : ""}
          ${n ? `<span>💬 ${n}</span>` : ""}
          ${flagHtml(t)}
        </div>
      </button>`;
  }

  function viewResults() {
    const p = state.project;
    const anySample = (p.kpis || []).some(k => k.sample);
    return `
      <div class="section-head"><div><h2>Results</h2><p>The numbers that show whether the work is paying off. Updated monthly.</p></div></div>
      ${anySample ? `<div class="mode-banner" style="width:auto;margin:0 0 14px">Numbers marked <span class="sample">sample</span> are examples. Real figures will replace them once Google Analytics and Search Console access are connected.</div>` : ""}
      <div class="kpi-grid">${(p.kpis || []).map(kpiHtml).join("")}</div>
      <div class="panel" style="margin-top:18px">
        <h3>📖 Jargon buster</h3>
        <div class="glossary">${Object.entries(p.glossary || {}).map(([k, v]) => `<div><b>${esc(k)}</b>${esc(v)}</div>`).join("")}</div>
      </div>`;
  }

  function viewUpdates() {
    const p = state.project;
    const mine = allResponses().filter(r => r.taskId === "GENERAL").reverse();
    return `
      <div class="grid-2">
        <div class="panel">
          <h3>📰 Progress updates</h3>
          ${feedHtml(sortedUpdates())}
        </div>
        <div>
          <div class="panel">
            <h3>💬 Your messages</h3>
            ${mine.length ? mine.map(r => messageHtml(r)).join("") : `<p style="color:var(--ink-3);margin-top:0">Questions, ideas or files you send us will show up here.</p>`}
            <button class="btn btn-primary btn-sm" data-message>💬 Send a message</button>
          </div>
          <div class="panel">
            <h3>📖 Jargon buster</h3>
            <div class="glossary" style="grid-template-columns:1fr">${Object.entries(p.glossary || {}).slice(0, 4).map(([k, v]) => `<div><b>${esc(k)}</b>${esc(v)}</div>`).join("")}</div>
            <button class="btn btn-ghost btn-sm" style="margin-top:10px" data-tab="results">All terms →</button>
          </div>
        </div>
      </div>`;
  }

  /* ---------------- Drawer ---------------- */
  function threadFor(t) {
    const agency = (t.comments || []).map(c => ({ who: c.by === "client" ? "client" : "agency", name: c.by === "client" ? "You" : state.project.agency.name, date: c.date, text: c.text }));
    const client = allResponses().filter(r => r.taskId === t.id).map(r => ({ who: "client", name: r.name || "Client", date: r.timestamp, text: r.message, action: r.action, link: r.link, fileName: r.fileName, fileUrl: r.fileUrl }));
    return [...agency, ...client].sort((a, b) => new Date(a.date) - new Date(b.date));
  }

  function messageHtml(m) {
    const badge = { approve: ["approve", "✓ Approved"], changes: ["changes", "✎ Requested changes"], input: ["input", "↑ Sent"], message: null }[m.action];
    const who = m.who || "client";
    const name = m.name || "Client";
    return `
      <div class="msg">
        <div class="avatar ${who}">${esc(initials(name))}</div>
        <div class="bubble">
          <div class="who"><b>${esc(name)}</b> · ${esc(fmtDate(m.date || m.timestamp, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) || fmtDate(m.date))}</div>
          ${badge ? `<span class="badge ${badge[0]}">${badge[1]}</span>` : ""}
          ${(m.text || m.message) ? `<p>${esc(m.text || m.message)}</p>` : ""}
          ${m.link ? `<p>🔗 <a href="${esc(safeUrl(m.link))}" target="_blank" rel="noopener">${esc(m.link)}</a></p>` : ""}
          ${m.fileName ? `<p>📎 ${m.fileUrl ? `<a href="${esc(safeUrl(m.fileUrl))}" target="_blank" rel="noopener">${esc(m.fileName)}</a>` : esc(m.fileName)}</p>` : ""}
        </div>
      </div>`;
  }
  function safeUrl(u) { return /^https?:\/\//i.test(u) || /^la-review\/[\w#~.-]*$/.test(u || "") ? u : "#"; }

  function openDrawer(id) {
    state.openPage = null;
    state.openTask = id;
    renderDrawer(id);
    $("#scrim").hidden = false;
    const d = $("#drawer");
    d.setAttribute("aria-hidden", "false");
    requestAnimationFrame(() => { d.classList.add("open"); $(".close", d)?.focus(); });
  }
  function closeDrawer() {
    state.openTask = null;
    state.openPage = null;
    const d = $("#drawer");
    d.classList.remove("open");
    d.setAttribute("aria-hidden", "true");
    $("#scrim").hidden = true;
  }

  function renderDrawer(id) {
    const t = tasks().find(x => x.id === id);
    if (!t) return closeDrawer();
    const s = section(t.section);
    const thread = threadFor(t);
    let actionBox = "";
    if (t.status === "review" && t.review) {
      actionBox = `
        <div class="ask-box">
          <h4>Needs your review</h4>
          <p>${gloss(t.ask || "")}</p>
          ${reviewProgress(t.review)}
          <div class="actions"><a class="btn btn-approve" href="${esc(safeUrl(t.review.url))}">🎨 Open the designs →</a></div>
        </div>`;
    } else if (t.status === "review") {
      actionBox = `
        <div class="ask-box">
          <h4>Needs your OK</h4>
          <p>${gloss(t.ask || "Please review and approve.")}</p>
          <div class="actions">
            <button class="btn btn-approve" data-approve="${esc(t.id)}">✓ Approve</button>
            <button class="btn btn-change" data-changes="${esc(t.id)}">Request changes</button>
          </div>
        </div>`;
    } else if (t.status === "input") {
      actionBox = `
        <div class="ask-box">
          <h4>We need this from you</h4>
          <p>${gloss(t.ask || "")}</p>
          <div class="actions"><button class="btn btn-send" data-input="${esc(t.id)}">↑ Send it</button></div>
        </div>`;
    } else if (t.flag === "approved") actionBox = `<div class="done-box">✓ You approved this. We'll take it from here.</div>`;
    else if (t.flag === "changes") actionBox = `<div class="changes-box">✎ You asked for changes. We're on it and will send a new version.</div>`;
    else if (t.flag === "received") actionBox = `<div class="done-box">✓ Got it, thank you! We're working on it.</div>`;

    const link = t.link && (t.link.label || t.link.url) ? (t.link.url && t.link.url !== "#"
      ? `<a class="deliverable" href="${esc(safeUrl(t.link.url))}" target="_blank" rel="noopener"><span>📄 ${esc(t.link.label || "Open link")}</span><span>↗</span></a>`
      : `<div class="deliverable soon"><span>📄 ${esc(t.link.label)}</span><span>link coming soon</span></div>`) : "";

    $("#drawer").innerHTML = `
      <div class="drawer-head" style="--c:${s.color}">
        <div class="top">
          <span class="mini-tag" style="--c:${s.color}">${s.emoji} ${esc(s.name)} · ${esc(t.id)}</span>
          <button class="close" data-close aria-label="Close">×</button>
        </div>
        <h2 id="drawer-title">${esc(t.title)}</h2>
        <div class="facts">
          ${statusPill(t)}
          <span class="prio prio-${t.priority}">${esc(t.priority)} priority</span>
          ${t.due ? `<span>📅 ${t.status === "done" ? "Finished" : "Due"} ${fmtDate(t.due, { weekday: "short", month: "short", day: "numeric" })}</span>` : ""}
          ${t.updated ? `<span>🕒 Updated ${fmtDate(t.updated, { month: "short", day: "numeric" })}</span>` : ""}
        </div>
      </div>
      <div class="drawer-body">
        ${actionBox}
        ${link}
        <div class="explain"><h4>What this is</h4><p>${gloss(t.what)}</p></div>
        ${t.why ? `<div class="explain"><h4>Why it matters</h4><p>${gloss(t.why)}</p></div>` : ""}
        <div class="thread">
          <h4>Conversation</h4>
          ${thread.length ? thread.map(messageHtml).join("") : `<p style="color:var(--ink-3)">No comments yet. Ask anything below.</p>`}
          <form class="composer" data-comment="${esc(t.id)}">
            <textarea name="msg" placeholder="Ask a question or leave a note…" required style="min-height:48px"></textarea>
            <button class="btn btn-primary" type="submit">Send</button>
          </form>
        </div>
      </div>`;
  }

  /* ---------------- Modals ---------------- */
  function openModal(html, onReady) {
    const wrap = $("#modal");
    $(".modal", wrap).innerHTML = html;
    wrap.hidden = false;
    onReady && onReady($(".modal", wrap));
    setTimeout(() => ($("textarea, input:not([type=file]), .btn-approve, .btn-send", wrap) || $(".close", wrap))?.focus(), 30);
  }
  function closeModal() { $("#modal").hidden = true; }

  /* Who is writing: the client contact or the agency (picked in the top bar or in each form). */
  function people() {
    const p = state.project || {};
    return [(p.client || {}).contactFirstName, String((p.agency || {}).name || "").split(" ")[0]].filter(Boolean);
  }
  function setName(n) { localStorage.setItem(NAME_KEY, n); renderWho(); }
  function renderWho() {
    const s = $("#who"); if (!s) return;
    const n = getName(), ps = people();
    s.innerHTML = (n ? "" : `<option value="">Choose…</option>`)
      + ps.map(p => `<option value="${esc(p)}" ${p === n ? "selected" : ""}>${esc(p)}</option>`).join("")
      + (n && !ps.includes(n) ? `<option value="${esc(n)}" selected>${esc(n)}</option>` : "")
      + `<option value="__other">Someone else…</option>`;
  }
  function pickName() {
    return new Promise(resolve => {
      let done = false;
      const finish = v => { if (done) return; done = true; if (v) setName(v); closeModal(); resolve(v || ""); };
      openModal(`
        <div class="modal-head"><div><h3 id="modal-title">Who's writing?</h3><p>So everyone knows who said what.</p></div><button class="close" data-modal-close aria-label="Close">×</button></div>
        <div class="modal-body">
          <div class="who-big">${people().map(p => `<button type="button" class="btn btn-primary" data-who="${esc(p)}">${esc(p)}</button>`).join("")}</div>
          <form id="who-other" class="who-other"><input type="text" name="n" placeholder="Someone else? Type a name" /><button class="btn btn-ghost" type="submit">OK</button></form>
        </div>`, m => {
        $$("[data-who]", m).forEach(b => b.addEventListener("click", () => finish(b.dataset.who)));
        $("#who-other", m).addEventListener("submit", e => { e.preventDefault(); const v = e.target.elements.n.value.trim(); if (v) finish(v); });
        $$("[data-modal-close]", m).forEach(b => b.addEventListener("click", () => finish("")));
      });
    });
  }
  async function ensureName() { return getName() || await pickName(); }
  function nameField() {
    const n = getName(), ps = people();
    const opts = n && !ps.includes(n) ? [...ps, n] : ps;
    return `<div class="field who-field"><span>Who's this from?</span><div class="who-chips">${opts.map(p => `
      <label><input type="radio" name="name" value="${esc(p)}" required ${p === n ? "checked" : ""}><span>${esc(p)}</span></label>`).join("")}</div></div>`;
  }
  function rememberName(form) {
    const n = form.elements.name?.value?.trim();
    if (n) setName(n);
  }

  function modalApprove(id) {
    const t = tasks().find(x => x.id === id);
    openModal(`
      <div class="modal-head"><div><h3 id="modal-title">Approve “${esc(t.title)}”?</h3><p>We'll get going straight away.</p></div><button class="close" data-modal-close aria-label="Close">×</button></div>
      <form id="m-form">
        <div class="modal-body">
          ${nameField()}
          <label class="field"><span>Anything to add? <small style="color:var(--ink-3);font-weight:500">(optional)</small></span><textarea name="msg" placeholder="e.g. Looks great!"></textarea></label>
        </div>
        <div class="modal-foot"><button type="button" class="btn btn-ghost" data-modal-close>Cancel</button><button class="btn btn-approve" type="submit">✓ Yes, approve</button></div>
      </form>`, m => {
      $("#m-form", m).addEventListener("submit", async e => {
        e.preventDefault();
        rememberName(e.target);
        closeModal();
        await submit({ taskId: id, action: "approve", message: e.target.elements.msg.value.trim() });
        confetti();
        toast("Approved! Thank you 🎉");
        render();
      });
    });
  }

  function modalChanges(id) {
    const t = tasks().find(x => x.id === id);
    openModal(`
      <div class="modal-head"><div><h3 id="modal-title">What should we change?</h3><p>${esc(t.title)}</p></div><button class="close" data-modal-close aria-label="Close">×</button></div>
      <form id="m-form">
        <div class="modal-body">
          ${nameField()}
          <label class="field"><span>Your feedback</span><textarea name="msg" required placeholder="Be as specific as you like: what to keep, what to change, any examples you love."></textarea></label>
          <label class="field"><span>Example or reference link <small style="color:var(--ink-3);font-weight:500">(optional)</small></span><input type="url" name="link" placeholder="https://" /></label>
        </div>
        <div class="modal-foot"><button type="button" class="btn btn-ghost" data-modal-close>Cancel</button><button class="btn btn-primary" type="submit">Send feedback</button></div>
      </form>`, m => {
      $("#m-form", m).addEventListener("submit", async e => {
        e.preventDefault();
        rememberName(e.target);
        closeModal();
        await submit({ taskId: id, action: "changes", message: e.target.elements.msg.value.trim(), link: e.target.elements.link.value.trim() });
        toast("Got it. We'll send a new version.");
        render();
      });
    });
  }

  function fileField() {
    return `
      <label class="field"><span>Attach a file <small style="color:var(--ink-3);font-weight:500">(optional, up to ${MAX_FILE_MB} MB)</small></span>
        <div class="drop" id="drop">
          <input type="file" name="file" />
          <div id="drop-label">📎 Drop a file here or <u>browse</u></div>
        </div>
        ${CONFIG.responsesEndpoint ? "" : `<div class="hint">Preview mode: only the file name is saved for now.</div>`}
      </label>`;
  }
  function wireDrop(m) {
    const drop = $("#drop", m), input = $("input[type=file]", m), label = $("#drop-label", m);
    if (!drop) return;
    const show = () => {
      const f = input.files[0];
      if (!f) return;
      if (f.size > MAX_FILE_MB * 1024 * 1024) { toast(`That file is over ${MAX_FILE_MB} MB. Please share a link instead.`); input.value = ""; label.innerHTML = "📎 Drop a file here or <u>browse</u>"; return; }
      label.textContent = "📎 " + f.name;
    };
    drop.addEventListener("click", () => input.click());
    input.addEventListener("click", e => e.stopPropagation());
    input.addEventListener("change", show);
    ["dragenter", "dragover"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add("over"); }));
    ["dragleave", "drop"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove("over"); }));
    drop.addEventListener("drop", e => { if (e.dataTransfer.files.length) { input.files = e.dataTransfer.files; show(); } });
  }

  function modalInput(id) {
    const t = tasks().find(x => x.id === id);
    openModal(`
      <div class="modal-head"><div><h3 id="modal-title">${esc(t.title)}</h3><p>${esc(t.ask || "")}</p></div><button class="close" data-modal-close aria-label="Close">×</button></div>
      <form id="m-form">
        <div class="modal-body">
          ${nameField()}
          <label class="field"><span>Message</span><textarea name="msg" placeholder="Anything we should know?"></textarea></label>
          <label class="field"><span>Link <small style="color:var(--ink-3);font-weight:500">(Google Drive, Dropbox, etc.)</small></span><input type="url" name="link" placeholder="https://" /></label>
          ${fileField()}
        </div>
        <div class="modal-foot"><button type="button" class="btn btn-ghost" data-modal-close>Cancel</button><button class="btn btn-send" type="submit">↑ Send</button></div>
      </form>`, m => {
      wireDrop(m);
      $("#m-form", m).addEventListener("submit", async e => {
        e.preventDefault();
        const f = e.target;
        const file = f.elements.file.files[0];
        if (!f.elements.msg.value.trim() && !f.elements.link.value.trim() && !file) { toast("Add a message, link or file first."); return; }
        rememberName(f);
        const btn = $("button[type=submit]", f); btn.disabled = true; btn.textContent = "Sending…";
        await submit({ taskId: id, action: "input", message: f.elements.msg.value.trim(), link: f.elements.link.value.trim() }, file);
        closeModal();
        confetti(60);
        toast("Sent! Thank you 🙌");
        render();
      });
    });
  }

  function modalMessage() {
    const types = ["Question", "Idea", "Change request", "Sending something"];
    openModal(`
      <div class="modal-head"><div><h3 id="modal-title">Message the team</h3><p>Questions, ideas, files. Anything goes. We usually reply within one business day.</p></div><button class="close" data-modal-close aria-label="Close">×</button></div>
      <form id="m-form">
        <div class="modal-body">
          ${nameField()}
          <div class="field" style="margin-bottom:14px"><span style="display:block;font-size:13px;font-weight:600;margin-bottom:6px">What's it about?</span>
            <div class="chips">${types.map((t, i) => `<button type="button" class="chip-opt" aria-pressed="${i === 0}" data-type="${esc(t)}">${esc(t)}</button>`).join("")}</div>
          </div>
          <label class="field"><span>Area</span>
            <select name="area"><option value="">General</option>${state.project.sections.map(s => `<option value="${s.id}">${s.emoji} ${esc(s.name)}</option>`).join("")}</select>
          </label>
          <label class="field"><span>Message</span><textarea name="msg" required placeholder="Type your message…"></textarea></label>
          <label class="field"><span>Link <small style="color:var(--ink-3);font-weight:500">(optional)</small></span><input type="url" name="link" placeholder="https://" /></label>
          ${fileField()}
        </div>
        <div class="modal-foot"><button type="button" class="btn btn-ghost" data-modal-close>Cancel</button><button class="btn btn-primary" type="submit">Send message</button></div>
      </form>`, m => {
      wireDrop(m);
      let type = types[0];
      $$(".chip-opt", m).forEach(b => b.addEventListener("click", () => {
        $$(".chip-opt", m).forEach(x => x.setAttribute("aria-pressed", "false"));
        b.setAttribute("aria-pressed", "true");
        type = b.dataset.type;
      }));
      $("#m-form", m).addEventListener("submit", async e => {
        e.preventDefault();
        const f = e.target;
        rememberName(f);
        const area = f.elements.area.value;
        const prefix = `[${type}${area ? " · " + section(area).name : ""}] `;
        const btn = $("button[type=submit]", f); btn.disabled = true; btn.textContent = "Sending…";
        await submit({ taskId: "GENERAL", action: "message", message: prefix + f.elements.msg.value.trim(), link: f.elements.link.value.trim() }, f.elements.file.files[0]);
        closeModal();
        toast("Message sent ✉️");
        render();
      });
    });
  }

  function modalHelp() {
    openModal(`
      <div class="modal-head"><div><h3 id="modal-title">How this dashboard works</h3><p>Everything about your project, in one link. No emails to dig through.</p></div><button class="close" data-modal-close aria-label="Close">×</button></div>
      <div class="modal-body">
        <ol class="steps">
          <li><span class="num">1</span><div><b>Check “Your to-do”</b><span>Anything that needs your OK or something from you is at the top, with one-click buttons.</span></div></li>
          <li><span class="num">2</span><div><b>Browse by area</b><span>SEO, AI Search, Design & CRO and more. Tap any task to see what it is, why it matters, and to leave a comment.</span></div></li>
          <li><span class="num">3</span><div><b>Watch the results</b><span>See progress, weekly updates and the numbers that matter. Hover any <span class="term" data-tip="Like this! Hover or tap dotted words for a plain-English explanation.">dotted word</span> for a quick explanation.</span></div></li>
        </ol>
        <div class="legend">${BOARD_ORDER.map(s => `<span class="status ${STATUS[s].cls}">${STATUS[s].label}</span>`).join("")}</div>
      </div>
      <div class="modal-foot"><button class="btn btn-primary" data-modal-close>Got it 👍</button></div>`);
  }

  /* ---------------- Toast & confetti ---------------- */
  let toastTimer;
  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.hidden = false;
    t.style.animation = "none"; void t.offsetWidth; t.style.animation = "";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
  }

  function confetti(count = 140) {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const c = $("#confetti"), ctx = c.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    c.width = innerWidth * dpr; c.height = innerHeight * dpr; ctx.scale(dpr, dpr);
    const colors = ["#ff4d2e", "#d9ff4a", "#0f0e0c", "#3b5bff", "#9b4dff", "#00a676", "#f2a100"];
    const parts = Array.from({ length: count }, () => ({
      x: innerWidth / 2 + (Math.random() - .5) * 200, y: innerHeight * .45,
      vx: (Math.random() - .5) * 16, vy: -Math.random() * 16 - 6,
      w: 6 + Math.random() * 6, h: 8 + Math.random() * 8, r: Math.random() * 6, vr: (Math.random() - .5) * .4,
      c: colors[Math.floor(Math.random() * colors.length)]
    }));
    let frame = 0;
    (function tick() {
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      parts.forEach(p => {
        p.vy += .45; p.vx *= .99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); ctx.restore();
      });
      if (++frame < 160) requestAnimationFrame(tick); else ctx.clearRect(0, 0, innerWidth, innerHeight);
    })();
  }

  /* ---------------- Events ---------------- */
  function setTab(id, scroll = true) {
    state.tab = id;
    state.search = "";
    if (location.hash.slice(1) !== id) history.replaceState(null, "", "#" + id);
    renderTabs();
    renderView();
    if (scroll) $("#tabs").scrollIntoView({ behavior: "smooth", block: "start" });
    $(`.tab[data-tab="${id}"]`)?.scrollIntoView({ inline: "center", block: "nearest" });
  }

  document.addEventListener("click", e => {
    const el = e.target.closest("[data-page],[data-toggle-plan],[data-toggle-asks],[data-tab],[data-open],[data-approve],[data-changes],[data-input],[data-mode],[data-close],[data-modal-close],[data-message]");
    if (!el) return;
    if (el.dataset.page) return openPageDrawer(el.dataset.page);
    if (el.hasAttribute("data-toggle-plan")) { state.showPlan = !state.showPlan; renderPlan(); if (state.showPlan) $("#plan").scrollIntoView({ behavior: "smooth", block: "start" }); return; }
    if (el.hasAttribute("data-toggle-asks")) { state.showAllAsks = !state.showAllAsks; return renderAttention(); }
    if (el.dataset.tab) return setTab(el.dataset.tab);
    if (el.dataset.open) return openDrawer(el.dataset.open);
    if (el.dataset.approve) return modalApprove(el.dataset.approve);
    if (el.dataset.changes) return modalChanges(el.dataset.changes);
    if (el.dataset.input) return modalInput(el.dataset.input);
    if (el.dataset.mode) { state.viewMode[state.tab] = el.dataset.mode; return renderView(); }
    if (el.hasAttribute("data-close")) return closeDrawer();
    if (el.hasAttribute("data-modal-close")) return closeModal();
    if (el.hasAttribute("data-message")) return modalMessage();
  });

  document.addEventListener("click", async e => {
    const b = e.target.closest("[data-fb-edit],[data-fb-del]"); if (!b) return;
    e.preventDefault();
    if (b.dataset.fbDel) {
      if (!confirm("Delete this? It will be removed for everyone.")) return;
      b.disabled = true;
      await submit({ taskId: b.dataset.fbTask, action: "message", message: "", meta: { ref: b.dataset.fbDel, op: "delete" } });
      toast("Deleted"); render(); return;
    }
    const ref = b.dataset.fbEdit, task = b.dataset.fbTask;
    openModal(`
      <div class="modal-head"><div><h3 id="modal-title">Edit</h3></div><button class="close" data-modal-close aria-label="Close">×</button></div>
      <form id="m-form">
        <div class="modal-body"><label class="field"><span>Your text</span><textarea name="msg" required></textarea></label></div>
        <div class="modal-foot"><button type="button" class="btn btn-ghost" data-modal-close>Cancel</button><button class="btn btn-primary" type="submit">Save</button></div>
      </form>`, m => {
      $("textarea", m).value = b.dataset.fbText || "";
      $("#m-form", m).addEventListener("submit", async ev => {
        ev.preventDefault();
        const msg = ev.target.elements.msg.value.trim(); if (!msg) return;
        closeModal();
        await submit({ taskId: task, action: "message", message: msg, meta: { ref, op: "edit" } });
        toast("Saved ✓"); render();
      });
    });
  });

  document.addEventListener("submit", async e => {
    const rf = e.target.closest("form[data-reply-ref]");
    if (rf) {
      e.preventDefault();
      const text = rf.elements.msg.value.trim();
      if (!text) return;
      if (!(await ensureName())) return;
      $("button[type=submit]", rf).disabled = true;
      await submit({ taskId: rf.dataset.replyTask, action: "message", message: text, meta: Object.assign({ ref: rf.dataset.replyRef, reply: true }, rf.dataset.replyNote ? { note: rf.dataset.replyNote } : {}) });
      toast("Reply sent ↩");
      render();
      return;
    }
    const form = e.target.closest("form[data-comment]");
    if (!form) return;
    e.preventDefault();
    const text = form.elements.msg.value.trim();
    if (!text) return;
    if (!(await ensureName())) return;
    await submit({ taskId: form.dataset.comment, action: "message", message: text });
    toast("Comment sent 💬");
    render();
  });

  $("#scrim").addEventListener("click", closeDrawer);
  $("#modal").addEventListener("click", e => { if (e.target.id === "modal") closeModal(); });
  document.addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    if (!$("#modal").hidden) closeModal();
    else if (state.openTask || state.openPage) closeDrawer();
  });
  $("#message-btn").addEventListener("click", modalMessage);
  $("#who").addEventListener("change", async e => {
    const v = e.target.value;
    if (v === "__other") { localStorage.removeItem(NAME_KEY); await pickName(); renderWho(); render(); }
    else if (v) { setName(v); render(); }
  });
  $("#help-btn").addEventListener("click", modalHelp);
  $("#brand").addEventListener("click", e => { e.preventDefault(); window.scrollTo({ top: 0, behavior: "smooth" }); setTab("overview", false); });
  window.addEventListener("hashchange", () => {
    const h = location.hash.slice(1);
    if (h && h !== state.tab && validTab(h)) setTab(h, false);
  });

  function validTab(id) {
    return ["overview", "results", "updates"].includes(id) || state.project.sections.some(s => s.id === id);
  }

  /* ---------------- Boot ---------------- */
  async function boot() {
    try {
      const res = await fetch("data/project.json", { cache: "no-store" });
      state.project = await res.json();
    } catch (e) {
      $("#hero").innerHTML = `<div><h1>Couldn't load the project data.</h1><p class="lead">If you opened this file directly, run it from a web server or GitHub Pages instead.</p></div>`;
      return;
    }
    const h = location.hash.slice(1);
    if (h && validTab(h)) state.tab = h;
    renderChrome();
    renderWho();
    render();
    loadNotes();
    await fetchRemote();
    if (await flushLocal()) await fetchRemote();
    render();
    if (CONFIG.responsesEndpoint && CONFIG.refreshSeconds > 0) {
      setInterval(async () => { if (document.visibilityState === "visible" && !$$("#drawer textarea").some(t => t.value.trim())) { await fetchRemote(); render(); } }, CONFIG.refreshSeconds * 1000);
    }
    if (!localStorage.getItem(SEEN_KEY)) {
      localStorage.setItem(SEEN_KEY, "1");
      setTimeout(modalHelp, 700);
    }
  }
  boot();
})();
