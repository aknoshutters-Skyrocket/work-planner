/* ==========================================================================
   Work Planner — app logic
   --------------------------------------------------------------------------
   How the pieces connect (plain English):
   1. DATA lives in a Google Sheet (one tab per kind of thing: Tasks, Money...).
   2. This file signs you in with Google, reads every tab, and turns each row
      into a JavaScript object (e.g. {id:"T001", title:"...", date:"2026-12-07"}).
   3. The screens (Day, Month, Money, Pillars, 10 PM review) are drawn from
      those objects.
   4. When you tick or edit something, the change is shown instantly and then
      written back to the same row in the Sheet.
   5. Claude edits the same Sheet from chat, so a refresh shows Claude's changes.
   Until a Sheet is connected, the app runs on made-up demo data.
   ========================================================================== */

(() => {
  "use strict";

  // ---------- Small helpers ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseISO = (s) => {
    const [y, m, d] = s.split("-").map(Number);
    return new Date(y, m - 1, d);
  };
  const todayISO = () => iso(new Date());
  const addDays = (s, n) => {
    const d = parseISO(s);
    d.setDate(d.getDate() + n);
    return iso(d);
  };
  const daysBetween = (a, b) => Math.round((parseISO(b) - parseISO(a)) / 86400000);
  const rupees = (n) => "₹" + Math.round(Number(n) || 0).toLocaleString("en-IN");
  const shortRupees = (n) => {
    n = Number(n) || 0;
    return n >= 1000 ? "₹" + (n / 1000).toFixed(n % 1000 ? 1 : 0) + "K" : "₹" + n;
  };
  const num = (v) => {
    const n = Number(String(v ?? "").replace(/[^\d.-]/g, ""));
    return Number.isFinite(n) ? n : 0;
  };
  const fmt = (s, opts) => parseISO(s).toLocaleDateString("en-IN", opts);
  const store = {
    get(k, d) {
      try {
        const v = localStorage.getItem("wp_" + k);
        return v === null ? d : JSON.parse(v);
      } catch {
        return d;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem("wp_" + k, JSON.stringify(v));
      } catch {
        /* storage unavailable: ignore */
      }
    },
  };

  // Accepts "2026-12-07", "07/12/2026", "Dec 7, 2026" etc. and returns "2026-12-07" or "".
  function normDate(v) {
    const s = String(v ?? "").trim();
    if (!s) return "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const dmy = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    if (dmy) return `${dmy[3]}-${pad(dmy[2])}-${pad(dmy[1])}`; // Indian order: day first
    const d = new Date(s);
    return isNaN(d) ? "" : iso(d);
  }

  // Colour helpers: soft background + readable text from one hex colour.
  function hexToRgb(hex) {
    const h = String(hex || "#3D7BFF").replace("#", "");
    const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h.padEnd(6, "0");
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
  }
  const tint = (hex, a) => `rgba(${hexToRgb(hex).join(",")},${a})`;
  const shade = (hex, f = 0.45) => `rgb(${hexToRgb(hex).map((c) => Math.round(c * (1 - f))).join(",")})`;

  // ---------- Sheet layout (tab name + columns) ----------
  const SCHEMA = {
    tasks: { tab: "Tasks", cols: ["id", "date", "title", "priority", "pillar", "block", "status", "notes"] },
    money: { tab: "Money", cols: ["id", "date", "type", "party", "amount", "status", "notes"] },
    habits: { tab: "Habits", cols: ["id", "name", "minutes", "every_days", "start_date", "block", "active"] },
    habitLog: { tab: "HabitLog", cols: ["date", "habit_id", "done"] },
    pillars: { tab: "Pillars", cols: ["id", "name", "color", "goal", "progress", "next_step"] },
    blocks: { tab: "Blocks", cols: ["code", "start", "end", "label"] },
    notes: { tab: "Notes", cols: ["date", "text"] },
  };
  const DATE_FIELDS = new Set(["date", "start_date"]);
  const NUM_FIELDS = new Set(["amount", "progress", "minutes", "every_days"]);

  // ---------- App state ----------
  const CFG = window.PLANNER_CONFIG || {};
  const state = {
    mode: store.get("mode", "demo"), // "demo" | "sheet"
    data: null,
    headers: {}, // actual header order per tab, read from the Sheet
    view: "day",
    selected: todayISO(),
    filter: store.get("filter", "all"),
    monthCursor: todayISO().slice(0, 8) + "01",
    lastLoad: 0,
  };

  // ======================================================================
  // DATA SOURCE 1: demo data (stored in this browser only)
  // ======================================================================
  function loadDemo() {
    state.data = store.get("demo_data", null) || window.SAMPLE_DATA();
    cleanData();
  }
  const saveDemo = () => store.set("demo_data", state.data);

  // ======================================================================
  // DATA SOURCE 2: Google Sheet (via Google sign-in + Sheets API)
  // ======================================================================
  let token = store.get("token", null); // {value, expires}
  const tokenValid = () => token && Date.now() < token.expires - 60000;
  const clientId = () => store.get("clientId", "") || CFG.clientId || "";
  const sheetId = () => store.get("sheetId", "");

  function requestToken(prompt = "") {
    return new Promise((resolve, reject) => {
      if (!window.google?.accounts?.oauth2) return reject(new Error("Google sign-in is still loading. Try again in a moment."));
      if (!clientId()) return reject(new Error("Add your Google OAuth Client ID in Settings."));
      const client = google.accounts.oauth2.initTokenClient({
        client_id: clientId(),
        scope: CFG.scope || "https://www.googleapis.com/auth/spreadsheets",
        prompt,
        callback: (r) => {
          if (r.error) return reject(new Error(r.error_description || r.error));
          token = { value: r.access_token, expires: Date.now() + r.expires_in * 1000 };
          store.set("token", token);
          resolve(token.value);
        },
        error_callback: (e) => reject(new Error(e?.message || e?.type || "Sign-in was closed")),
      });
      client.requestAccessToken();
    });
  }

  async function api(path, opts = {}, retried = false) {
    if (!tokenValid()) await requestToken();
    const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId()}${path}`, {
      ...opts,
      headers: { Authorization: `Bearer ${token.value}`, "Content-Type": "application/json" },
    });
    if (res.status === 401 && !retried) {
      token = null;
      store.set("token", null);
      return api(path, opts, true);
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body?.error?.message || `Google Sheets error ${res.status}`);
    }
    return res.json();
  }

  async function loadSheet() {
    const kinds = Object.keys(SCHEMA);
    const q = kinds.map((k) => "ranges=" + encodeURIComponent(`${SCHEMA[k].tab}!A1:Z2000`)).join("&");
    const out = await api(`/values:batchGet?${q}&valueRenderOption=FORMATTED_VALUE`);
    const data = {};
    out.valueRanges.forEach((vr, i) => {
      const kind = kinds[i];
      const rows = vr.values || [];
      const header = (rows[0] || SCHEMA[kind].cols).map((h) => String(h).trim().toLowerCase());
      state.headers[kind] = header;
      data[kind] = [];
      for (let r = 1; r < rows.length; r++) {
        const row = rows[r];
        if (!row || row.every((c) => String(c).trim() === "")) continue;
        const obj = { _row: r + 1 };
        header.forEach((h, c) => (obj[h] = row[c] ?? ""));
        data[kind].push(obj);
      }
    });
    state.data = data;
    cleanData();
    state.lastLoad = Date.now();
  }

  // Make values consistent no matter who typed them (app, Claude or you in the Sheet).
  function cleanData() {
    const d = state.data;
    Object.keys(SCHEMA).forEach((k) => (d[k] = d[k] || []));
    Object.values(d).forEach((list) =>
      list.forEach((o) => {
        for (const f of Object.keys(o)) {
          if (DATE_FIELDS.has(f)) o[f] = normDate(o[f]);
          else if (NUM_FIELDS.has(f)) o[f] = num(o[f]);
          else if (f !== "_row") o[f] = String(o[f] ?? "").trim();
        }
      })
    );
    d.tasks.forEach((t) => {
      t.priority = (t.priority || "normal").toLowerCase();
      t.status = (t.status || "todo").toLowerCase();
      t.block = t.block || "Any";
    });
    d.money.forEach((m) => {
      m.type = (m.type || "out").toLowerCase();
      m.status = (m.status || "pending").toLowerCase();
    });
    d.habits.forEach((h) => (h.every_days = h.every_days || 1));
  }

  // Write one object back to its Sheet row (or add a new row).
  async function persist(kind, obj) {
    if (state.mode !== "sheet") return saveDemo();
    const header = state.headers[kind] || SCHEMA[kind].cols;
    const row = header.map((h) => (obj[h] === undefined ? "" : obj[h]));
    const tab = SCHEMA[kind].tab;
    const last = String.fromCharCode(64 + header.length);
    try {
      setSync("saving");
      if (obj._row) {
        await api(`/values/${encodeURIComponent(`${tab}!A${obj._row}:${last}${obj._row}`)}?valueInputOption=RAW`, {
          method: "PUT",
          body: JSON.stringify({ values: [row] }),
        });
      } else {
        const r = await api(
          `/values/${encodeURIComponent(`${tab}!A1`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
          { method: "POST", body: JSON.stringify({ values: [row] }) }
        );
        const m = r?.updates?.updatedRange?.match(/!A(\d+)/);
        if (m) obj._row = Number(m[1]);
      }
      setSync("live");
    } catch (e) {
      setSync("error");
      toast("Could not save: " + e.message);
    }
  }

  function nextId(kind, prefix) {
    const max = state.data[kind].reduce((m, o) => Math.max(m, num(String(o.id).replace(prefix, ""))), 0);
    return prefix + String(max + 1).padStart(3, "0");
  }

  // ---------- Loading + sync pill ----------
  async function load({ interactive = false } = {}) {
    const btn = $("#refreshBtn");
    btn.classList.add("spin");
    try {
      if (state.mode === "sheet" && sheetId()) {
        if (!tokenValid() && !interactive) {
          if (!state.data) loadDemoPlaceholder();
          setSync("signin");
          return;
        }
        setSync("saving");
        await loadSheet();
        setSync("live");
      } else {
        state.mode = "demo";
        loadDemo();
        setSync("demo");
      }
    } catch (e) {
      setSync("error");
      toast(e.message);
      if (!state.data) loadDemoPlaceholder();
    } finally {
      btn.classList.remove("spin");
      render();
    }
  }
  function loadDemoPlaceholder() {
    state.data = { tasks: [], money: [], habits: [], habitLog: [], pillars: [], blocks: window.SAMPLE_DATA().blocks, notes: [] };
  }

  function setSync(s) {
    const pill = $("#syncPill");
    pill.className = "sync-pill";
    pill.onclick = null;
    pill.style.cursor = "default";
    const map = {
      demo: ["Demo data", ""],
      live: ["Live · Google Sheet", "live"],
      saving: ["Syncing…", "live"],
      error: ["Sync error · retry", "error"],
      signin: ["Sign in to sync", ""],
    };
    const [label, cls] = map[s] || map.demo;
    pill.textContent = label;
    if (cls) pill.classList.add(cls);
    if (s === "signin" || s === "error") {
      pill.style.cursor = "pointer";
      pill.onclick = () => load({ interactive: true });
    }
    if (s === "demo") {
      pill.style.cursor = "pointer";
      pill.onclick = openSettings;
    }
  }

  // ======================================================================
  // DERIVED DATA (what belongs on a given day)
  // ======================================================================
  const visibleTasks = () => state.data.tasks.filter((t) => t.status !== "cancelled");
  const tasksOn = (d) => visibleTasks().filter((t) => t.date === d);
  const isDone = (t) => t.status === "done";
  const overdue = () => visibleTasks().filter((t) => t.date && t.date < todayISO() && !isDone(t));
  const backlog = () => visibleTasks().filter((t) => !t.date && !isDone(t));
  const moneyOn = (d) => state.data.money.filter((m) => m.date === d);
  const pillar = (id) =>
    state.data.pillars.find((p) => p.id.toLowerCase() === String(id).toLowerCase()) || {
      id,
      name: id || "General",
      color: "#94A3B8",
    };
  const habitsDue = (d) =>
    state.data.habits.filter((h) => {
      if (String(h.active).toLowerCase() === "no") return false;
      const start = h.start_date || "2000-01-01";
      if (d < start) return false;
      return daysBetween(start, d) % Math.max(1, h.every_days) === 0;
    });
  const habitDone = (d, id) =>
    state.data.habitLog.some((l) => l.date === d && l.habit_id === id && String(l.done).toLowerCase() === "yes");
  const sortTasks = (list) =>
    [...list].sort(
      (a, b) =>
        isDone(a) - isDone(b) ||
        (b.priority === "urgent") - (a.priority === "urgent") ||
        blockIndex(a.block) - blockIndex(b.block)
    );
  const blockIndex = (code) => {
    const i = state.data.blocks.findIndex((b) => b.code === code);
    return i === -1 ? 99 : i;
  };
  const relLabel = (d) => {
    const n = daysBetween(todayISO(), d);
    return n === 0 ? "Today" : n === 1 ? "Tomorrow" : n === -1 ? "Yesterday" : n > 0 ? `In ${n} days` : `${-n} days ago`;
  };

  // ======================================================================
  // RENDERING
  // ======================================================================
  function render() {
    document.querySelectorAll("[data-view]").forEach((b) => b.classList.toggle("active", b.dataset.view === state.view));
    const v = $("#view");
    const views = { day: viewDay, month: viewMonth, money: viewMoney, pillars: viewPillars, night: viewNight };
    v.innerHTML = (views[state.view] || viewDay)();
    window.scrollTo({ top: 0 });
  }

  // ---------- Pieces reused across views ----------
  function taskRow(t, { showDate = false } = {}) {
    const p = pillar(t.pillar);
    const block = state.data.blocks.find((b) => b.code === t.block);
    const missed = !isDone(t) && t.date && t.date < todayISO();
    return `<div class="task ${isDone(t) ? "done" : ""} ${missed ? "missed" : ""}" style="--accent:${p.color}" data-action="edit-task" data-id="${esc(t.id)}">
      <button class="check ${isDone(t) ? "on" : ""}" data-action="toggle-task" data-id="${esc(t.id)}" aria-label="${isDone(t) ? "Mark not done" : "Mark done"}"></button>
      <div class="task-body">
        <div class="task-title">${esc(t.title)}</div>
        <div class="task-meta">
          ${t.priority === "urgent" ? `<span class="tag urgent">Urgent</span>` : ""}
          <span class="tag" style="--tag-bg:${tint(p.color, 0.14)};--tag-ink:${shade(p.color)}">${esc(p.id || "General")}</span>
          ${block ? `<span class="tag">${esc(block.start)} · ${esc(t.block)}</span>` : ""}
          ${showDate && t.date ? `<span class="tag">${esc(fmt(t.date, { day: "numeric", month: "short" }))}</span>` : ""}
        </div>
        ${t.notes ? `<div class="task-note">${esc(t.notes)}</div>` : ""}
      </div>
    </div>`;
  }

  // Compact row for the "Carried over" box: tick it, or send it to today / tomorrow.
  function carryRow(t) {
    const today = todayISO();
    return `<div class="carry-item">
      <button class="check" data-action="toggle-task" data-id="${esc(t.id)}" aria-label="Mark done"></button>
      <div class="task-body" data-action="edit-task" data-id="${esc(t.id)}" style="cursor:pointer">
        <div class="task-title">${esc(t.title)}</div>
        <div class="task-meta"><span class="tag urgent">${esc(fmt(t.date, { day: "numeric", month: "short" }))} · ${-daysBetween(today, t.date)}d ago</span>${
          t.priority === "urgent" ? `<span class="tag urgent">Urgent</span>` : ""
        }</div>
      </div>
      <div class="carry-actions">
        <button class="btn small ghost" data-action="move" data-id="${esc(t.id)}" data-to="${today}">Today</button>
        <button class="btn small ghost" data-action="move" data-id="${esc(t.id)}" data-to="${addDays(today, 1)}">Tmrw</button>
      </div>
    </div>`;
  }

  function moneyRow(m, { showDate = true } = {}) {
    const action =
      m.status === "pending"
        ? `<button class="btn small ghost" data-action="settle" data-id="${esc(m.id)}">${m.type === "out" ? "Mark paid" : "Mark received"}</button>`
        : `<span class="tag" style="--tag-bg:${m.status === "verify" ? "#FFF3D6" : "#DDF7EE"};--tag-ink:${m.status === "verify" ? "#9A6400" : "#0B7A57"}">${esc(m.status)}</span>`;
    return `<div class="money-row" data-action="edit-money" data-id="${esc(m.id)}" style="cursor:pointer">
      <div class="money-icon ${m.type}">${m.type === "out" ? "↑" : "↓"}</div>
      <div class="task-body">
        <div class="task-title">${esc(m.party)}</div>
        <div class="task-meta">
          ${showDate ? `<span class="tag">${m.date ? esc(fmt(m.date, { day: "numeric", month: "short" })) : "No date"}</span>` : ""}
          ${m.notes ? `<span class="muted" style="font-size:12px">${esc(m.notes)}</span>` : ""}
        </div>
      </div>
      <div class="amt ${m.type}">${m.amount ? (m.type === "out" ? "−" : "+") + rupees(m.amount) : "TBD"}</div>
      ${action}
    </div>`;
  }

  const empty = (msg) => `<div class="empty">${msg}</div>`;

  function quickAdd(defaultDate, placeholder) {
    return `<form class="quick-add" data-form="quick-add" data-date="${defaultDate}">
        <input name="q" placeholder="${esc(placeholder)}" autocomplete="off" />
        <button class="btn primary" type="submit">Add</button>
      </form>
      <div class="hint">Shortcuts: <code>!</code> urgent · <code>#Cash</code> pillar · <code>@B</code> time block · <code>₹5000</code> or <code>+₹5000</code> adds money out / in</div>`;
  }

  function miniCal(selected) {
    const first = parseISO(selected.slice(0, 8) + "01");
    const start = new Date(first);
    start.setDate(1 - ((first.getDay() + 6) % 7));
    let cells = ["M", "T", "W", "T", "F", "S", "S"].map((w) => `<div class="wd">${w}</div>`).join("");
    for (let i = 0; i < 42; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      const s = iso(d);
      const ts = tasksOn(s).filter((t) => !isDone(t));
      const pips = [];
      if (ts.some((t) => t.priority === "urgent")) pips.push("var(--urgent)");
      if (ts.some((t) => t.priority !== "urgent")) pips.push("var(--work)");
      if (moneyOn(s).some((m) => m.status === "pending")) pips.push("var(--money)");
      cells += `<button class="mini-day ${d.getMonth() !== first.getMonth() ? "out" : ""} ${s === todayISO() ? "today" : ""} ${
        s === selected ? "sel" : ""
      }" data-action="pick-day" data-date="${s}">${d.getDate()}<span class="pips">${pips
        .map((c) => `<i style="background:${c}"></i>`)
        .join("")}</span></button>`;
    }
    return `<div class="card">
      <div class="card-head">
        <h3>${first.toLocaleDateString("en-IN", { month: "long", year: "numeric" })}</h3>
        <div style="display:flex;gap:4px">
          <button class="btn small ghost" data-action="shift-day" data-n="-30" aria-label="Previous month">‹</button>
          <button class="btn small ghost" data-action="shift-day" data-n="30" aria-label="Next month">›</button>
        </div>
      </div>
      <div class="mini-cal">${cells}</div>
    </div>`;
  }

  // ---------- DAY VIEW ----------
  function viewDay() {
    const d = state.selected;
    const dayAll = tasksOn(d);
    const open = dayAll.filter((t) => !isDone(t));
    const doneCount = dayAll.length - open.length;
    const f = state.filter; // "all" | "todo" | "done"
    const all = f === "todo" ? open : f === "done" ? dayAll.filter(isDone) : dayAll;
    const urgent = sortTasks(all.filter((t) => t.priority === "urgent"));
    const other = all.filter((t) => t.priority !== "urgent");
    const habits = habitsDue(d);
    const hDone = habits.filter((h) => habitDone(d, h.id)).length;
    const money = moneyOn(d);
    const isToday = d === todayISO();
    const late = isToday ? overdue() : [];
    const now = new Date();
    const nowHM = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const notes = state.data.notes.filter((n) => n.date === d);

    const demoBanner =
      state.mode === "demo"
        ? `<div class="card" style="background:#FFF8E6;border:1px solid #FFE2A3">
            <div class="card-head" style="margin:0"><div><h3>You are looking at demo data</h3>
            <div class="muted" style="font-size:14px">Connect your private Google Sheet to see your real plan.</div></div>
            <button class="btn primary" data-action="open-settings">Connect</button></div></div>`
        : "";

    const slots = state.data.blocks
      .map((b) => {
        const inBlock = sortTasks(other.filter((t) => t.block === b.code));
        const urgentHere = urgent.filter((t) => t.block === b.code && !isDone(t));
        const habitsHere = habits.filter((h) => h.block === b.code);
        const isNow = isToday && nowHM >= b.start && nowHM < b.end;
        const quiet = !inBlock.length && !urgentHere.length && !habitsHere.length;
        return `<div class="slot ${isNow ? "now" : ""} ${quiet ? "quiet" : ""}">
          <div class="slot-time"><b>${esc(b.start)}</b>${esc(b.end)}</div>
          <div>
            <div class="slot-label">${esc(b.label)}${isNow ? ` · <span style="color:var(--work)">now</span>` : ""}</div>
            ${urgentHere
              .map(
                (t) =>
                  `<span class="tag urgent" style="display:inline-block;margin:0 6px 8px 0;cursor:pointer" data-action="edit-task" data-id="${esc(t.id)}">Must-do: ${esc(t.title)}</span>`
              )
              .join("")}
            ${habitsHere
              .map(
                (h) =>
                  `<span class="tag" style="display:inline-block;margin:0 6px 8px 0;--tag-bg:#DDF7EE;--tag-ink:#0B7A57">${
                    habitDone(d, h.id) ? "✓ " : ""
                  }${esc(h.name)}</span>`
              )
              .join("")}
            ${inBlock.length ? `<div class="task-list">${inBlock.map((t) => taskRow(t)).join("")}</div>` : ""}
          </div>
        </div>`;
      })
      .join("");
    const anytime = sortTasks(other.filter((t) => !state.data.blocks.some((b) => b.code === t.block)));

    return `<div class="grid-day">
      <div class="stack">
        ${demoBanner}
        <section class="day-hero">
          <div>
            <div class="eyebrow">${esc(fmt(d, { weekday: "long" }))} · ${relLabel(d)}</div>
            <h1>${esc(fmt(d, { day: "numeric", month: "long", year: "numeric" }))}</h1>
            <div class="hero-nav" style="margin-top:16px">
              <button data-action="shift-day" data-n="-1">‹ Prev</button>
              ${isToday ? "" : `<button data-action="go-today">Today</button>`}
              <button data-action="shift-day" data-n="1">Next ›</button>
            </div>
          </div>
          <div class="hero-stats">
            <div class="hero-stat"><b>${open.length}</b><span>open tasks</span></div>
            <div class="hero-stat"><b>${urgent.filter((t) => !isDone(t)).length}</b><span>must-do</span></div>
            <div class="hero-stat"><b>${hDone}/${habits.length}</b><span>habits</span></div>
            <div class="hero-stat"><b>${money.filter((m) => m.status === "pending").length}</b><span>money items</span></div>
          </div>
        </section>

        <div class="card">${quickAdd(d, `Add to ${relLabel(d).toLowerCase()}… e.g. ! Call client #Cash @B`)}</div>

        <div class="fchips" role="tablist" aria-label="Filter tasks">
          ${[["all", `All ${dayAll.length}`], ["todo", `To do ${open.length}`], ["done", `Done ${doneCount}`]]
            .map(([k, label]) => `<button class="fchip ${f === k ? "on" : ""}" data-action="set-filter" data-f="${k}">${label}</button>`)
            .join("")}
        </div>

        <section class="card">
          <div class="card-head"><h2><span class="dot" style="background:var(--urgent)"></span>Must-do <span class="count">${urgent.length}</span></h2></div>
          <div class="task-list">${urgent.length ? urgent.map((t) => taskRow(t)).join("") : empty("No urgent tasks. Pick your most important task and mark it urgent with <b>!</b>")}</div>
        </section>

        <section class="card">
          <div class="card-head"><h2><span class="dot" style="background:var(--work)"></span>Day plan</h2></div>
          <div class="timeline">${slots}</div>
          ${
            anytime.length
              ? `<h3 style="margin:16px 0 8px">Anytime</h3><div class="task-list">${anytime.map((t) => taskRow(t)).join("")}</div>`
              : ""
          }
        </section>
      </div>

      <aside class="stack">
        ${
          late.length
            ? `<section class="card carry-box">
            <div class="card-head"><h3><span class="dot" style="background:var(--urgent)"></span>Carried over <span class="count">${late.length}</span></h3>
            <button class="btn small ghost" data-action="carry-all" data-to="${d}">All to today</button></div>
            <div class="carry-list">${sortTasks(late).map(carryRow).join("")}</div></section>`
            : isToday
            ? `<section class="card carry-box clear"><div class="card-head" style="margin:0"><h3>✓ Nothing carried over</h3></div></section>`
            : ""
        }
        ${miniCal(d)}
        <section class="card">
          <div class="card-head"><h3><span class="dot" style="background:var(--habit)"></span>Habits</h3><span class="count">${hDone}/${habits.length}</span></div>
          <div class="habits" style="grid-template-columns:1fr">${
            habits.length
              ? habits
                  .map(
                    (h) => `<div class="habit ${habitDone(d, h.id) ? "done" : ""}" data-action="toggle-habit" data-id="${esc(h.id)}">
                <span class="check ${habitDone(d, h.id) ? "on" : ""}"></span>
                <div><div style="font-weight:500">${esc(h.name)}</div><small>${h.minutes} min${h.every_days > 1 ? ` · every ${h.every_days} days` : " · daily"}</small></div></div>`
                  )
                  .join("")
              : empty("No habits due.")
          }</div>
        </section>
        <section class="card">
          <div class="card-head"><h3><span class="dot" style="background:var(--money)"></span>Money</h3></div>
          <div class="task-list">${money.length ? money.map((m) => moneyRow(m, { showDate: false })).join("") : empty("Nothing due or coming in.")}</div>
        </section>
        <section class="card">
          <div class="card-head"><h3><span class="dot" style="background:var(--channel)"></span>Notes</h3></div>
          <div class="task-list">${notes.map((n) => `<div class="empty" style="text-align:left;color:var(--ink-2)">${esc(n.text)}</div>`).join("")}</div>
          <form class="quick-add" data-form="note" data-date="${d}" style="margin-top:${notes.length ? 8 : 0}px">
            <input name="q" placeholder="Capture an idea…" autocomplete="off" /><button class="btn ghost" type="submit">Save</button>
          </form>
        </section>
      </aside>
    </div>`;
  }

  // ---------- MONTH VIEW ----------
  function viewMonth() {
    const first = parseISO(state.monthCursor);
    const start = new Date(first);
    start.setDate(1 - ((first.getDay() + 6) % 7));
    const weeks = Math.ceil((((first.getDay() + 6) % 7) + new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()) / 7);
    let cells = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((w) => `<div class="wd">${w}</div>`).join("");
    for (let i = 0; i < weeks * 7; i++) {
      const dt = new Date(start);
      dt.setDate(start.getDate() + i);
      const s = iso(dt);
      const ts = sortTasks(tasksOn(s));
      const money = moneyOn(s);
      const dots = [];
      if (ts.some((t) => t.priority === "urgent" && !isDone(t))) dots.push("var(--urgent)");
      if (ts.some((t) => t.priority !== "urgent" && !isDone(t))) dots.push("var(--work)");
      if (habitsDue(s).some((h) => h.every_days > 1)) dots.push("var(--habit)");
      if (money.some((m) => m.status === "pending")) dots.push("var(--money)");
      const chips = ts.slice(0, 3).map((t) => {
        const p = pillar(t.pillar);
        return `<div class="chip ${isDone(t) ? "done" : ""}" style="--chip-bg:${tint(p.color, 0.15)};--chip-ink:${shade(p.color, 0.5)}">${
          t.priority === "urgent" ? "● " : ""
        }${esc(t.title)}</div>`;
      });
      const moneyChips = money
        .slice(0, 1)
        .map(
          (m) =>
            `<div class="chip" style="--chip-bg:#FFF3D6;--chip-ink:#9A6400">${m.type === "out" ? "Pay" : "Get"} ${shortRupees(m.amount)} · ${esc(m.party)}</div>`
        );
      const extra = ts.length - 3 + Math.max(0, money.length - 1);
      cells += `<button class="cell ${dt.getMonth() !== first.getMonth() ? "out" : ""} ${s === todayISO() ? "today" : ""}" data-action="open-day" data-date="${s}">
        <div class="num"><span>${dt.getDate()}</span><span class="dots">${dots.map((c) => `<i class="dot" style="background:${c};width:7px;height:7px"></i>`).join("")}</span></div>
        ${chips.join("")}${moneyChips.join("")}${extra > 0 ? `<div class="more">+${extra} more</div>` : ""}
      </button>`;
    }
    return `<div class="month-head">
        <h1>${first.toLocaleDateString("en-IN", { month: "long", year: "numeric" })}</h1>
        <div class="legend">
          <span><i class="dot" style="background:var(--urgent)"></i>Urgent</span>
          <span><i class="dot" style="background:var(--work)"></i>Work</span>
          <span><i class="dot" style="background:var(--habit)"></i>Recurring (e.g. channel video)</span>
          <span><i class="dot" style="background:var(--money)"></i>Money</span>
        </div>
        <div style="display:flex;gap:8px">
          <button class="btn ghost" data-action="shift-month" data-n="-1">‹</button>
          <button class="btn ghost" data-action="month-today">This month</button>
          <button class="btn ghost" data-action="shift-month" data-n="1">›</button>
        </div>
      </div>
      <div class="month-grid">${cells}</div>`;
  }

  // ---------- MONEY VIEW ----------
  function viewMoney() {
    const m = state.data.money;
    const sum = (f) => m.filter(f).reduce((a, x) => a + x.amount, 0);
    const toPay = sum((x) => x.type === "out" && x.status !== "paid");
    const toGet = sum((x) => x.type === "in" && x.status === "pending");
    const paid = sum((x) => x.type === "out" && x.status === "paid");
    const got = sum((x) => x.type === "in" && x.status === "received");
    const byDate = (a, b) => (a.date || "9999").localeCompare(b.date || "9999");
    const outs = m.filter((x) => x.type === "out").sort(byDate);
    const ins = m.filter((x) => x.type === "in").sort(byDate);
    const gap = toGet - toPay;
    return `<div class="stack">
      <div class="month-head" style="margin:0"><h1>Money board</h1>
        <button class="btn primary" data-action="new-money">+ Add entry</button></div>
      <div class="stat-grid">
        <div class="stat s1"><span>Still to pay</span><b>${rupees(toPay)}</b></div>
        <div class="stat s2"><span>Still to receive</span><b>${rupees(toGet)}</b></div>
        <div class="stat s3"><span>${gap >= 0 ? "Cover after all lands" : "Short by"}</span><b>${rupees(Math.abs(gap))}</b></div>
        <div class="stat s4"><span>Received so far</span><b>${rupees(got)}</b><span>Paid so far: ${rupees(paid)}</span></div>
      </div>
      <div class="two-col">
        <section class="card"><div class="card-head"><h2><span class="dot" style="background:var(--urgent)"></span>Going out</h2><span class="count">${outs.length}</span></div>
          <div class="task-list">${outs.map((x) => moneyRow(x)).join("") || empty("No payments.")}</div></section>
        <section class="card"><div class="card-head"><h2><span class="dot" style="background:var(--habit)"></span>Coming in</h2><span class="count">${ins.length}</span></div>
          <div class="task-list">${ins.map((x) => moneyRow(x)).join("") || empty("Nothing expected.")}</div></section>
      </div>
    </div>`;
  }

  // ---------- PILLARS VIEW ----------
  function viewPillars() {
    const cards = state.data.pillars
      .map((p) => {
        const mine = visibleTasks().filter((t) => t.pillar.toLowerCase() === p.id.toLowerCase());
        const open = mine.filter((t) => !isDone(t));
        const upcoming = open.filter((t) => t.date && t.date >= todayISO()).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4);
        return `<section class="card pillar" style="--accent:${p.color}" data-action="edit-pillar" data-id="${esc(p.id)}">
          <div class="card-head" style="margin-bottom:0"><h2>${esc(p.name)}</h2><span class="count">${open.length} open</span></div>
          <p class="goal">${esc(p.goal)}</p>
          <div style="display:flex;justify-content:space-between;font-size:13px;font-weight:600;margin-bottom:6px"><span>Progress</span><span>${p.progress}%</span></div>
          <div class="bar"><i style="width:${Math.min(100, Math.max(0, p.progress))}%"></i></div>
          ${p.next_step ? `<div class="next"><b>Next step</b>${esc(p.next_step)}</div>` : ""}
          <div class="mini-list">${
            upcoming.length
              ? upcoming.map((t) => `<div><span class="d">${esc(fmt(t.date, { day: "numeric", month: "short" }))}</span><span>${esc(t.title)}</span></div>`).join("")
              : `<div class="muted">No dated tasks ahead.</div>`
          }</div>
        </section>`;
      })
      .join("");
    const bl = sortTasks(backlog());
    return `<div class="stack">
      <div class="month-head" style="margin:0"><h1>Pillars</h1><span class="muted">Tap a pillar to update progress or the next step.</span></div>
      <div class="pillar-grid">${cards || empty("No pillars yet. Add rows to the Pillars tab.")}</div>
      <section class="card">
        <div class="card-head"><h2>Backlog <span class="count">${bl.length}</span></h2><span class="muted" style="font-size:13px">Tasks without a date. Open one to schedule it.</span></div>
        <div class="task-list">${bl.map((t) => taskRow(t)).join("") || empty("Backlog is empty.")}</div>
      </section>
    </div>`;
  }

  // ---------- 10 PM REVIEW ----------
  function viewNight() {
    const today = todayISO();
    const tomorrow = addDays(today, 1);
    const unfinished = sortTasks([...overdue(), ...tasksOn(today).filter((t) => !isDone(t))]);
    const doneToday = tasksOn(today).filter(isDone);
    const habits = habitsDue(today);
    const tmr = sortTasks(tasksOn(tomorrow));
    const step = (n, color, title, body, right = "") => `<section class="card">
      <div class="card-head"><h2><span class="step-num" style="background:${color}">${n}</span>${title}</h2>${right}</div>${body}</section>`;
    return `<div class="stack" style="max-width:880px;margin:0 auto">
      <div class="night-hero"><h1>10 PM review</h1><p>${esc(fmt(today, { weekday: "long", day: "numeric", month: "long" }))}. Close today, plan tomorrow, then hand the summary to Claude.</p></div>
      ${step(
        1,
        "var(--urgent)",
        `Unfinished <span class="count">${unfinished.length}</span>`,
        unfinished.length
          ? `<div class="task-list">${unfinished
              .map(
                (t) => `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><div style="flex:1;min-width:240px">${taskRow(t, {
                  showDate: true,
                })}</div>
              <div class="carry-actions"><button class="btn small ghost" data-action="move" data-id="${esc(t.id)}" data-to="${tomorrow}">Tomorrow</button>
              <button class="btn small ghost" data-action="move" data-id="${esc(t.id)}" data-to="">Backlog</button></div></div>`
              )
              .join("")}</div>`
          : empty("Everything planned for today is done. 🎉"),
        unfinished.length ? `<button class="btn small primary" data-action="carry-all" data-to="${tomorrow}">Move all to tomorrow</button>` : ""
      )}
      ${step(
        2,
        "var(--habit)",
        "Habits today",
        `<div class="habits">${habits
          .map(
            (h) => `<div class="habit ${habitDone(today, h.id) ? "done" : ""}" data-action="toggle-habit" data-id="${esc(h.id)}" data-date="${today}">
            <span class="check ${habitDone(today, h.id) ? "on" : ""}"></span><div><div style="font-weight:500">${esc(h.name)}</div><small>${h.minutes} min</small></div></div>`
          )
          .join("")}</div>`
      )}
      ${step(3, "var(--work)", "Add what came up today", quickAdd(tomorrow, "New item for tomorrow… e.g. ! Send quote to client #Bridge @B"))}
      ${step(
        4,
        "var(--channel)",
        `Tomorrow · ${esc(fmt(tomorrow, { weekday: "short", day: "numeric", month: "short" }))} <span class="count">${tmr.length}</span>`,
        `<div class="task-list">${tmr.map((t) => taskRow(t)).join("") || empty("Nothing planned yet.")}</div>`
      )}
      ${step(
        5,
        "var(--money)",
        "Summary for Claude",
        `<p class="muted" style="margin:0 0 12px">Add anything new at the bottom, copy, and paste it to Claude with: <b>"Update my diary and planner."</b></p>
         <textarea class="summary" id="summaryText">${esc(nightSummary(today, tomorrow, doneToday, unfinished, habits, tmr))}</textarea>`,
        `<button class="btn small primary" data-action="copy-summary">Copy</button>`
      )}
    </div>`;
  }

  function nightSummary(today, tomorrow, done, unfinished, habits, tmr) {
    const line = (t) => `- ${t.title}${t.priority === "urgent" ? " (urgent)" : ""} [${t.pillar || "General"}]`;
    const soon = state.data.money
      .filter((m) => m.status === "pending" && m.date && m.date >= today && m.date <= addDays(today, 3))
      .map((m) => `- ${m.type === "out" ? "Pay" : "Receive"} ${rupees(m.amount)} · ${m.party} · ${fmt(m.date, { day: "numeric", month: "short" })}`);
    return [
      `NIGHT REVIEW · ${fmt(today, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}`,
      "",
      "DONE TODAY",
      ...(done.length ? done.map(line) : ["- (nothing marked done)"]),
      "",
      "UNFINISHED",
      ...(unfinished.length ? unfinished.map(line) : ["- none"]),
      "",
      "HABITS",
      ...habits.map((h) => `- [${habitDone(today, h.id) ? "x" : " "}] ${h.name}`),
      "",
      `TOMORROW (${fmt(tomorrow, { weekday: "short", day: "numeric", month: "short" })})`,
      ...(tmr.length ? tmr.map(line) : ["- nothing planned yet"]),
      "",
      "MONEY NEXT 3 DAYS",
      ...(soon.length ? soon : ["- none"]),
      "",
      "NEW THINGS / NOTES FROM ME:",
      "- ",
    ].join("\n");
  }

  // ======================================================================
  // EDITORS (drawer)
  // ======================================================================
  const options = (list, sel) => list.map(([v, l]) => `<option value="${esc(v)}" ${v === sel ? "selected" : ""}>${esc(l)}</option>`).join("");

  function openDrawer(html) {
    $("#drawer").innerHTML = html;
    $("#drawer").classList.add("on");
    $("#scrim").classList.add("on");
    $("#drawer").setAttribute("aria-hidden", "false");
    setTimeout(() => $("#drawer input, #drawer textarea")?.focus(), 230);
  }
  function closeDrawer() {
    $("#drawer").classList.remove("on");
    $("#scrim").classList.remove("on");
    $("#drawer").setAttribute("aria-hidden", "true");
  }

  function editTask(id, preset = {}) {
    const t = state.data.tasks.find((x) => x.id === id) || {
      id: "",
      date: state.selected,
      title: "",
      priority: "normal",
      pillar: state.data.pillars[0]?.id || "",
      block: "Any",
      status: "todo",
      notes: "",
      ...preset,
    };
    const pillars = state.data.pillars.map((p) => [p.id, p.name]);
    if (t.pillar && !pillars.some(([v]) => v === t.pillar)) pillars.push([t.pillar, t.pillar]);
    const blocks = [...state.data.blocks.map((b) => [b.code, `${b.start} · ${b.label}`]), ["Any", "Anytime"]];
    openDrawer(`<div class="card-head"><h2>${t.id ? "Edit task" : "New task"}</h2><button class="btn small ghost" data-action="close-drawer">Close</button></div>
      <form class="form" data-form="task" data-id="${esc(t.id)}">
        <label>Task<input name="title" required value="${esc(t.title)}" /></label>
        <div class="form-row">
          <label>Date<input type="date" name="date" value="${esc(t.date)}" /></label>
          <label>Priority<select name="priority">${options([["urgent", "Urgent"], ["normal", "Normal"], ["low", "Low"]], t.priority)}</select></label>
        </div>
        <div class="form-row">
          <label>Pillar<select name="pillar">${options(pillars, t.pillar)}</select></label>
          <label>Time block<select name="block">${options(blocks, t.block)}</select></label>
        </div>
        <label>Status<select name="status">${options([["todo", "To do"], ["doing", "Doing"], ["done", "Done"], ["cancelled", "Cancelled"]], t.status)}</select></label>
        <label>Notes<textarea name="notes" rows="4">${esc(t.notes)}</textarea></label>
        <div class="form-actions">
          ${t.id ? `<button type="button" class="btn danger" data-action="cancel-task" data-id="${esc(t.id)}">Cancel task</button>` : "<span></span>"}
          <button class="btn primary" type="submit">Save</button>
        </div>
        <p class="hint">Leave the date empty to send it to the Backlog.</p>
      </form>`);
  }

  function editMoney(id) {
    const m = state.data.money.find((x) => x.id === id) || { id: "", date: state.selected, type: "out", party: "", amount: 0, status: "pending", notes: "" };
    openDrawer(`<div class="card-head"><h2>${m.id ? "Edit money item" : "New money item"}</h2><button class="btn small ghost" data-action="close-drawer">Close</button></div>
      <form class="form" data-form="money" data-id="${esc(m.id)}">
        <label>Who / what<input name="party" required value="${esc(m.party)}" /></label>
        <div class="form-row">
          <label>Type<select name="type">${options([["out", "Payment out"], ["in", "Money in"]], m.type)}</select></label>
          <label>Amount (₹)<input type="number" name="amount" min="0" step="1" value="${m.amount || ""}" /></label>
        </div>
        <div class="form-row">
          <label>Date<input type="date" name="date" value="${esc(m.date)}" /></label>
          <label>Status<select name="status">${options(
            [["pending", "Pending"], ["paid", "Paid"], ["received", "Received"], ["verify", "Verify first"]],
            m.status
          )}</select></label>
        </div>
        <label>Notes<textarea name="notes" rows="3">${esc(m.notes)}</textarea></label>
        <div class="form-actions"><span></span><button class="btn primary" type="submit">Save</button></div>
      </form>`);
  }

  function editPillar(id) {
    const p = state.data.pillars.find((x) => x.id === id);
    if (!p) return;
    openDrawer(`<div class="card-head"><h2>${esc(p.name)}</h2><button class="btn small ghost" data-action="close-drawer">Close</button></div>
      <form class="form" data-form="pillar" data-id="${esc(p.id)}">
        <label>Goal<input name="goal" value="${esc(p.goal)}" /></label>
        <label>Progress: <output id="progOut">${p.progress}</output>%<input type="range" name="progress" min="0" max="100" step="5" value="${p.progress}" oninput="progOut.value=this.value" /></label>
        <label>Next step<input name="next_step" value="${esc(p.next_step)}" /></label>
        <div class="form-actions"><span></span><button class="btn primary" type="submit">Save</button></div>
      </form>`);
  }

  // ======================================================================
  // ACTIONS
  // ======================================================================
  function findTask(id) {
    return state.data.tasks.find((t) => t.id === id);
  }

  async function updateTask(t, changes) {
    Object.assign(t, changes);
    render();
    await persist("tasks", t);
  }

  // "! Call client #Cash @B ₹5000" -> structured task (and optional money row)
  function parseQuick(text, date) {
    let title = ` ${text} `;
    const task = { date, priority: "normal", status: "todo", block: "Any", pillar: state.data.pillars[0]?.id || "", notes: "" };
    if (/(^|\s)!(\s|$)/.test(title) || /^\s*!/.test(title)) {
      task.priority = "urgent";
      title = title.replace(/(^|\s)!+/, " ");
    }
    title = title.replace(/#([\w-]+)/, (_, p) => {
      const match = state.data.pillars.find((x) => x.id.toLowerCase().startsWith(p.toLowerCase()) || x.name.toLowerCase().startsWith(p.toLowerCase()));
      task.pillar = match ? match.id : p;
      return " ";
    });
    title = title.replace(/@([\w-]+)/, (_, b) => {
      const match = state.data.blocks.find((x) => x.code.toLowerCase() === b.toLowerCase());
      task.block = match ? match.code : "Any";
      return " ";
    });
    let money = null;
    title = title.replace(/(\+?)₹\s?([\d,]+)/, (_, plus, amt) => {
      money = { type: plus ? "in" : "out", amount: num(amt) };
      return " ";
    });
    task.title = title.replace(/\s+/g, " ").trim();
    return { task, money };
  }

  async function quickAddSubmit(form) {
    const input = form.q;
    const text = input.value.trim();
    if (!text) return;
    const { task, money } = parseQuick(text, form.dataset.date);
    if (!task.title) return toast("Type a task first");
    task.id = nextId("tasks", "T");
    state.data.tasks.push(task);
    input.value = "";
    render();
    toast(`Added to ${task.date ? relLabel(task.date).toLowerCase() : "backlog"}`);
    await persist("tasks", task);
    if (money) {
      const m = { id: nextId("money", "M"), date: task.date, type: money.type, party: task.title, amount: money.amount, status: "pending", notes: "" };
      state.data.money.push(m);
      render();
      await persist("money", m);
    }
    $(`[data-form="quick-add"] input`)?.focus();
  }

  async function toggleHabit(id, date) {
    let log = state.data.habitLog.find((l) => l.date === date && l.habit_id === id);
    if (log) log.done = String(log.done).toLowerCase() === "yes" ? "no" : "yes";
    else {
      log = { date, habit_id: id, done: "yes" };
      state.data.habitLog.push(log);
    }
    render();
    await persist("habitLog", log);
  }

  async function onClick(e) {
    const el = e.target.closest("[data-action]");
    if (!el) return;
    const { action, id } = el.dataset;
    // Checkboxes sit inside clickable rows: stop the row's "edit" from firing too.
    if (["toggle-task", "settle", "move", "carry-all"].includes(action)) e.stopPropagation();
    switch (action) {
      case "toggle-task": {
        const t = findTask(id);
        if (t) await updateTask(t, { status: isDone(t) ? "todo" : "done" });
        break;
      }
      case "edit-task":
        editTask(id);
        break;
      case "set-filter":
        state.filter = el.dataset.f;
        store.set("filter", state.filter);
        render();
        break;
      case "cancel-task": {
        const t = findTask(id);
        closeDrawer();
        if (t) await updateTask(t, { status: "cancelled" });
        toast("Task cancelled");
        break;
      }
      case "toggle-habit":
        await toggleHabit(id, el.dataset.date || state.selected);
        break;
      case "settle": {
        const m = state.data.money.find((x) => x.id === id);
        if (!m) break;
        m.status = m.type === "out" ? "paid" : "received";
        render();
        toast(m.type === "out" ? "Marked paid" : "Marked received");
        await persist("money", m);
        break;
      }
      case "edit-money":
        editMoney(id);
        break;
      case "new-money":
        editMoney("");
        break;
      case "edit-pillar":
        editPillar(id);
        break;
      case "move": {
        const t = findTask(id);
        if (t) await updateTask(t, { date: el.dataset.to });
        toast(!el.dataset.to ? "Sent to backlog" : el.dataset.to === todayISO() ? "Moved to today" : "Moved to tomorrow");
        break;
      }
      case "carry-all": {
        const to = el.dataset.to;
        const list = state.view === "night" ? [...overdue(), ...tasksOn(todayISO()).filter((t) => !isDone(t))] : overdue();
        list.forEach((t) => (t.date = to));
        render();
        toast(`${list.length} task${list.length === 1 ? "" : "s"} moved`);
        for (const t of list) await persist("tasks", t);
        break;
      }
      case "pick-day":
        state.selected = el.dataset.date;
        render();
        break;
      case "open-day":
        state.selected = el.dataset.date;
        setView("day");
        break;
      case "shift-day":
        state.selected = addDays(state.selected, Number(el.dataset.n));
        render();
        break;
      case "go-today":
        state.selected = todayISO();
        render();
        break;
      case "shift-month": {
        const d = parseISO(state.monthCursor);
        d.setMonth(d.getMonth() + Number(el.dataset.n));
        state.monthCursor = iso(d);
        render();
        break;
      }
      case "month-today":
        state.monthCursor = todayISO().slice(0, 8) + "01";
        render();
        break;
      case "copy-summary": {
        const txt = $("#summaryText").value;
        try {
          await navigator.clipboard.writeText(txt);
        } catch {
          $("#summaryText").select();
          document.execCommand("copy");
        }
        toast("Copied. Paste it to Claude.");
        break;
      }
      case "open-settings":
        openSettings();
        break;
      case "close-drawer":
        closeDrawer();
        break;
    }
  }

  async function onSubmit(e) {
    const form = e.target.closest("form[data-form]");
    if (!form) return;
    e.preventDefault();
    const kind = form.dataset.form;
    const f = Object.fromEntries(new FormData(form).entries());
    if (kind === "quick-add") return quickAddSubmit(form);
    if (kind === "note") {
      if (!f.q.trim()) return;
      const n = { date: form.dataset.date, text: f.q.trim() };
      state.data.notes.push(n);
      render();
      return persist("notes", n);
    }
    closeDrawer();
    if (kind === "task") {
      let t = findTask(form.dataset.id);
      const changes = { ...f, title: f.title.trim() };
      if (!t) {
        t = { id: nextId("tasks", "T"), ...changes };
        state.data.tasks.push(t);
        render();
        await persist("tasks", t);
      } else await updateTask(t, changes);
      toast("Saved");
    }
    if (kind === "money") {
      let m = state.data.money.find((x) => x.id === form.dataset.id);
      const changes = { ...f, amount: num(f.amount) };
      if (!m) {
        m = { id: nextId("money", "M"), ...changes };
        state.data.money.push(m);
      } else Object.assign(m, changes);
      render();
      await persist("money", m);
      toast("Saved");
    }
    if (kind === "pillar") {
      const p = state.data.pillars.find((x) => x.id === form.dataset.id);
      Object.assign(p, { goal: f.goal, next_step: f.next_step, progress: num(f.progress) });
      render();
      await persist("pillars", p);
      toast("Saved");
    }
  }

  function setView(v) {
    state.view = v;
    if (v === "month") state.monthCursor = state.selected.slice(0, 8) + "01";
    render();
  }

  // ---------- Settings ----------
  function openSettings() {
    $("#clientIdInput").value = clientId();
    $("#sheetIdInput").value = sheetId();
    $("#settingsDialog").showModal();
  }
  function setupSettings() {
    $("#settingsForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const cid = $("#clientIdInput").value.trim();
      const raw = $("#sheetIdInput").value.trim();
      const sid = (raw.match(/\/d\/([a-zA-Z0-9-_]+)/) || [])[1] || raw;
      if (!cid || !sid) return toast("Add both the Client ID and the Sheet link");
      store.set("clientId", cid);
      store.set("sheetId", sid);
      state.mode = "sheet";
      store.set("mode", "sheet");
      $("#settingsDialog").close();
      try {
        await requestToken("consent");
        await load({ interactive: true });
        toast("Connected to your Google Sheet");
      } catch (err) {
        setSync("signin");
        toast(err.message);
      }
    });
    $("#useDemoBtn").onclick = () => {
      state.mode = "demo";
      store.set("mode", "demo");
      $("#settingsDialog").close();
      load();
    };
    $("#signOutBtn").onclick = () => {
      if (token && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(token.value, () => {});
      token = null;
      store.set("token", null);
      $("#settingsDialog").close();
      setSync("signin");
      toast("Signed out");
    };
  }

  // ---------- Toast ----------
  let toastTimer;
  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("on"), 2600);
  }

  // ---------- Start ----------
  function start() {
    document.addEventListener("click", onClick);
    document.addEventListener("submit", onSubmit);
    document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => setView(b.dataset.view)));
    $("#refreshBtn").onclick = () => load({ interactive: true });
    $("#settingsBtn").onclick = openSettings;
    $("#scrim").onclick = closeDrawer;
    document.addEventListener("keydown", (e) => e.key === "Escape" && closeDrawer());
    setupSettings();
    // Pick up Claude's changes when you come back to the app.
    window.addEventListener("focus", () => {
      if (state.mode === "sheet" && tokenValid() && Date.now() - state.lastLoad > 60000) load();
    });
    // After 10 PM, open straight on the review screen.
    if (new Date().getHours() >= 22) state.view = "night";
    load();
    if ("serviceWorker" in navigator && location.protocol !== "file:") {
      navigator.serviceWorker.register("sw.js").catch(() => {});
    }
  }

  start();
})();
