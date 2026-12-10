/* ============================================================
   لوحة المدير: الطلبات + حسابات الكاشير + تعديل المنيو + الإعدادات
   ============================================================ */
window.MANAGER_JS_V = "33";
(function () {
  "use strict";

  var CFG = window.CAFE_CONFIG;
  var sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey);
  var $ = function (id) { return document.getElementById(id); };
  var CUR = CFG.currency || "ج";
  var PASS_KEY = "pass_" + CFG.slug;
  var ACK_KEY = "acks_" + CFG.slug;
  var SEEN_KEY = "seen_" + CFG.slug;

  var state = {
    pass: null, data: null, tab: "orders", onlyNew: true, bannerUrl: null, deleted: [], deletedTabs: [], purgeSel: {}, pendingPhoto: null, delView: false,
    editor: null, timer: null,
    newTabOpen: false, openTabId: null, tabQuery: "", refocusSearch: false,
    calc: { cur: "0", acc: null, op: null, wait: false, eq: false, expr: "", error: false },
    alert: { acks: {}, seen: {}, audio: null, lastBeep: 0, lastFull: 0, tick: 0,
             pingOk: true, idsSig: "", beeps: 0, soundBlocked: false, resuming: false,
             badgeN: 0 }
  };

  function money(n) { return String(Math.round(Number(n) * 100) / 100); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function toast(msg) {
    var t = $("toast");
    t.textContent = msg;
    t.classList.add("is-on");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.classList.remove("is-on"); }, 1800);
  }
  /* ---------- المحذوفة: تقسيم الطلبات ---------- */
  function splitOrders(list) {
    var act = [], del = [];
    (list || []).forEach(function (o) { if (o && o.deleted_at) del.push(o); else act.push(o); });
    return { active: act, deleted: del };
  }
  function setData(d) {
    d = d || {};
    var sp = splitOrders(d.orders);
    d.orders = sp.active;
    d.deleted = sp.deleted;
    state.data = d;
  }
  function stampLabel(iso) {
    if (!iso) return "—";
    var dd = new Date(iso);
    if (isNaN(dd.getTime())) return "—";
    return timeLabel(iso);
  }

  /* ============================================================
     تنبيه الطلبات الجديدة
     صوت + شريط أحمر + عدّاد على التاب — من غير ما حد يعمل ريفريش
     ============================================================ */
  var POLL_MS = 5000;                 // كل ٥ ثواني نسأل السيرفر (سؤال صغير)
  var BEEP_EVERY = 11000;             // نعيد الصوت كل ١١ ثانية لحد ما الطلب يتفتح
  var FRESH_MS = 2 * 60 * 60 * 1000;  // ننبّه على طلبات آخر ساعتين بس

  function loadAcks() {
    var raw = null, out = {};
    try { raw = localStorage.getItem(ACK_KEY); } catch (e) {}
    if (!raw) return out;
    try {
      var d = JSON.parse(raw) || {};
      var cut = Date.now() - 2 * 24 * 60 * 60 * 1000;
      Object.keys(d).forEach(function (k) { if (Number(d[k]) > cut) out[k] = Number(d[k]); });
    } catch (e) {}
    return out;
  }
  function saveAcks() {
    try { localStorage.setItem(ACK_KEY, JSON.stringify(state.alert.acks)); } catch (e) {}
  }
  function isAcked(id) { return !!state.alert.acks[id]; }

  /* ---------- شارة عدد الطلبات الجديدة على تاب الطلبات ----------
     الشارة = طلبات لسه "جديدة" والجهاز ده مفتحش تاب الطلبات بعدها.
     "شافها" حاجة و"اتأكد منها" حاجة تانية: الشارة ليها مفتاح لوحدها
     (seen_) عشان ما تلمسش منطق الـ acks بتاع الصوت والشريط الأحمر. */
  function loadSeen() {
    var raw = null, out = {};
    try { raw = localStorage.getItem(SEEN_KEY); } catch (e) {}
    if (!raw) return out;
    try {
      var d = JSON.parse(raw) || {};
      var cut = Date.now() - 7 * 24 * 60 * 60 * 1000;
      Object.keys(d).forEach(function (k) { if (Number(d[k]) > cut) out[k] = Number(d[k]); });
    } catch (e) {}
    return out;
  }
  function saveSeen() {
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(state.alert.seen)); } catch (e) {}
  }
  function unseenNewOrders() {
    return ((state.data && state.data.orders) || []).filter(function (o) {
      return o.status === "new" && !state.alert.seen[o.id];
    });
  }
  function onOrdersTab() {
    return state.tab === "orders" && !document.hidden;
  }
  // التاب مفتوح قدام عينه = الطلبات الجديدة اتشافت
  function markOrdersSeen() {
    var changed = false;
    ((state.data && state.data.orders) || []).forEach(function (o) {
      if (o.status === "new" && !state.alert.seen[o.id]) {
        state.alert.seen[o.id] = Date.now();
        changed = true;
      }
    });
    if (changed) saveSeen();
    return changed;
  }
  function paintTabBadge() {
    var b = $("tabOrdersBadge");
    if (!b) return;
    var n = unseenNewOrders().length;
    var tabBtn = document.querySelector('#tabs .tab[data-tab="orders"]');
    if (n > 0) {
      b.textContent = n > 99 ? "99+" : String(n);
      b.hidden = false;
      if (n !== state.alert.badgeN) {
        b.classList.remove("is-bump");
        void b.offsetWidth;          // نعيد التشغيل للأنيميشن
        b.classList.add("is-bump");
      }
      b.setAttribute("aria-label", n + " طلب جديد");
    } else {
      b.hidden = true;
      b.removeAttribute("aria-label");
    }
    state.alert.badgeN = n;
    if (tabBtn) {
      tabBtn.setAttribute("aria-label", n > 0 ? ("الطلبات، " + n + " طلب جديد") : "الطلبات");
      tabBtn.classList.toggle("has-new", n > 0);
    }
  }
  function syncBadge() {
    if (onOrdersTab()) markOrdersSeen();
    paintTabBadge();
  }

  function unackedOrders() {
    var now = Date.now();
    var all = (state.data && state.data.orders) || [];
    return all.filter(function (o) {
      if (o.status !== "new" || isAcked(o.id)) return false;
      var t = Date.parse(o.created_at);
      return !isFinite(t) || (now - t) < FRESH_MS;
    });
  }

  function ack(id) {
    if (!id || state.alert.acks[id]) return;
    state.alert.acks[id] = Date.now();
    saveAcks();
    refreshAlert();
  }
  function ackAll() {
    unackedOrders().forEach(function (o) { state.alert.acks[o.id] = Date.now(); });
    saveAcks();
    if (state.tab === "orders") renderOrders();
    refreshAlert();
  }

  /* ---------- الصوت ---------- */
  function ensureAudio() {
    var a = state.alert.audio;
    if (!a) {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      try { a = new Ctx(); state.alert.audio = a; } catch (e) { return null; }
    }
    if (a.state === "suspended") { try { a.resume(); } catch (e) {} }
    return a;
  }
  function unlockAudio() {
    var a = ensureAudio();
    if (!a) return;
    try {
      var b = a.createBuffer(1, 1, 22050);
      var src = a.createBufferSource();
      src.buffer = b;
      src.connect(a.destination);
      src.start(0);
    } catch (e) {}
  }
  function chime() {
    var a = ensureAudio();
    if (!a) { state.alert.soundBlocked = true; return false; }
    if (a.state !== "running") {
      // المتصفح ممكن يفتح الصوت مقفول لحد أول لمسة — بنفكّه ونرن على طول لما يفتح
      state.alert.soundBlocked = true;
      if (!state.alert.resuming) {
        state.alert.resuming = true;
        try {
          a.resume().then(function () {
            state.alert.resuming = false;
            if (a.state === "running" && unackedOrders().length) {
              state.alert.soundBlocked = false;
              chime();
            }
          }).catch(function () { state.alert.resuming = false; });
        } catch (e) { state.alert.resuming = false; }
      }
      return false;
    }
    state.alert.soundBlocked = false;
    var t0 = a.currentTime + 0.02;
    [[880, 0], [1180, 0.18]].forEach(function (p) {
      var o = a.createOscillator(), g = a.createGain();
      o.type = "sine";
      o.frequency.value = p[0];
      var st = t0 + p[1];
      g.gain.setValueAtTime(0.0001, st);
      g.gain.exponentialRampToValueAtTime(0.22, st + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, st + 0.19);
      o.connect(g); g.connect(a.destination);
      o.start(st); o.stop(st + 0.2);
    });
    state.alert.beeps++;
    try { if (navigator.vibrate) navigator.vibrate([180, 90, 180]); } catch (e) {}
    return true;
  }

  /* ---------- الشريط + عنوان التاب ---------- */
  function setTitle(n) {
    var name = state.data && state.data.cafe && state.data.cafe.name;
    var base = name ? ("لوحة " + name) : "لوحة الكافيه";
    document.title = n > 0 ? "(" + n + ") 🔔 " + base : base;
  }
  function refreshAlert() {
    var n = unackedOrders().length;
    var bar = $("alertBar");
    if (bar) {
      bar.hidden = n === 0;
      document.body.classList.toggle("has-alert", n > 0);
      if (n > 0) {
        $("alertTxt").textContent = n === 1 ? "طلب جديد وصل ومستني" : (n + " طلبات جديدة مستنية");
        $("alertSound").hidden = !state.alert.soundBlocked;
      }
    }
    setTitle(n);
    syncBadge();
    if (n > 0) {
      var now = Date.now();
      if (now - state.alert.lastBeep >= BEEP_EVERY) {
        state.alert.lastBeep = now;
        chime();
        if (bar && state.alert.soundBlocked) {
          bar.hidden = false;
          $("alertSound").hidden = false;
        }
      }
    } else {
      state.alert.lastBeep = 0;
      state.alert.soundBlocked = false;
    }
  }

  function openFirstUnacked() {
    var list = unackedOrders();
    if (!list.length) { refreshAlert(); return; }
    var id = list[list.length - 1].id;   // الأقدم الأول
    if (state.tab !== "orders") { state.tab = "orders"; renderTab(); }
    ack(id);
    var el = document.querySelector('.ocard[data-id="' + id + '"]');
    if (el) {
      el.classList.remove("ocard--new");
      el.classList.add("is-flash");
      try { el.scrollIntoView({ block: "center", behavior: "smooth" }); } catch (e) {}
      setTimeout(function () { el.classList.remove("is-flash"); }, 2400);
    }
    refreshAlert();
  }

  /* ---------- المزامنة ---------- */
  function pingOrders() {
    if (!state.alert.pingOk) return Promise.resolve(null);
    return sb.rpc("orders_ping", { p_slug: CFG.slug, p_pass: state.pass }).then(function (res) {
      if (res && res.error) {
        var msg = String(res.error.message || "") + " " + String(res.error.code || "");
        if (/orders_ping|PGRST202/.test(msg)) state.alert.pingOk = false;
        return null;
      }
      var d = (res && res.data) || {};
      return d.ok ? d : null;
    }).catch(function () { return null; });
  }

  function newSig() {
    return ((state.data && state.data.orders) || [])
      .filter(function (o) { return o.status === "new"; })
      .map(function (o) { return o.id; }).join(",");
  }

  function fullRefresh() {
    return api("orders").then(function (d) {
      var sp = splitOrders(d.orders);
      state.data.orders = sp.active;
      state.data.deleted = sp.deleted;
      state.alert.lastFull = Date.now();
      state.alert.idsSig = newSig();
      if (state.tab === "orders") renderOrders();
      refreshAlert();
    }).catch(function () {});
  }

  function poll() {
    if (!state.pass || !state.data) return;
    state.alert.tick++;
    if (document.hidden && (state.alert.tick % 3) !== 0) return;   // الشاشة مقفولة = أبطأ
    if (!state.alert.pingOk) {                                     // مفيش دالة الپينج = نرجع للطريقة القديمة
      if ((state.alert.tick % 2) === 0) fullRefresh();
      return;
    }
    pingOrders().then(function (p) {
      if (!p) { fullRefresh(); return; }
      var sig = (p.ids || []).join(",");
      var stale = (Date.now() - state.alert.lastFull) > 60000;
      if (sig !== state.alert.idsSig || stale) { state.alert.idsSig = sig; fullRefresh(); return; }
      refreshAlert();
    }).catch(function () {});
  }

  function startAlerts() {
    stopAlerts();
    state.alert.acks = loadAcks();
    state.alert.seen = loadSeen();
    state.alert.idsSig = newSig();
    state.alert.lastBeep = 0;
    state.alert.lastFull = Date.now();
    state.alert.tick = 0;
    state.alert.pingOk = true;
    refreshAlert();
    state.timer = setInterval(poll, POLL_MS);
    setTimeout(poll, 1200);
  }
  function stopAlerts() {
    if (state.timer) { clearInterval(state.timer); state.timer = null; }
    var bar = $("alertBar");
    if (bar) bar.hidden = true;
    var badge = $("tabOrdersBadge");
    if (badge) badge.hidden = true;
    var ob = document.querySelector('#tabs .tab[data-tab="orders"]');
    if (ob) ob.classList.remove("has-new");
    state.alert.badgeN = 0;
    document.body.classList.remove("has-alert");
    state.alert.lastBeep = 0;
    state.alert.soundBlocked = false;
    if (state.alert.audio) { try { state.alert.audio.suspend(); } catch (e) {} }
  }

  function timeLabel(iso) {
    var d = new Date(iso);
    var now = new Date();
    var sameDay = d.toDateString() === now.toDateString();
    var t = d.toLocaleTimeString("ar-EG-u-nu-latn", { hour: "2-digit", minute: "2-digit" });
    if (sameDay) return t;
    var y = new Date(now); y.setDate(now.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return "أمس " + t;
    return d.toLocaleDateString("ar-EG-u-nu-latn", { day: "2-digit", month: "2-digit" }) + " · " + t;
  }

  function rpcStrict(name, args) {
    return sb.rpc(name, args).then(function (res) {
      if (res && res.error) throw res.error;
      var d = (res && res.data) || {};
      if (d.ok === false) throw new Error(d.error || "failed");
      return d;
    });
  }

  function api(action, payload) {
    return sb.rpc("manager_call", {
      p_slug: CFG.slug,
      p_pass: state.pass,
      p_action: action,
      p_payload: payload || {}
    }).then(function (res) {
      if (res.error) throw res.error;
      var d = res.data || {};
      if (d.ok === false) {
        var err = new Error(d.error || "failed");
        err.data = d;
        if (d.error === "bad" || d.error === "locked" || d.error === "setup") { logout(true); }
        throw err;
      }
      return d;
    });
  }

  /* ---------- الدخول ---------- */
  function login() {
    unlockAudio();
    var pass = ($("passInput").value || "");
    if (!pass) { $("loginErr").textContent = "اكتب كلمة السر."; return; }
    $("loginBtn").disabled = true;
    $("loginBtn").textContent = "بيدخل…";
    state.pass = pass;
    api("bootstrap").then(function (d) {
      setData(d);
      try { sessionStorage.setItem(PASS_KEY, pass); } catch (e) {}
      $("loginErr").textContent = "";
      showApp();
      loadDeletedTabs();
    }).catch(function (e) {
      var d = (e && e.data) || {};
      state.pass = null;
      if (d.error === "setup") {
        $("loginErr").textContent = "";
        showSetup();
      } else if (d.error === "locked") {
        $("loginErr").textContent = "مقفول مؤقتًا بعد محاولات غلط. جرّب تاني بعد " +
          Math.max(1, Math.ceil((d.retry_in || 60) / 60)) + " دقيقة.";
      } else if (d.error === "bad") {
        $("loginErr").textContent = "كلمة السر غلط." +
          (d.tries_left != null ? " فاضل " + d.tries_left + " محاولة قبل ما يتقفل." : "");
      } else {
        $("loginErr").textContent = "مش عارف أدخّلك دلوقتي. جرّب تاني.";
      }
    }).then(function () {
      $("loginBtn").disabled = false;
      $("loginBtn").textContent = "دخول";
    });
  }

  /* أول مرة: كود التفعيل + كلمة سر جديدة */
  function showSetup() {
    $("loginView").hidden = true;
    $("setupView").hidden = false;
  }

  function doSetup() {
    unlockAudio();
    var code = ($("suCode").value || "").trim();
    var p1 = ($("suPass").value || "");
    var p2 = ($("suPass2").value || "");
    if (p1.length < 8) { $("suErr").textContent = "كلمة السر ٨ حروف أو أرقام على الأقل."; return; }
    if (p1 !== p2) { $("suErr").textContent = "الكلمتين مش زي بعض."; return; }
    $("suBtn").disabled = true;
    sb.rpc("owner_set_pass", { p_slug: CFG.slug, p_old: code, p_new: p1 }).then(function (res) {
      if (res.error) throw res.error;
      var d = res.data || {};
      if (!d.ok) {
        if (d.error === "short") { $("suErr").textContent = "كلمة السر ٨ حروف أو أرقام على الأقل."; return; }
        if (d.error === "locked") { $("suErr").textContent = "مقفول مؤقتًا، جرّب بعد شوية."; return; }
        $("suErr").textContent = "كود التفعيل غلط." +
          (d.tries_left != null ? " فاضل " + d.tries_left + " محاولة." : "");
        return;
      }
      $("suErr").textContent = "";
      $("setupView").hidden = true;
      $("loginView").hidden = false;
      state.pass = p1;
      return api("bootstrap").then(function (bd) {
        state.data = bd;
        try { sessionStorage.setItem(PASS_KEY, p1); } catch (e) {}
        showApp();
      });
    }).catch(function () { $("suErr").textContent = "مش عارف أحفظ كلمة السر."; })
      .then(function () { $("suBtn").disabled = false; });
  }

  function logout(silent) {
    try { sessionStorage.removeItem(PASS_KEY); } catch (e) {}
    state.pass = null; state.data = null;
    stopAlerts();
    document.title = "لوحة الكافيه";
    $("appView").hidden = true;
    $("loginView").hidden = false;
    $("setupView").hidden = true;
    $("logoutBtn").hidden = true;
    if (!silent) toast("خرجت");
  }

  function showApp() {
    state.alert.seen = loadSeen();
    $("loginView").hidden = true;
    $("appView").hidden = false;
    $("logoutBtn").hidden = false;
    applyPausedBanner();
    if (state.data && state.data.cafe && state.data.cafe.name) {
      $("admCafe").textContent = state.data.cafe.name;
      document.title = "لوحة " + state.data.cafe.name;
    }
    renderTab();
    loadPhotos();
    loadBanner().then(function () { if (state.tab === "settings") renderTab(); });
    loadPrices();
    startAlerts();
  }

  /* ---------- إيقاف استقبال الطلبات ---------- */
  function isPaused() {
    return !!(state.data && state.data.cafe && state.data.cafe.paused);
  }

  function applyPausedBanner() {
    var bar = $("admPausedBar");
    if (!bar) return;
    var p = isPaused();
    bar.hidden = !p;
    document.body.classList.toggle("is-paused", p);
  }

  function setPause(want, msg) {
    var btn = $("stPauseBtn");
    if (btn) btn.disabled = true;
    api("pause_set", { paused: !!want, message: msg || "" }).then(function (d) {
      if (!state.data) state.data = {};
      if (!state.data.cafe) state.data.cafe = {};
      state.data.cafe.paused = !!d.paused;
      state.data.cafe.pause_msg = d.message || "";
      applyPausedBanner();
      if (state.tab === "settings") renderTab();
      toast(d.paused ? "الطلبات اتوقفت مؤقتاً" : "الطلبات رجعت شغالة");
    }).catch(function () {
      toast("مش عارف أحفظ التغيير، جرّب تاني");
      if (state.tab === "settings") renderTab();
    }).then(function () {
      var b = $("stPauseBtn");
      if (b) b.disabled = false;
    });
  }

  /* ---------- تابات ---------- */
  function renderTab() {
    ["orders", "tabs", "menu", "calc", "settings"].forEach(function (t) {
      var el = $("tab-" + t);
      if (el) el.hidden = state.tab !== t;
    });
    document.querySelectorAll("#tabs .tab").forEach(function (b) {
      b.classList.toggle("is-on", b.dataset.tab === state.tab);
    });
    if (state.tab === "orders") renderOrders();
    if (state.tab === "tabs") renderTabs();
    if (state.tab === "menu") renderMenuTab();
    if (state.tab === "calc") {
      renderCalc();
      var ci = $("calcInput");
      if (ci) { try { ci.focus(); ci.setSelectionRange(ci.value.length, ci.value.length); } catch (e) {} }
    }
    if (state.tab === "settings") renderSettings();
    syncBadge();
  }

  /* ---------- الطلبات ---------- */
  function renderOrders() {
    var orders = (state.data.orders || []).slice();
    var box = $("tab-orders");
    var fresh = orders.filter(function (o) { return o.status === "new"; }).length;

    var head = '<div class="grouphead"><h2>آخر الطلبات</h2><span class="pill">' + fresh + ' جديد</span><div class="line"></div></div>' +
      '<div class="seg" id="orderFilter" style="margin-bottom:14px">' +
      '<button type="button" data-only="0" class="' + (!state.onlyNew ? "is-on" : "") + '">كل الطلبات</button>' +
      '<button type="button" data-only="1" class="' + (state.onlyNew ? "is-on" : "") + '">الجديد بس</button>' +
      '</div>';

    if (state.onlyNew) orders = orders.filter(function (o) { return o.status === "new" || o.status === "ready"; });

    var outside = orders.filter(function (o) { return o.mode === "outside"; });
    var inside = orders.filter(function (o) { return o.mode === "inside"; });

    box.innerHTML = head +
      groupHtml("بره المكان", outside, "out") +
      groupHtml("جوه المكان", inside, "in");

    box.querySelectorAll("#orderFilter button").forEach(function (b) {
      b.addEventListener("click", function () {
        state.onlyNew = b.dataset.only === "1";
        renderOrders();
      });
    });
    bindOrderButtons(box);
  }

  function deletedList() {
    return (state.data && state.data.deleted ? state.data.deleted : []).slice().sort(function (a, b) {
      return (Date.parse(b.deleted_at) || 0) - (Date.parse(a.deleted_at) || 0);
    });
  }

  function deletedAccounts() {
    return (state.deletedTabs || []).slice().sort(function (a, b) {
      return (Date.parse(b.closed_at) || 0) - (Date.parse(a.closed_at) || 0);
    });
  }

  /* الطلبات المحذوفة والحسابات المحذوفة في ليستة واحدة، الأحدث فوق */
  function deletedAll() {
    var out = [];
    deletedList().forEach(function (o) { out.push({ kind: "order", at: o.deleted_at, o: o }); });
    deletedAccounts().forEach(function (t) { out.push({ kind: "tab", at: t.closed_at, t: t }); });
    out.sort(function (a, b) { return (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0); });
    return out;
  }

  function deletedCount() { return deletedList().length + deletedAccounts().length; }

  function deletedPageHtml() {
    var all = deletedAll();
    var empty = !all.length;
    var selN = Object.keys(state.purgeSel || {}).length;
    var h = '<div class="delpage">' +
      '<div class="delpage__head">' +
        '<button class="iconbtn delpage__back" id="delBack" type="button" aria-label="رجوع">›</button>' +
        '<h2><span aria-hidden="true">🗑</span> الحسابات المحذوفة</h2>' +
        '<span class="pill pill--del">' + all.length + '</span>' +
      '</div>' +
      '<div class="delbar">' +
        '<button class="btn btn--ghost btn--sm" id="delSelAll" type="button"' + (empty ? " disabled" : "") + '>تحديد الكل</button>' +
        '<button class="btn btn--dark btn--sm" id="delPurgeSel" type="button"' + (empty || !selN ? " disabled" : "") + '>حذف المحدد' + (selN ? " (" + selN + ")" : "") + '</button>' +
        '<button class="btn btn--ghost btn--sm delbar__all" id="delPurgeAll" type="button"' + (empty ? " disabled" : "") + '>حذف الجميع</button>' +
      '</div>';
    if (empty) {
      return h + '<div class="delempty">' +
        '<span class="delempty__ico" aria-hidden="true">🗑</span>' +
        '<b>مفيش حاجة محذوفة دلوقتي</b>' +
        '<span>أي حساب أو طلب تحذفه هييجي هنا، وتقدر ترجّعه بزرار «رجّعه».</span>' +
        '</div></div>';
    }
    return h + all.map(function (x) {
      return x.kind === "tab" ? tabDelCardHtml(x.t) : delCardHtml(x.o);
    }).join("") + '</div>';
  }

  function purgeEntries(keys) {
    var ids = { order: [], tab: [] };
    keys.forEach(function (k) {
      var p = String(k).split(":");
      if (ids[p[0]]) ids[p[0]].push(p[1]);
    });
    return sb.rpc("manager_purge", {
      p_slug: CFG.slug, p_pass: state.pass,
      p_orders: ids.order, p_tabs: ids.tab
    }).then(function (res) {
      var d = (res && res.data) || {};
      if (!d.ok) throw new Error(d.error || "failed");
      state.data.deleted = (state.data.deleted || []).filter(function (o) { return ids.order.indexOf(String(o.id)) < 0; });
      state.deletedTabs = (state.deletedTabs || []).filter(function (t) { return ids.tab.indexOf(String(t.id)) < 0; });
      state.purgeSel = {};
      renderTabs();
      toast("اتحذف نهائي");
    });
  }

  function bindDeletedActions(box) {
    var back = box.querySelector("#delBack");
    if (back) back.addEventListener("click", function () {
      state.delView = false;
      state.purgeSel = {};
      renderTabs();
    });

    box.querySelectorAll("[data-pick]").forEach(function (cb) {
      cb.addEventListener("change", function () {
        if (cb.checked) state.purgeSel[cb.dataset.pick] = 1;
        else delete state.purgeSel[cb.dataset.pick];
        var sel = box.querySelector("#delPurgeSel");
        var n = Object.keys(state.purgeSel).length;
        if (sel) {
          sel.disabled = !n;
          sel.textContent = "حذف المحدد" + (n ? " (" + n + ")" : "");
        }
        var all = box.querySelector("#delSelAll");
        if (all) all.textContent = (n && n === deletedAll().length) ? "إلغاء التحديد" : "تحديد الكل";
      });
    });

    var selAll = box.querySelector("#delSelAll");
    if (selAll) selAll.addEventListener("click", function () {
      var all = deletedAll();
      var every = all.length && Object.keys(state.purgeSel).length === all.length;
      state.purgeSel = {};
      if (!every) all.forEach(function (x) {
        state.purgeSel[x.kind + ":" + (x.kind === "tab" ? x.t.id : x.o.id)] = 1;
      });
      renderTabs();
    });

    var purgeSel = box.querySelector("#delPurgeSel");
    if (purgeSel) purgeSel.addEventListener("click", function () {
      var keys = Object.keys(state.purgeSel);
      if (!keys.length) return;
      var total = deletedAll().length;
      var msg = keys.length === total
        ? "هتحذف الكل (" + total + ") نهائي؟ مش هيرجع تاني خالص."
        : "هتحذف " + keys.length + " نهائي؟ مش هيرجعوا تاني خالص.";
      if (!confirm(msg)) return;
      purgeSel.disabled = true;
      purgeEntries(keys).catch(function () { purgeSel.disabled = false; toast("مش عارف أحذف"); });
    });

    var purgeAll = box.querySelector("#delPurgeAll");
    if (purgeAll) purgeAll.addEventListener("click", function () {
      var all = deletedAll();
      if (!all.length) return;
      var keys = all.map(function (x) { return x.kind + ":" + (x.kind === "tab" ? x.t.id : x.o.id); });
      if (!confirm("هتحذف الكل (" + keys.length + ") نهائي؟ مش هيرجع تاني خالص.")) return;
      purgeAll.disabled = true;
      purgeEntries(keys).catch(function () { purgeAll.disabled = false; toast("مش عارف أحذف"); });
    });

    box.querySelectorAll("[data-restore]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.dataset.restore;
        b.disabled = true;
        sb.rpc("manager_trash", { p_slug: CFG.slug, p_pass: state.pass, p_id: id, p_restore: true }).then(function (res) {
          var d = (res && res.data) || {};
          if (!d.ok) throw new Error(d.error || "failed");
          var backItem = null;
          state.data.deleted = (state.data.deleted || []).filter(function (o) {
            if (o.id === id) { backItem = o; return false; }
            return true;
          });
          if (backItem) {
            delete backItem.deleted_at;
            state.data.orders = [backItem].concat(state.data.orders || []);
          }
          renderTabs(); refreshAlert(); toast("رجع للطلبات");
        }).catch(function () { b.disabled = false; toast("مش عارف أرجّعه"); });
      });
    });
    box.querySelectorAll("[data-restore-tab]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.dataset.restoreTab;
        b.disabled = true;
        sb.rpc("tab_restore", { p_slug: CFG.slug, p_pass: state.pass, p_id: id }).then(function (res) {
          var d = (res && res.data) || {};
          if (!d.ok) throw new Error(d.error || "failed");
          state.deletedTabs = (state.deletedTabs || []).filter(function (t) { return String(t.id) !== String(id); });
          reloadTabs(function () { toast("الحساب رجع للحسابات المفتوحة"); });
          renderTabs();
        }).catch(function () { b.disabled = false; toast("مش عارف أرجّعه"); });
      });
    });
  }

  function tabDelCardHtml(t) {
    var items = (t.items || []).map(function (it) {
      return '<div class="ocard__item"><span>' + esc(it.name) + ' × ' + it.qty + '</span><b>' + money(it.price * it.qty) + " " + CUR + '</b></div>';
    }).join("");
    return '<article class="ocard ocard--del" data-deltabid="' + esc(t.id) + '">' +
      '<div class="ocard__top">' +
      '<label class="delchk"><input type="checkbox" data-pick="tab:' + esc(t.id) + '"' + (state.purgeSel["tab:" + t.id] ? " checked" : "") + ' /><span></span></label>' +
      '<span class="badge badge--in">حساب محذوف</span>' +
      '<span class="ocard__name">' + esc(t.label) + '</span>' +
      '<span class="ocard__time">' + timeLabel(t.created_at) + '</span>' +
      '</div>' +
      ((t.items || []).length ? '<div class="ocard__items">' + items + '</div>' : '<div class="ocard__where">مفيش أصناف في الحساب</div>') +
      '<div class="ocard__meta">اتحذف: ' + stampLabel(t.closed_at) + '</div>' +
      '<div class="ocard__foot">' +
      '<span class="ocard__total">' + money(t.total) + " " + CUR + '</span>' +
      '<button class="btn btn--ghost btn--sm" data-restore-tab="' + esc(t.id) + '" type="button" style="width:auto;padding:9px 16px">رجّعه</button>' +
      '</div></article>';
  }

  function delCardHtml(o) {
    var kind = o.mode === "inside" ? "in" : "out";
    var items = (o.items || []).map(function (it) {
      return '<div class="ocard__item"><span>' + esc(it.name) + (it.label ? ' <span style="font-size:11px;color:#8a7561">' + esc(it.label) + '</span>' : '') + ' × ' + it.qty + '</span><b>' + money(it.price * it.qty) + " " + CUR + '</b></div>';
    }).join("");
    var where = o.mode === "inside"
      ? "ترابيزة: " + esc(o.table_label || "—")
      : "عنوان: " + esc(o.address || "—");
    return '<article class="ocard ocard--del" data-delid="' + esc(o.id) + '">' +
      '<div class="ocard__top">' +
      '<label class="delchk"><input type="checkbox" data-pick="order:' + esc(o.id) + '"' + (state.purgeSel["order:" + o.id] ? " checked" : "") + ' /><span></span></label>' +
      '<span class="badge badge--' + kind + '">' + (kind === "in" ? "جوه" : "بره") + '</span>' +
      '<span class="badge badge--trash">طلب محذوف</span>' +
      '<span class="ocard__name">' + esc(o.customer_name) + '</span>' +
      '<span class="ocard__time">' + stampLabel(o.created_at) + '</span>' +
      '</div>' +
      '<div class="ocard__where">' + where + '</div>' +
      '<div class="ocard__items">' + items + '</div>' +
      (o.note ? '<div class="ocard__note">📝 ' + esc(o.note) + '</div>' : "") +
      '<div class="ocard__meta">اتحذف: ' + stampLabel(o.deleted_at) + '</div>' +
      '<div class="ocard__foot">' +
      '<span class="ocard__total">' + money(o.total) + " " + CUR + '</span>' +
      '<button class="btn btn--ghost btn--sm" data-restore="' + esc(o.id) + '" type="button" style="width:auto;padding:9px 16px">رجّعه</button>' +
      '</div></article>';
  }

  function groupHtml(title, list, kind) {
    var h = '<div class="grouphead"><h2>' + title + '</h2><span class="pill">' + list.length + '</span><div class="line"></div></div>';
    if (!list.length) return h + '<p class="hint">مفيش طلبات هنا دلوقتي.</p>';
    return h + list.map(function (o) { return cardHtml(o, kind); }).join("");
  }

  function cardHtml(o, kind) {
    var items = (o.items || []).map(function (it) {
      return '<div class="ocard__item"><span>' + esc(it.name) + (it.label ? ' <span style="font-size:11px;color:#8a7561">' + esc(it.label) + '</span>' : '') + ' × ' + it.qty + '</span><b>' + money(it.price * it.qty) + " " + CUR + '</b></div>';
    }).join("");

    var where = o.mode === "inside"
      ? "ترابيزة: " + esc(o.table_label || "—")
      : "عنوان: " + esc(o.address || "—");

    var phone = (o.mode === "outside" && o.phone)
      ? '<div class="ocard__phone"><a href="tel:' + esc(o.phone) + '" dir="ltr">' + esc(o.phone) + '</a></div>'
      : "";

    var fresh = o.status === "new" && !isAcked(o.id);
    return '<article class="ocard ' + (o.status === "done" ? "ocard--done" : "") + (o.status === "ready" ? " ocard--ready" : "") + (fresh ? " ocard--new" : "") + '" data-id="' + esc(o.id) + '">' +
      '<div class="ocard__top">' +
      '<span class="badge badge--' + kind + '">' + (kind === "in" ? "جوه" : "بره") + '</span>' +
      (fresh ? '<span class="badge badge--new">🔔 جديد</span>'
             : (o.status === "new" ? '<span class="badge badge--new">جديد</span>' : "")) +
      (o.status === "ready" ? '<span class="badge badge--ready">جاهز ✓</span>' : "") +
      '<span class="ocard__name">' + esc(o.customer_name) + '</span>' +
      '<span class="ocard__time">' + timeLabel(o.created_at) + '</span>' +
      '</div>' +
      '<div class="ocard__where">' + where + '</div>' +
      phone +
      '<div class="ocard__items">' + items + '</div>' +
      (o.note ? '<div class="ocard__note">📝 ' + esc(o.note) + '</div>' : "") +
      '<div class="ocard__foot">' +
      '<span class="ocard__total">' + money(o.total) + " " + CUR + '</span>' +
      (o.status === "new"
        ? '<button class="btn btn--dark btn--sm" data-ready="' + esc(o.id) + '" type="button" style="width:auto;padding:9px 16px">الطلب جاهز</button>'
        : (o.status === "ready"
            ? '<button class="btn btn--dark btn--sm" data-done="' + esc(o.id) + '" type="button" style="width:auto;padding:9px 16px">تم</button>' +
              '<button class="btn btn--ghost btn--sm" data-undo="' + esc(o.id) + '" type="button" style="width:auto;padding:9px 16px">رجّع</button>'
            : '<button class="btn btn--ghost btn--sm" data-undo="' + esc(o.id) + '" type="button" style="width:auto;padding:9px 16px">رجّع</button>')) +
      '<button class="iconbtn iconbtn--danger" data-del="' + esc(o.id) + '" type="button" aria-label="حذف">✕</button>' +
      '</div></article>';
  }

  function bindOrderButtons(box) {
    box.querySelectorAll(".ocard").forEach(function (card) {
      card.addEventListener("click", function (e) {
        if (e.target.closest("button, a")) return;
        ack(card.dataset.id);
        card.classList.remove("ocard--new");
        var badge = card.querySelector(".badge--new");
        if (badge) badge.textContent = "جديد";
      });
    });
    box.querySelectorAll("[data-ready]").forEach(function (b) {
      b.addEventListener("click", function () { setStatus(b.dataset.ready, "ready"); });
    });
    box.querySelectorAll("[data-done]").forEach(function (b) {
      b.addEventListener("click", function () { setStatus(b.dataset.done, "done"); });
    });
    box.querySelectorAll("[data-undo]").forEach(function (b) {
      b.addEventListener("click", function () { setStatus(b.dataset.undo, "new"); });
    });
    box.querySelectorAll("[data-restore]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.dataset.restore;
        b.disabled = true;
        sb.rpc("manager_trash", { p_slug: CFG.slug, p_pass: state.pass, p_id: id, p_restore: true }).then(function (res) {
          var d = (res && res.data) || {};
          if (!d.ok) throw new Error(d.error || "failed");
          var back = null;
          state.data.deleted = (state.data.deleted || []).filter(function (o) {
            if (o.id === id) { back = o; return false; }
            return true;
          });
          if (back) {
            delete back.deleted_at;
            state.data.orders = [back].concat(state.data.orders || []);
          }
          renderOrders(); refreshAlert(); toast("رجع للطلبات");
        }).catch(function () { b.disabled = false; toast("مش عارف أرجّعه"); });
      });
    });
    box.querySelectorAll("[data-del]").forEach(function (b) {
      b.addEventListener("click", function () {
        if (!confirm("تحذف الطلب ده؟")) return;
        var id = b.dataset.del;
        sb.rpc("manager_trash", { p_slug: CFG.slug, p_pass: state.pass, p_id: id }).then(function (res) {
          var d = (res && res.data) || {};
          if (!d.ok) throw new Error(d.error || "failed");
          var moved = null;
          state.data.orders = state.data.orders.filter(function (o) {
            if (o.id === id) { moved = o; return false; }
            return true;
          });
          if (moved) {
            moved.deleted_at = new Date().toISOString();
            state.data.deleted = [moved].concat(state.data.deleted || []);
          }
          renderOrders(); refreshAlert(); toast("اتحذف — تقدر ترجّعه من المحذوفة");
        }).catch(function () { toast("مش عارف أحذفه"); });
      });
    });
  }

  function setStatus(id, status) {
    api("order_status", { id: id, status: status }).then(function () {
      (state.data.orders || []).forEach(function (o) { if (o.id === id) o.status = status; });
      renderOrders(); refreshAlert();
    }).catch(function () { toast("مش عارف أحدّث الطلب"); });
  }

  /* ============================================================
     حسابات الكاشير
     ============================================================ */
  function findTab(id) {
    var found = null;
    (state.data.tabs || []).forEach(function (t) { if (t.id === id) found = t; });
    return found;
  }

  function reloadTabs(done) {
    api("tabs").then(function (d) {
      state.data.tabs = d.tabs || [];
      if (done) done();
      renderTabs();
    }).catch(function () { toast("مش عارف أحمّل الحسابات"); });
  }

  function loadDeletedTabs(done) {
    if (!state.pass) { if (done) done(); return; }
    sb.rpc("manager_tabs_trash", { p_slug: CFG.slug, p_pass: state.pass }).then(function (res) {
      var d = (res && res.data) || {};
      state.deletedTabs = d.ok ? (d.tabs || []) : [];
    }).catch(function () { state.deletedTabs = []; }).then(function () {
      if (done) done();
      renderTabs();
    });
  }

  function renderTabs() {
    var box = $("tab-tabs");
    if (state.openTabId) return renderTabDetail(box);
    if (state.delView) {
      box.innerHTML = deletedPageHtml();
      bindDeletedActions(box);
      return;
    }

    var tabs = state.data.tabs || [];
    var html = '<div class="grouphead"><h2>الحسابات المفتوحة</h2><span class="pill">' + tabs.length + '</span><div class="line"></div></div>' +
      '<button class="btn btn--dark btn--sm" id="newTabBtn" type="button" style="margin-bottom:14px">+ حساب جديد</button>';

    if (state.newTabOpen) {
      html += '<div class="editor" id="tabForm">' +
        '<label class="field"><span>اسم الحساب أو رقم الترابيزة</span>' +
        '<input id="tabLabel" type="text" placeholder="مثال: حساب منى، أو ترابيزة ٧" /></label>' +
        '<div class="row2">' +
        '<button class="btn btn--dark btn--sm" id="tabCreate" type="button">إنشاء الحساب</button>' +
        '<button class="btn btn--ghost btn--sm" id="tabCancel" type="button">إلغاء</button>' +
        '</div></div>';
    }

    if (!tabs.length) {
      html += '<p class="hint">مفيش حسابات مفتوحة. دوس «+ حساب جديد» أول ما حد يقعد على ترابيزة.</p>';
    } else {
      html += tabs.map(function (t) {
        var n = (t.items || []).reduce(function (s, i) { return s + i.qty; }, 0);
        return '<article class="ocard">' +
          '<div class="ocard__top"><span class="badge badge--in">حساب</span>' +
          '<span class="ocard__name">' + esc(t.label) + '</span>' +
          '<span class="ocard__time">' + timeLabel(t.created_at) + '</span></div>' +
          '<div class="ocard__where">' + n + ' صنف</div>' +
          '<div class="ocard__foot"><span class="ocard__total">' + money(t.total) + " " + CUR + '</span>' +
          '<button class="btn btn--dark btn--sm" data-open-tab="' + esc(t.id) + '" type="button" style="width:auto;padding:9px 16px">فتح الحساب</button>' +
          '</div></article>';
      }).join("");
    }

    var delN = deletedCount();
    html += '<article class="ocard ocard--trash" id="delEntry" role="button" tabindex="0" aria-label="الحسابات المحذوفة">' +
      '<div class="trashrow">' +
        '<span class="trashico" aria-hidden="true">🗑</span>' +
        '<span class="trashname">الحسابات المحذوفة' +
          '<small>' + (delN ? delN + ' محذوف (حسابات وطلبات)' : 'مفيش حاجة محذوفة') + '</small>' +
        '</span>' +
        '<span class="trashcount">' + delN + '</span>' +
        '<span class="trashtar" aria-hidden="true">‹</span>' +
      '</div></article>';

    box.innerHTML = html;

    var entry = $("delEntry");
    if (entry) {
      entry.addEventListener("click", function () {
        state.delView = true;
        renderTabs();
      });
      entry.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); state.delView = true; renderTabs(); }
      });
    }

    $("newTabBtn").addEventListener("click", function () {
      state.newTabOpen = true; renderTabs();
      var el = $("tabLabel"); if (el) el.focus();
    });

    if ($("tabCreate")) {
      $("tabCreate").addEventListener("click", function () {
        var label = ($("tabLabel").value || "").trim();
        if (!label) { toast("اكتب اسم الحساب"); return; }
        api("tab_open", { label: label }).then(function () {
          state.newTabOpen = false;
          reloadTabs(function () { toast("الحساب اتفتح"); });
        }).catch(function () { toast("مش عارف أفتح الحساب"); });
      });
      $("tabCancel").addEventListener("click", function () { state.newTabOpen = false; renderTabs(); });
      $("tabLabel").addEventListener("keydown", function (e) { if (e.key === "Enter") $("tabCreate").click(); });
    }

    box.querySelectorAll("[data-open-tab]").forEach(function (b) {
      b.addEventListener("click", function () {
        state.openTabId = b.dataset.openTab;
        state.tabQuery = "";
        renderTabs();
      });
    });
  }

  /* بحث مرن: بيشيل التشكيل وبيوحّد الألف والياء والتاء المربوطة،
     وكل كلمة في البحث لازم تكون موجودة في اسم الصنف */
  function normAr(s) {
    return String(s || "")
      .replace(/[\u064B-\u0652\u0640]/g, "")
      .replace(/[أإآٱ]/g, "ا")
      .replace(/ى/g, "ي")
      .replace(/ة/g, "ه")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  function searchMenu(q) {
    var out = [];
    var words = normAr(q).split(" ").filter(Boolean);
    if (!words.length) return out;
    (state.data.categories || []).forEach(function (c) {
      (c.items || []).forEach(function (i) {
        if (i.hidden) return;
        var name = normAr(i.name);
        var ok = words.every(function (w) { return name.indexOf(w) > -1; });
        if (ok) out.push({ item: i, cat: c.name });
      });
    });
    return out.slice(0, 25);
  }

  function renderTabDetail(box) {
    var t = findTab(state.openTabId);
    if (!t) { state.openTabId = null; return renderTabs(); }

    var items = t.items || [];
    var total = items.reduce(function (s, i) { return s + i.price * i.qty; }, 0);

    var html = '<div class="tabdetail__head">' +
      '<button class="btn btn--ghost btn--sm" id="backTabs" type="button" style="width:auto;padding:8px 12px">→ الحسابات</button>' +
      '<h2>' + esc(t.label) + '</h2>' +
      '<span class="muted">' + timeLabel(t.created_at) + '</span>' +
      '</div>' +

      '<label class="field" style="margin-top:12px"><span>دوّر على صنف في المنيو</span>' +
      '<input id="tabSearch" type="search" placeholder="اكتب اسم الصنف، مثال: ميلك شوكليت" value="' + esc(state.tabQuery) + '" /></label>' +
      '<div id="tabResults"></div>' +

      '<div class="grouphead"><h2>أصناف الحساب</h2><span class="pill">' + items.length + '</span><div class="line"></div></div>' +
      (items.length
        ? items.map(function (i) {
            var lbl = labelForName(i.name, i.price);
            return '<div class="titem">' +
              '<span class="titem__name">' + esc(i.name) + (lbl ? ' <span class="titem__size">' + esc(lbl) + '</span>' : '') + '</span>' +
              '<span class="titem__price">' + money(i.price) + '</span>' +
              '<span class="qty qty--light"><button type="button" data-tplus="' + i.id + '">+</button><span>' + i.qty + '</span><button type="button" data-tminus="' + i.id + '">−</button></span>' +
              '<b class="titem__sum">' + money(i.price * i.qty) + '</b>' +
              '</div>';
          }).join("")
        : '<p class="hint">لسه مفيش أصناف. دوّر فوق وضيف اللي الطلبوه.</p>') +

      '<div class="totalrow" style="margin-top:14px"><span>إجمالي الحساب</span><b>' + money(total) + " " + CUR + '</b></div>' +
      '<button class="btn btn--dark btn--sm" id="closeTab" type="button" style="margin-top:10px">حذف الحساب</button>';

    box.innerHTML = html;

    $("backTabs").addEventListener("click", function () {
      state.openTabId = null; state.tabQuery = ""; renderTabs();
    });

    var si = $("tabSearch");
    si.addEventListener("input", function () {
      state.tabQuery = si.value;
      paintResults(t.id);
    });
    paintResults(t.id);

    if (state.refocusSearch) {
      state.refocusSearch = false;
      si.focus();
      try { si.setSelectionRange(si.value.length, si.value.length); } catch (e) {}
    }

    box.querySelectorAll("[data-tplus]").forEach(function (b) {
      b.addEventListener("click", function () {
        var it = items.filter(function (x) { return String(x.id) === b.dataset.tplus; })[0];
        if (!it) return;
        api("tab_item_qty", { id: it.id, qty: it.qty + 1 }).then(function () { reloadTabs(); })
          .catch(function () { toast("مش عارف أعدّل"); });
      });
    });
    box.querySelectorAll("[data-tminus]").forEach(function (b) {
      b.addEventListener("click", function () {
        var it = items.filter(function (x) { return String(x.id) === b.dataset.tminus; })[0];
        if (!it) return;
        var call = it.qty > 1
          ? api("tab_item_qty", { id: it.id, qty: it.qty - 1 })
          : api("tab_item_del", { id: it.id });
        call.then(function () { reloadTabs(); }).catch(function () { toast("مش عارف أعدّل"); });
      });
    });

    $("closeTab").addEventListener("click", function () {
      if (!confirm("تحذف الحساب «" + t.label + "»؟ الإجمالي " + money(total) + " " + CUR)) return;
      api("tab_close", { tab_id: t.id }).then(function () {
        state.openTabId = null; state.tabQuery = "";
        loadDeletedTabs(function () { toast("الحساب اتحذف — تقدر ترجّعه من الحسابات المحذوفة"); });
      }).catch(function () { toast("مش عارف أحذفه"); });
    });
  }

  /* بيضيف سطر للحساب بالسعر المختار (لو الصنف ليه أكتر من سعر) */
  function addLine(tabId, item, price, done) {
    api("tabs").then(function (d) {
      var tab = ((d && d.tabs) || []).filter(function (t) { return t.id === tabId; })[0];
      /* لو الصنف موجود بنفس السعر بنزوّد كمية السطر نفسه، مش بنفتح سطر جديد */
      var same = ((tab && tab.items) || []).filter(function (x) {
        return x.name === item.name && Number(x.price) === Number(price);
      })[0];
      return same
        ? api("tab_item_qty", { id: same.id, qty: Math.min(99, Number(same.qty) + 1) })
        : api("tab_add", { tab_id: tabId, item_id: item.id, price: price, qty: 1 });
    }).then(function () {
      /* بعد ما نضيف: نقفل نتايج البحث ونفضّي الخانة، جاهز لبحث جديد */
      state.tabQuery = "";
      state.refocusSearch = true;
      reloadTabs(function () { if (done) done(); });
    }).catch(function () { toast("مش عارف أضيف"); });
  }

  function paintResults(tabId) {
    var box = $("tabResults");
    if (!box) return;
    var res = searchMenu(state.tabQuery);
    if (!state.tabQuery.trim()) { box.innerHTML = ""; return; }
    if (!res.length) { box.innerHTML = '<p class="hint">مفيش صنف بالاسم ده.</p>'; return; }

    box.innerHTML = res.map(function (r, idx) {
      var rows = priceRowsFor(r.item).filter(function (p) { return p.price != null && p.price !== ""; });
      if (!rows.length) rows = [{ label: "", price: r.item.price }];
      var multi = rows.length > 1;
      var right = multi
        ? '<span class="srow__sizes">' + rows.map(function (p, pi) {
            return '<button class="srow__size" type="button" data-row="' + idx + '" data-pi="' + pi + '">' +
              (p.label ? esc(p.label) + " · " : "") + money(p.price) + '</button>';
          }).join("") + '</span>'
        : '<span class="srow__price">' + money(rows[0].price) + '</span>';
      return '<div class="srow' + (multi ? " srow--multi" : "") + '" data-pick="' + idx + '">' +
        '<span class="srow__name">' + esc(r.item.name) + '<small>' + esc(r.cat) + '</small></span>' +
        right +
        (multi ? "" : '<button class="iconbtn" type="button" aria-label="ضيف">+</button>') +
        '</div>';
    }).join("");

    /* الأصناف اللي ليها أكتر من سعر: الكاشير بيختار الحجم الأول */
    box.querySelectorAll(".srow__size").forEach(function (b) {
      b.addEventListener("click", function (e) {
        if (e && e.stopPropagation) e.stopPropagation();
        if (b.dataset.busy) return;
        var r = res[Number(b.dataset.row)];
        if (!r) return;
        var rows = priceRowsFor(r.item).filter(function (p) { return p.price != null && p.price !== ""; });
        var p = rows[Number(b.dataset.pi)];
        if (!p) return;
        b.dataset.busy = "1";
        addLine(tabId, r.item, Number(p.price), function () {
          toast("اتضاف: " + r.item.name + (p.label ? " " + p.label : ""));
        });
      });
    });

    box.querySelectorAll(".srow:not(.srow--multi)").forEach(function (el) {
      el.addEventListener("click", function () {
        var r = res[Number(el.dataset.pick)];
        if (!r) return;
        if (el.dataset.busy) return;
        el.dataset.busy = "1";
        addLine(tabId, r.item, Number(r.item.price), function () { toast("اتضاف: " + r.item.name); });
      });
    });
  }

  /* ---------- أسعار الأصناف (أكتر من سعر لكل صنف) ---------- */
  function loadPrices(done) {
    sb.rpc("item_prices_list", { p_slug: CFG.slug }).then(function (res) {
      var d = (res && res.data) || {};
      state.prices = (d && d.prices) || {};
      if (done) done();
    }).catch(function () { if (done) done(); });
  }

  function labelFor(it, price) {
    var rows = state.prices[String(it.id)] || [];
    for (var li = 0; li < rows.length; li++) {
      if (Number(rows[li].price) === Number(price) && rows[li].label) return rows[li].label;
    }
    return "";
  }

  function labelForName(name, price) {
    var out = "";
    ((state.data && state.data.categories) || []).forEach(function (c) {
      (c.items || []).forEach(function (it) {
        if (!out && it.name === name) out = labelFor(it, price);
      });
    });
    return out;
  }

  function priceRowsFor(it) {
    var rows = it && state.prices[String(it.id)];
    if (rows && rows.length) return rows;
    if (!it) return [{ label: "", price: "" }];
    var out = [{ label: "", price: it.price }];
    if (it.price2 != null) out.push({ label: "", price: it.price2 });
    return out;
  }

  function priceRowHtml(row) {
    return '<div class="prow">' +
      '<input class="prow__label" type="text" placeholder="الاسم (صغير، كبير…)" value="' + esc(row.label || "") + '" />' +
      '<input class="prow__price" type="number" inputmode="decimal" placeholder="السعر" value="' + (row.price == null ? "" : esc(row.price)) + '" />' +
      '</div>';
  }

  /* ---------- صور الأصناف ---------- */
  function loadBanner() {
    return sb.rpc("banner_get", { p_slug: CFG.slug }).then(function (res) {
      var d = (res && res.data) || {};
      state.bannerUrl = (d && d.ok && d.has && d.data)
        ? "data:" + (d.mime || "image/jpeg") + ";base64," + d.data
        : null;
    }).catch(function () { state.bannerUrl = null; });
  }

  function loadPhotos(done) {
    sb.rpc("photos_list", { p_slug: CFG.slug }).then(function (res) {
      var d = (res && res.data) || {};
      state.photos = {};
      ((d && d.ids) || []).forEach(function (id) { state.photos[String(id)] = 1; });
      state.photosLoaded = true;
      if (done) done();
    }).catch(function () { state.photosLoaded = true; if (done) done(); });
  }

  /* بنصغّر الصورة في الموبايل قبل الرفع: أقصى عرض ٨٠٠ بكسل و JPEG */
  function shrinkImage(file, cb, maxSide) {
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      try {
        var max = maxSide || 800;
        var w = img.naturalWidth || 800, h = img.naturalHeight || 800;
        var sc = Math.min(1, max / Math.max(w, h));
        var cv = document.createElement("canvas");
        cv.width = Math.max(1, Math.round(w * sc));
        cv.height = Math.max(1, Math.round(h * sc));
        var cx = cv.getContext("2d");
        cx.fillStyle = "#fff";
        cx.fillRect(0, 0, cv.width, cv.height);
        cx.drawImage(img, 0, 0, cv.width, cv.height);
        var q = 0.72, data = cv.toDataURL("image/jpeg", q);
        while (data.length > 620000 && q > 0.36) {
          q -= 0.1;
          data = cv.toDataURL("image/jpeg", q);
        }
        URL.revokeObjectURL(url);
        cb(data.length > 620000 ? null : data);
      } catch (e) {
        URL.revokeObjectURL(url);
        cb(null);
      }
    };
    img.onerror = function () { URL.revokeObjectURL(url); cb(null); };
    img.src = url;
  }

  /* بيقرا الصورة زي ما هي لو حجمها مناسب، ولو كبيرة بيصغّرها */
  function pickPhoto(file, cb) {
    try {
      var fr = new FileReader();
      fr.onload = function () {
        var dataUrl = String(fr.result || "");
        if (dataUrl && dataUrl.length <= 600000) { cb(dataUrl); return; }
        shrinkImage(file, cb);
      };
      fr.onerror = function () { cb(null); };
      fr.readAsDataURL(file);
    } catch (e) { cb(null); }
  }

  /* ============================================================
     محرّر قص الصور: بعد ما تختار صورة (بانر أو صنف) بنوريك إطار
     بشكل المكان اللي هتظهر فيه — تقدر تقرّبها وتسحبها وتحفظها.
     ============================================================ */
  var crop = null;
  var cropBound = false;

  function openCropper(file, opts, done) {
    if (!file) return;
    opts = opts || {};
    var fr = new FileReader();
    fr.onload = function () {
      var img = new Image();
      img.onload = function () {
        if (!img.naturalWidth || !img.naturalHeight) { cropFallback(file, opts, done); return; }
        cropStart(img, opts, done);
      };
      img.onerror = function () { cropFallback(file, opts, done); };
      img.src = String(fr.result || "");
    };
    fr.onerror = function () { cropFallback(file, opts, done); };
    fr.readAsDataURL(file);
  }

  /* لو المتصفح مش قادر يفتح الصورة، نرجع للطريقة القديمة (تصغير وبس) */
  function cropFallback(file, opts, done) {
    var cb = function (dataUrl) {
      if (!dataUrl) { toast("الصورة كبيرة أوي، جرّب صورة أصغر"); return; }
      done(dataUrl);
    };
    if (opts.kind === "banner") shrinkImage(file, cb, 1400);
    else pickPhoto(file, cb);
  }

  function cropStart(img, opts, done) {
    var ar = opts.aspect || 1;
    var stage = $("cropStage");
    var frame = $("cropFrame");
    var canvas = $("cropCanvas");

    /* لازم المودال يكون ظاهر الأول عشان نقدر نقيس عرضه */
    $("cropTitle").textContent = opts.title || "ظبط الصورة";
    $("cropRange").value = "100";
    $("cropModal").hidden = false;
    document.body.style.overflow = "hidden";

    var maxW = Math.max(180, stage.clientWidth - 8);
    var maxH = Math.max(140, Math.min(window.innerHeight * 0.42, 400));
    var w = Math.min(maxW, maxH * ar);
    var h = w / ar;
    frame.style.width = Math.round(w) + "px";
    frame.style.height = Math.round(h) + "px";

    var base = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    crop = {
      img: img,
      w: w,
      h: h,
      base: base,
      zoom: 1,
      x: (w - img.naturalWidth * base) / 2,
      y: (h - img.naturalHeight * base) / 2,
      outW: opts.outW || 1000,
      done: done,
      dpr: Math.min(window.devicePixelRatio || 1, 2.5)
    };
    crop.outH = Math.round(crop.outW / ar);

    canvas.width = Math.round(w * crop.dpr);
    canvas.height = Math.round(h * crop.dpr);
    canvas.style.width = Math.round(w) + "px";
    canvas.style.height = Math.round(h) + "px";

    $("cropRange").value = "100";
    cropDraw();
    if (!cropBound) { cropBind(); cropBound = true; }
  }

  function cropDraw() {
    if (!crop) return;
    var canvas = $("cropCanvas");
    var ctx = canvas.getContext("2d");
    ctx.setTransform(crop.dpr, 0, 0, crop.dpr, 0, 0);
    ctx.fillStyle = "#241811";
    ctx.fillRect(0, 0, crop.w, crop.h);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(
      crop.img,
      crop.x,
      crop.y,
      crop.img.naturalWidth * crop.base * crop.zoom,
      crop.img.naturalHeight * crop.base * crop.zoom
    );
  }

  function cropClamp() {
    if (!crop) return;
    var iw = crop.img.naturalWidth * crop.base * crop.zoom;
    var ih = crop.img.naturalHeight * crop.base * crop.zoom;
    crop.x = Math.min(0, Math.max(crop.w - iw, crop.x));
    crop.y = Math.min(0, Math.max(crop.h - ih, crop.y));
  }

  function cropZoom(z, cx, cy) {
    if (!crop) return;
    z = Math.min(4, Math.max(1, z));
    if (cx == null) { cx = crop.w / 2; cy = crop.h / 2; }
    var k = z / crop.zoom;
    crop.x = cx - (cx - crop.x) * k;
    crop.y = cy - (cy - crop.y) * k;
    crop.zoom = z;
    cropClamp();
    cropDraw();
    var r = $("cropRange");
    if (r) r.value = String(Math.round(z * 100));
  }

  function cropClose() {
    $("cropModal").hidden = true;
    document.body.style.overflow = "";
    crop = null;
  }

  /* بنطلع الصورة بنفس حجم الإطار اللي شافه بالظبط */
  function cropEncode() {
    var w = crop.outW, h = crop.outH, q = 0.86, url = "";
    for (var attempt = 0; attempt < 6; attempt++) {
      var cv = document.createElement("canvas");
      cv.width = w;
      cv.height = h;
      var ctx = cv.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      var sx = w / crop.w, sy = h / crop.h;
      ctx.drawImage(
        crop.img,
        crop.x * sx,
        crop.y * sy,
        crop.img.naturalWidth * crop.base * crop.zoom * sx,
        crop.img.naturalHeight * crop.base * crop.zoom * sy
      );
      url = cv.toDataURL("image/jpeg", q);
      if (url.length <= 600000) return url;
      if (q > 0.62) q = 0.62;
      else { w = Math.round(w * 0.75); h = Math.round(h * 0.75); }
    }
    return url;
  }

  function cropDist(a, b) {
    var dx = a.clientX - b.clientX, dy = a.clientY - b.clientY;
    return Math.sqrt(dx * dx + dy * dy) || 1;
  }

  function cropBind() {
    var canvas = $("cropCanvas");
    var drag = null, pinch = null;

    $("cropCancel").addEventListener("click", cropClose);
    $("cropModal").addEventListener("click", function (ev) {
      if (ev.target === $("cropModal")) cropClose();
    });
    $("cropReset").addEventListener("click", function () {
      if (!crop) return;
      crop.zoom = 1;
      crop.x = (crop.w - crop.img.naturalWidth * crop.base) / 2;
      crop.y = (crop.h - crop.img.naturalHeight * crop.base) / 2;
      cropClamp();
      cropDraw();
      $("cropRange").value = "100";
    });
    $("cropIn").addEventListener("click", function () { cropZoom((crop ? crop.zoom : 1) * 1.25); });
    $("cropOut").addEventListener("click", function () { cropZoom((crop ? crop.zoom : 1) / 1.25); });
    $("cropRange").addEventListener("input", function () {
      cropZoom(Number(this.value) / 100);
    });
    $("cropSave").addEventListener("click", function () {
      if (!crop) return;
      var dataUrl = cropEncode();
      var done = crop.done;
      cropClose();
      if (dataUrl.length > 620000) { toast("الصورة كبيرة أوي، جرّب صورة أصغر"); return; }
      done(dataUrl);
    });

    /* لمس: سحب بصبع، وتكبير بصبعين */
    canvas.addEventListener("touchstart", function (ev) {
      if (!crop) return;
      if (ev.touches.length === 1) {
        pinch = null;
        drag = { x: ev.touches[0].clientX, y: ev.touches[0].clientY, sx: crop.x, sy: crop.y };
      } else if (ev.touches.length === 2) {
        drag = null;
        pinch = { d: cropDist(ev.touches[0], ev.touches[1]), z: crop.zoom };
      }
      if (ev.cancelable) ev.preventDefault();
    }, { passive: false });

    canvas.addEventListener("touchmove", function (ev) {
      if (!crop) return;
      if (ev.touches.length === 2 && pinch) {
        cropZoom(pinch.z * (cropDist(ev.touches[0], ev.touches[1]) / pinch.d));
      } else if (drag && ev.touches.length === 1) {
        crop.x = drag.sx + (ev.touches[0].clientX - drag.x);
        crop.y = drag.sy + (ev.touches[0].clientY - drag.y);
        cropClamp();
        cropDraw();
      }
      if (ev.cancelable) ev.preventDefault();
    }, { passive: false });

    canvas.addEventListener("touchend", function (ev) {
      if (!ev.touches || !ev.touches.length) { drag = null; pinch = null; return; }
      if (ev.touches.length === 1 && crop) {
        pinch = null;
        drag = { x: ev.touches[0].clientX, y: ev.touches[0].clientY, sx: crop.x, sy: crop.y };
      }
    });

    /* ماوس للكمبيوتر */
    canvas.addEventListener("mousedown", function (ev) {
      if (!crop) return;
      drag = { x: ev.clientX, y: ev.clientY, sx: crop.x, sy: crop.y };
      ev.preventDefault();
    });
    window.addEventListener("mousemove", function (ev) {
      if (!drag || !crop) return;
      crop.x = drag.sx + (ev.clientX - drag.x);
      crop.y = drag.sy + (ev.clientY - drag.y);
      cropClamp();
      cropDraw();
    });
    window.addEventListener("mouseup", function () { drag = null; });
    canvas.addEventListener("wheel", function (ev) {
      if (!crop) return;
      ev.preventDefault();
      var r = canvas.getBoundingClientRect();
      cropZoom(crop.zoom * (ev.deltaY < 0 ? 1.12 : 0.89), ev.clientX - r.left, ev.clientY - r.top);
    }, { passive: false });
  }

  /* ---------- المنيو ---------- */
  function renderMenuTab() {
    var cats = (state.data.categories || []);
    var html = '<p class="hint">دوس على أي صنف تعدّل اسمه أو سعره أو تخفيه لو خلص. أي تعديل هنا بيظهر للعميل على طول.</p>';

    cats.forEach(function (cat) {
      html += '<div class="cathead"><h3>' + esc(cat.name) + '</h3>' +
        '<button class="btn btn--ghost btn--sm" data-add="' + cat.id + '" type="button" style="width:auto;padding:7px 12px">+ صنف</button></div>';

      /* فورم الصنف الجديد بيظهر تحت عنوان القسم على طول — مش آخر القسم */
      if (state.editor && state.editor.newFor === cat.id) html += editorHtml(null, cat.id);

      html += (cat.items || []).map(function (it) {
        if (state.editor && state.editor.id === it.id) return editorHtml(it, cat.id);
        return '<div class="mitem ' + (it.hidden ? "mitem--hidden" : "") + '">' +
          '<span class="mitem__name">' + esc(it.name) +
            (state.photos[String(it.id)] ? '<span class="mitem__cam" title="عندها صورة">📷</span>' : '') +
          '</span>' +
          '<span class="mitem__price">' + priceRowsFor(it).map(function (r) { return money(r.price); }).join(" / ") + '</span>' +
          '<button class="iconbtn" data-edit="' + it.id + '" type="button" aria-label="تعديل">✎</button>' +
          '<button class="iconbtn ' + (it.hidden ? "" : "iconbtn--danger") + '" data-hide="' + it.id + '" type="button" aria-label="إظهار/إخفاء">' +
          (it.hidden ? "◌" : "✓") + '</button>' +
          '</div>';
      }).join("");
    });

    var box = $("tab-menu");
    box.innerHTML = html;

    box.querySelectorAll("[data-edit]").forEach(function (b) {
      b.addEventListener("click", function () {
        state.pendingPhoto = null;
        state.editor = { id: Number(b.dataset.edit) };
        renderMenuTab();
      });
    });
    box.querySelectorAll("[data-add]").forEach(function (b) {
      b.addEventListener("click", function () {
        state.pendingPhoto = null;
        state.editor = { newFor: Number(b.dataset.add) };
        renderMenuTab();
      });
    });
    box.querySelectorAll("[data-hide]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = Number(b.dataset.hide);
        var item = findItem(id);
        if (!item) return;
        api("item_save", { id: id, hidden: !item.hidden }).then(function () {
          item.hidden = !item.hidden;
          renderMenuTab();
          toast(item.hidden ? "اتخبّى من المنيو" : "ظهر في المنيو");
        }).catch(function () { toast("مش عارف أعدّله"); });
      });
    });

    var form = box.querySelector("#itemForm");
    if (form) {
      bindEditor(form);
      /* نوديه للفورم ونركّز على الاسم، عشان مايظهرش بعيد برة الشاشة */
      try { form.scrollIntoView({ block: "center", behavior: "smooth" }); } catch (e) {}
      var nameInput = form.querySelector("#edName");
      if (nameInput) setTimeout(function () { try { nameInput.focus(); } catch (e) {} }, 260);
    }
  }

  function findItem(id) {
    var found = null;
    (state.data.categories || []).forEach(function (c) {
      (c.items || []).forEach(function (i) { if (Number(i.id) === Number(id)) found = i; });
    });
    return found;
  }

  var photoCache2 = {};
  function loadEditorPhoto(id) {
    if (!id) return;
    var key = String(id);
    var box = $("edPhotoPrev");
    if (!box) return;
    if (photoCache2[key]) { box.innerHTML = '<img src="' + photoCache2[key] + '" alt="" />'; return; }
    sb.rpc("item_photo", { p_slug: CFG.slug, p_item_id: Number(id) }).then(function (res) {
      var d = (res && res.data) || {};
      if (!d || !d.ok || !d.data) return;
      var url = "data:" + (d.mime || "image/jpeg") + ";base64," + d.data;
      photoCache2[key] = url;
      var b = $("edPhotoPrev");
      if (b) b.innerHTML = '<img src="' + url + '" alt="" />';
    }).catch(function () {});
  }

  function photoBlockHtml(it, isNew) {
    var id = isNew ? null : it.id;
    var pend = state.pendingPhoto || "";
    var has = isNew ? !!pend : !!state.photos[String(id)];
    var prev = pend
      ? '<img src="' + pend + '" alt="" />'
      : (has
          ? (photoCache2[String(id)] ? '<img src="' + photoCache2[String(id)] + '" alt="" />' : '<span class="photoedit__on">📷 في صورة محفوظة</span>')
          : '<span class="photoedit__off">مفيش صورة</span>');
    return '<div class="photoedit" id="edPhotoBox">' +
      '<div class="photoedit__prev" id="edPhotoPrev">' + prev + '</div>' +
      '<div class="row2">' +
        '<label class="btn btn--ghost btn--sm photoedit__pick">' +
          (has ? 'تغيير الصورة' : 'ضيف صورة') +
          '<input id="edPhoto" type="file" accept="image/*" hidden />' +
        '</label>' +
        (has ? '<button class="btn btn--ghost btn--sm" id="edPhotoDel" type="button" style="color:#a52a1e">شيل الصورة</button>' : '') +
      '</div>' +
      '</div>';
  }

  function findNewItemId(catId, name) {
    var best = null;
    (state.data.categories || []).forEach(function (c) {
      if (Number(c.id) !== Number(catId)) return;
      (c.items || []).forEach(function (i) {
        if (String(i.name || "").trim() === name && (best === null || Number(i.id) > best)) best = Number(i.id);
      });
    });
    return best;
  }

  function editorHtml(it, catId) {
    var isNew = !it;
    it = it || { name: "", price: "", price2: "" };
    return '<div class="editor" id="itemForm" data-cat="' + catId + '" data-id="' + (isNew ? "" : it.id) + '">' +
      '<div class="editor__title">' + (isNew ? "صنف جديد" : "تعديل الصنف") + '</div>' +
      '<label class="field"><span>الاسم</span><input id="edName" type="text" value="' + esc(it.name) + '" /></label>' +
      '<div class="prices"><div class="prices__head"><span>الأسعار</span><span class="muted">٣ أسعار بالكتير</span></div>' +
      '<div id="edPrices">' + priceRowsFor(it).map(priceRowHtml).join("") + '</div>' +
      '<button class="btn btn--ghost btn--sm" id="edAddPrice" type="button" style="margin-top:6px">+ سعر كمان</button>' +
      '</div>' +
      '<div class="row2">' +
      '<button class="btn btn--dark btn--sm" id="edSave" type="button">حفظ</button>' +
      '<button class="btn btn--ghost btn--sm" id="edCancel" type="button">إلغاء</button>' +
      '</div>' +
      photoBlockHtml(it, isNew) +
      (isNew ? "" : '<button class="btn btn--ghost btn--sm" id="edDelete" type="button" style="margin-top:8px;color:#a52a1e">حذف الصنف</button>') +
      '</div>';
  }

  function bindEditor(form) {
    var catId = Number(form.dataset.cat);
    var id = form.dataset.id ? Number(form.dataset.id) : null;

    form.querySelector("#edCancel").addEventListener("click", function () {
      state.editor = null; renderMenuTab();
    });

    var addPrice = form.querySelector("#edAddPrice");
    if (addPrice) {
      addPrice.addEventListener("click", function () {
        var box = form.querySelector("#edPrices");
        if (box.children.length >= 3) { toast("٣ أسعار بالكتير"); return; }
        var div = document.createElement("div");
        div.innerHTML = priceRowHtml({ label: "", price: "" });
        box.appendChild(div.firstChild);
      });
    }

    form.querySelector("#edSave").addEventListener("click", function () {
      var name = (form.querySelector("#edName").value || "").trim();
      if (!name) { toast("اكتب اسم الصنف"); return; }

      var rows = [];
      var bad = false;
      Array.prototype.forEach.call(form.querySelectorAll("#edPrices .prow"), function (r) {
        var lb = (r.querySelector(".prow__label").value || "").trim();
        var pr = (r.querySelector(".prow__price").value || "").trim();
        if (pr === "") return;
        if (isNaN(Number(pr))) { bad = true; return; }
        rows.push({ label: lb, price: Number(pr) });
      });
      if (bad) { toast("في سعر مش رقم"); return; }
      if (!rows.length) { toast("اكتب سعر واحد على الأقل"); return; }
      if (rows.length > 3) { toast("٣ أسعار بالكتير"); return; }

      var first = rows[0].price;
      var second = rows[1] ? rows[1].price : "";

      var save = id
        ? api("item_save", { id: id, name: name, price: first, price2: second })
            .then(function () {
              return rpcStrict("prices_set", {
                p_slug: CFG.slug, p_pass: state.pass, p_item_id: id, p_prices: rows
              });
            })
        : rpcStrict("item_add_full", {
            p_slug: CFG.slug, p_pass: state.pass, p_category_id: catId, p_name: name, p_prices: rows
          });

      save.then(function () {
        return api("bootstrap");
      }).then(function (d) {
        setData(d);
        return new Promise(function (r) { loadPrices(r); });
      }).then(function () {
        var pend = state.pendingPhoto;
        var newId = (!id && pend) ? findNewItemId(catId, name) : null;
        state.pendingPhoto = null;
        state.editor = null;
        renderMenuTab();
        toast(id ? "اتحفظ" : "الصنف اتضاف للمنيو");
        if (newId && pend) {
          sb.rpc("photo_save", {
            p_slug: CFG.slug, p_pass: state.pass, p_item_id: newId, p_mime: "image/jpeg", p_data: pend.split(",")[1]
          }).then(function (res) {
            var dd = (res && res.data) || {};
            if (!dd.ok) throw new Error("failed");
            state.photos[String(newId)] = 1;
            photoCache2[String(newId)] = pend;
            renderMenuTab();
            toast("الصورة اتحفظت");
          }).catch(function () { toast("الصنف اتحفظ، بس الصورة مش اتحفظت"); });
        }
      }).catch(function () { toast("مش عارف أحفظ"); });
    });

    function showPreview(dataUrl) {
      var prev = form.querySelector("#edPhotoPrev");
      if (prev) prev.innerHTML = '<img src="' + dataUrl + '" alt="" />';
    }

    function handlePhoto(dataUrl) {
      if (!dataUrl) { toast("الصورة كبيرة أوي، جرّب صورة أصغر"); return; }
      if (!id) {
        state.pendingPhoto = dataUrl;
        showPreview(dataUrl);
        toast("الصورة هتتحفظ مع الصنف");
        return;
      }
      var b64 = dataUrl.split(",")[1];
      sb.rpc("photo_save", {
        p_slug: CFG.slug, p_pass: state.pass, p_item_id: id, p_mime: "image/jpeg", p_data: b64
      }).then(function (res) {
        var d = (res && res.data) || {};
        if (!d.ok) throw new Error(d.error || "failed");
        state.photos[String(id)] = 1;
        photoCache2[String(id)] = dataUrl;
        showPreview(dataUrl);
        toast("الصورة اتحفظت");
        setTimeout(function () { renderMenuTab(); }, 500);
      }).catch(function () { toast("مش عارف أحفظ الصورة"); });
    }

    var pick = form.querySelector("#edPhoto");
    if (pick) {
      pick.addEventListener("change", function () {
        var f = pick.files && pick.files[0];
        if (!f) return;
        openCropper(f, { kind: "item", aspect: 1, outW: 800, title: "ظبط صورة الصنف" }, handlePhoto);
      });
    }

    var pdel = form.querySelector("#edPhotoDel");
    if (pdel) {
      pdel.addEventListener("click", function () {
        if (!id) {
          state.pendingPhoto = null;
          renderMenuTab();
          return;
        }
        sb.rpc("photo_del", { p_slug: CFG.slug, p_pass: state.pass, p_item_id: id }).then(function (res) {
          var d = (res && res.data) || {};
          if (!d.ok) throw new Error("failed");
          delete state.photos[String(id)];
          delete photoCache2[String(id)];
          toast("الصورة اتشالت");
          renderMenuTab();
        }).catch(function () { toast("مش عارف أشيل الصورة"); });
      });
    }

    if (id && state.photos[String(id)]) loadEditorPhoto(id);

    var del = form.querySelector("#edDelete");
    if (del) del.addEventListener("click", function () {
      if (!confirm("تحذف الصنف من المنيو نهائي؟")) return;
      api("item_delete", { id: id }).then(function () { return api("bootstrap"); })
        .then(function (d) { setData(d); state.editor = null; renderMenuTab(); toast("اتحذف"); })
        .catch(function () { toast("مش عارف أحذفه"); });
    });
  }

  /* ---------- الإعدادات ---------- */
  function renderSettings() {
    var c = (state.data && state.data.cafe) || {};
    var box = $("tab-settings");
    var paused = !!c.paused;
    var pmsg = c.pause_msg || "";
    box.innerHTML =
      '<div class="panel">' +
      '<h2>استقبال الطلبات</h2>' +
      '<p class="muted" style="margin-bottom:14px">لما توقفه، الزبون بيشوف رسالة إن الطلبات متوقفة ومش بيقدر يبعت طلب جديد. الطلبات اللي اتسجلت قبل كده بتفضل زي ما هي وتقدر تخلّصها عادي، واللوحة شغالة معاك زي ما هي.</p>' +
      '<div class="switchrow">' +
        '<div class="switchrow__txt">' +
          '<b>إيقاف استقبال الطلبات مؤقتاً</b>' +
          '<p class="muted" id="stPauseState">' +
            (paused
              ? 'الطلبات متوقفة دلوقتي — الزباين شايفين رسالة الإيقاف.'
              : 'الطلبات شغالة — الزباين بيطلبو عادي من الـQR.') +
          '</p>' +
        '</div>' +
        '<button class="switch' + (paused ? ' is-on' : '') + '" id="stPauseBtn" type="button" role="switch"' +
          ' aria-checked="' + (paused ? 'true' : 'false') + '" aria-label="إيقاف استقبال الطلبات مؤقتاً">' +
          '<span class="switch__dot" aria-hidden="true"></span>' +
        '</button>' +
      '</div>' +
      '<label class="field" style="margin-top:14px"><span>رسالة قصيرة للزبون (اختياري)</span>' +
        '<textarea id="stPauseMsg" maxlength="160" rows="2" placeholder="مثال: هنرجع نستقبل الطلبات الساعة ٦ الصبح، شكراً لصبركم">' + esc(pmsg) + '</textarea></label>' +
      '<button class="btn btn--ghost btn--sm" id="stPauseSave" type="button">حفظ الرسالة</button>' +
      '</div>' +

      '<div class="panel" style="margin-top:14px">' +
      '<h2>بيانات الكافيه</h2>' +
      '<p class="muted" style="margin-bottom:14px">الاسم ده هو اللي بيظهر للعميل في أول صفحة المنيو.</p>' +
      '<label class="field"><span>اسم الكافيه</span><input id="stName" type="text" value="' + esc(c.name || "") + '" /></label>' +
      '<label class="field"><span>سطر تحت الاسم</span><input id="stTag" type="text" value="' + esc(c.tagline || "") + '" /></label>' +
      '<label class="field"><span>رقم التليفون (اختياري)</span><input id="stPhone" type="tel" dir="ltr" value="' + esc(c.phone || "") + '" /></label>' +
      '<button class="btn btn--dark btn--sm" id="stSave" type="button">حفظ البيانات</button>' +
      '</div>' +

      '<div class="panel" style="margin-top:14px">' +
      '<h2>لينكات الكافيه</h2>' +
      '<p class="muted" style="margin-bottom:14px">بتظهر كأزرار صغيرة جنب اسم الكافيه في منيو العميل. سيب أي خانة فاضية ومش هتظهر.</p>' +
      '<label class="field"><span>فيسبوك (لينك الصفحة)</span><input id="stFb" type="url" dir="ltr" placeholder="https://facebook.com/…" /></label>' +
      '<label class="field"><span>إنستجرام (لينك الحساب)</span><input id="stIg" type="url" dir="ltr" placeholder="https://instagram.com/…" /></label>' +
      '<label class="field"><span>واتساب (رقم الموبايل)</span><input id="stWa" type="tel" dir="ltr" placeholder="01xxxxxxxxx" /></label>' +
      '<label class="field"><span>اللوكيشن (لينك خرائط جوجل أو العنوان)</span><input id="stMap" type="text" placeholder="لينك الماب أو اسم المكان" /></label>' +
      '<button class="btn btn--dark btn--sm" id="stLinksSave" type="button">حفظ اللينكات</button>' +
      '</div>' +

      '<div class="panel" style="margin-top:14px">' +
      '<h2>صورة البانر</h2>' +
      '<p class="muted" style="margin-bottom:12px">بتظهر أعلى المنيو فوق الأقسام. بعد ما تختار الصورة تقدر تقرّبها وتحرّكها، والإطار اللي هيظهر لك هو نفسه اللي هيشوفه العميل (عرض ٢ × ارتفاع ١).</p>' +
      '<div class="bannerprev" id="bannerPrev">' +
        (state.bannerUrl
          ? '<img src="' + state.bannerUrl + '" alt="" />'
          : '<span class="muted">مفيش صورة بانر دلوقتي</span>') +
      '</div>' +
      '<div class="row2" style="margin-top:10px">' +
        '<label class="btn btn--ghost btn--sm photoedit__pick">' +
          (state.bannerUrl ? 'تغيير البانر' : 'ارفع صورة بانر') +
          '<input id="bannerFile" type="file" accept="image/*" hidden />' +
        '</label>' +
        (state.bannerUrl ? '<button class="btn btn--ghost btn--sm" id="bannerDel" type="button" style="color:#a52a1e">امسح البانر</button>' : '') +
      '</div>' +
      '</div>' +

      '<div class="panel" style="margin-top:14px">' +
      '<h2>كلمة السر</h2>' +
      '<p class="muted" style="margin-bottom:14px">٨ حروف أو أرقام على الأقل. بتتحفظ مشفّرة، ومحدش يقدر يشوفها.</p>' +
      '<label class="field"><span>كلمة السر الحالية</span><input id="stPassOld" type="password" autocomplete="current-password" dir="ltr" /></label>' +
      '<label class="field"><span>كلمة السر الجديدة</span><input id="stPassNew" type="password" autocomplete="new-password" dir="ltr" /></label>' +
      '<label class="field"><span>تأكيد الجديدة</span><input id="stPassNew2" type="password" autocomplete="new-password" dir="ltr" /></label>' +
      '<button class="btn btn--ghost btn--sm" id="stPassSave" type="button">تغيير كلمة السر</button>' +
      '</div>' +

      '<p class="hint">لينك المنيو: <span dir="ltr">' + esc(location.origin + location.pathname.replace("manager.html", "")) + '</span></p>';

    $("stPauseBtn").addEventListener("click", function () {
      var msgEl = $("stPauseMsg");
      setPause(!isPaused(), msgEl ? msgEl.value.trim() : "");
    });

    $("stPauseSave").addEventListener("click", function () {
      var msgEl = $("stPauseMsg");
      setPause(isPaused(), msgEl ? msgEl.value.trim() : "");
    });

    $("stSave").addEventListener("click", function () {
      api("cafe_save", {
        name: $("stName").value.trim(),
        tagline: $("stTag").value.trim(),
        phone: $("stPhone").value.trim()
      }).then(function () {
        state.data.cafe = {
          name: $("stName").value.trim(),
          tagline: $("stTag").value.trim(),
          phone: $("stPhone").value.trim()
        };
        $("admCafe").textContent = state.data.cafe.name;
        toast("اتحفظ");
      }).catch(function () { toast("مش عارف أحفظ"); });
    });

    sb.rpc("manager_social", { p_slug: CFG.slug, p_pass: state.pass }).then(function (res) {
      var d = (res && res.data) || {};
      if (!d.ok) return;
      if ($("stFb")) $("stFb").value = d.fb || "";
      if ($("stIg")) $("stIg").value = d.ig || "";
      if ($("stWa")) $("stWa").value = d.wa || "";
      if ($("stMap")) $("stMap").value = d.map || "";
    }).catch(function () {});

    var lkSave = $("stLinksSave");
    if (lkSave) {
      lkSave.addEventListener("click", function () {
        lkSave.disabled = true;
        sb.rpc("manager_social", {
          p_slug: CFG.slug, p_pass: state.pass,
          p_payload: {
            fb: $("stFb").value.trim(),
            ig: $("stIg").value.trim(),
            wa: $("stWa").value.trim(),
            map: $("stMap").value.trim()
          }
        }).then(function (res) {
          var d = (res && res.data) || {};
          if (!d.ok) throw new Error(d.error || "failed");
          toast("اتحفظ");
        }).catch(function () { toast("مش عارف أحفظ"); })
          .then(function () { lkSave.disabled = false; });
      });
    }

    var bf = $("bannerFile");
    if (bf) {
      bf.addEventListener("change", function () {
        var f = bf.files && bf.files[0];
        if (!f) return;
        openCropper(f, { kind: "banner", aspect: 2, outW: 1400, title: "ظبط صورة البانر" }, function (dataUrl) {
          if (!dataUrl) { toast("الصورة كبيرة أوي، جرّب صورة أصغر"); return; }
          var b64 = dataUrl.split(",")[1];
          sb.rpc("banner_save", { p_slug: CFG.slug, p_pass: state.pass, p_mime: "image/jpeg", p_data: b64 })
            .then(function (res) {
              var d = (res && res.data) || {};
              if (!d.ok) throw new Error(d.error || "failed");
              return loadBanner();
            }).then(function () {
              renderTab();
              toast("البانر اتحفظ");
            }).catch(function () { toast("مش عارف أحفظ البانر"); });
        });
      });
    }
    var bd = $("bannerDel");
    if (bd) {
      bd.addEventListener("click", function () {
        sb.rpc("banner_del", { p_slug: CFG.slug, p_pass: state.pass }).then(function (res) {
          var d = (res && res.data) || {};
          if (!d.ok) throw new Error(d.error || "failed");
          return loadBanner();
        }).then(function () {
          renderTab();
          toast("البانر اتمسح");
        }).catch(function () { toast("مش عارف أمسحه"); });
      });
    }

    $("stPassSave").addEventListener("click", function () {
      var oldp = ($("stPassOld").value || "");
      var p1 = ($("stPassNew").value || "");
      var p2 = ($("stPassNew2").value || "");
      if (p1.length < 8) { toast("٨ حروف أو أرقام على الأقل"); return; }
      if (p1 !== p2) { toast("الكلمتين مش زي بعض"); return; }
      sb.rpc("owner_set_pass", { p_slug: CFG.slug, p_old: oldp, p_new: p1 }).then(function (res) {
        if (res.error) throw res.error;
        var d = res.data || {};
        if (!d.ok) throw new Error(d.error || "failed");
        state.pass = p1;
        try { sessionStorage.setItem(PASS_KEY, p1); } catch (e) {}
        $("stPassOld").value = ""; $("stPassNew").value = ""; $("stPassNew2").value = "";
        toast("كلمة السر اتغيرت");
      }).catch(function () { toast("مش عارف أغيّرها"); });
    });
  }

  /* ---------- الحاسبة ---------- */
  function calcFmt(v) {
    if (v == null || !isFinite(v)) return "خطأ";
    var r = Math.round(v * 1e10) / 1e10;
    var s = String(r);
    if (s.indexOf("e") >= 0) return s;
    var neg = s.charAt(0) === "-";
    if (neg) s = s.slice(1);
    var parts = s.split(".");
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return (neg ? "-" : "") + parts.join(".");
  }
  function calcShow(raw) {
    var str = String(raw == null ? "0" : raw);
    var neg = str.charAt(0) === "-";
    if (neg) str = str.slice(1);
    var dot = str.indexOf(".");
    var ip = dot >= 0 ? str.slice(0, dot) : str;
    var fp = dot >= 0 ? str.slice(dot) : "";
    ip = ip.replace(/^0+(?=\d)/, "");
    if (ip === "") ip = "0";
    ip = ip.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return (neg ? "-" : "") + ip + fp;
  }
  function calcApply(a, op, b) {
    if (op === "+") return a + b;
    if (op === "−") return a - b;
    if (op === "×") return a * b;
    if (op === "÷") return b === 0 ? NaN : a / b;
    return b;
  }
  function calcValue() {
    var c = state.calc;
    if (c.wait || c.eq) return c.acc == null ? 0 : c.acc;
    var v = parseFloat(c.cur);
    return isFinite(v) ? v : 0;
  }
  function calcFail() {
    var c = state.calc;
    c.error = true; c.acc = null; c.op = null; c.cur = "0";
    c.wait = false; c.eq = false; c.expr = "";
  }
  function calcDigit(d) {
    var c = state.calc;
    if (c.eq || c.wait) { c.cur = "0"; c.eq = false; c.wait = false; }
    if (c.cur.replace(/[-.]/g, "").length >= 12) return;
    if (c.cur === "0") c.cur = d;
    else c.cur += d;
  }
  function calcDot() {
    var c = state.calc;
    if (c.eq || c.wait) { c.cur = "0"; c.eq = false; c.wait = false; }
    if (c.cur.indexOf(".") < 0) c.cur = (c.cur === "" ? "0" : c.cur) + ".";
  }
  function calcOp(op) {
    var c = state.calc;
    if (c.op != null && !c.wait) {
      var r = calcApply(c.acc, c.op, calcValue());
      if (!isFinite(r)) { calcFail(); paintCalc(); return; }
      c.acc = Math.round(r * 1e10) / 1e10;
    } else if (c.acc == null || c.eq) {
      c.acc = calcValue();
    }
    c.op = op;
    c.wait = true;
    c.eq = false;
    c.cur = "0";
    c.expr = calcFmt(c.acc) + " " + op;
  }
  function calcEq() {
    var c = state.calc;
    if (c.op == null) { c.expr = ""; c.eq = true; paintCalc(); return; }
    var b = calcValue();
    var r = calcApply(c.acc, c.op, b);
    if (!isFinite(r)) { calcFail(); paintCalc(); return; }
    c.expr = calcFmt(c.acc) + " " + c.op + " " + calcFmt(b) + " =";
    c.acc = Math.round(r * 1e10) / 1e10;
    c.cur = String(c.acc);
    c.op = null;
    c.wait = false;
    c.eq = true;
  }
  function calcBack() {
    var c = state.calc;
    if (c.eq || c.wait) { c.cur = "0"; c.eq = false; c.wait = false; return; }
    c.cur = c.cur.length > 1 ? c.cur.slice(0, -1) : "0";
    if (c.cur === "-" || c.cur === "") c.cur = "0";
  }
  function calcClear() {
    state.calc = { cur: "0", acc: null, op: null, wait: false, eq: false, expr: "", error: false };
  }
  function calcPress(k) {
    var c = state.calc;
    if (c.error && k !== "c") {
      if (k === "back") { calcClear(); paintCalc(); return; }
      calcClear();
    }
    if (k === "c") calcClear();
    else if (k === "back") calcBack();
    else if (k === ".") calcDot();
    else if (k === "+" || k === "−" || k === "×" || k === "÷") calcOp(k);
    else if (k === "=") calcEq();
    else if (/^[0-9]$/.test(k)) calcDigit(k);
    paintCalc(true);
  }
  var calcPainted = "0";

  /* الكيبورد بيشتغل في الحاسبة من غير ما تدوس على الشاشة.
     بنقبل e.key وe.code مع بعض عشان لوحة المفاتيح العربي أو الأرقام الهندية ما تكسرش حاجة */
  function calcNormDigit(k) {
    if (!k) return "";
    if (k.length === 1) {
      var i = "\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669".indexOf(k);
      if (i >= 0) return String(i);
      var j = "\u06F0\u06F1\u06F2\u06F3\u06F4\u06F5\u06F6\u06F7\u06F8\u06F9".indexOf(k);
      if (j >= 0) return String(j);
    }
    return k;
  }
  function calcFromCode(code) {
    if (!code) return "";
    var m = /^Digit([0-9])$/.exec(code) || /^Numpad([0-9])$/.exec(code);
    if (m) return m[1];
    if (code === "NumpadAdd") return "+";
    if (code === "NumpadSubtract") return "-";
    if (code === "NumpadMultiply") return "*";
    if (code === "NumpadDivide") return "/";
    if (code === "NumpadDecimal") return ".";
    if (code === "NumpadEnter") return "Enter";
    return "";
  }
  function calcHandleKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    var k = calcNormDigit(e.key);
    var known = /^[0-9]$/.test(k) || /^[+\-*\/.,%]$/.test(k) || k === "=" || k === "x" || k === "X" ||
      k === "Enter" || k === "Backspace" || k === "Delete" || k === "Escape" || k === "c" || k === "C";
    if (!known) {
      var c2 = calcFromCode(e.code);
      if (c2) k = c2;
    }
    if (!k) return false;
    if (k === "Enter" || k === "=") { e.preventDefault(); calcPress("="); return true; }
    if (k === "Backspace" || k === "Delete") { e.preventDefault(); calcPress("back"); return true; }
    if (k === "Escape" || k === "c" || k === "C") { e.preventDefault(); calcClear(); paintCalc(true); return true; }
    if (k === "%") { e.preventDefault(); calcPercent(); paintCalc(true); return true; }
    if (k === "*" || k === "x" || k === "X") { e.preventDefault(); calcPress("\u00d7"); return true; }
    if (k === "/") { e.preventDefault(); calcPress("\u00f7"); return true; }
    if (k === "-") { e.preventDefault(); calcPress("\u2212"); return true; }
    if (k === "+") { e.preventDefault(); calcPress("+"); return true; }
    if (k === "." || k === ",") { e.preventDefault(); calcPress("."); return true; }
    if (/^[0-9]$/.test(k)) { e.preventDefault(); calcPress(k); return true; }
    return false;
  }
  function onCalcDocKey(e) {
    if (state.tab !== "calc") return;
    var t = e.target;
    if (t && t.id === "calcInput") return;
    if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || "")) return;
    if (t && t.isContentEditable) return;
    calcHandleKey(e);
  }
  document.addEventListener("keydown", onCalcDocKey, true);

  function calcPercent() {
    var c = state.calc;
    if (c.error) { calcClear(); }
    var v = calcValue();
    c.cur = String(Math.round((v / 100) * 1e10) / 1e10);
    c.wait = false;
    c.eq = false;
    paintCalc();
  }
  function calcFeed(ch) {
    if (!ch) return;
    if (ch === "*" || ch === "x" || ch === "X") { calcPress("×"); return; }
    if (ch === "/") { calcPress("÷"); return; }
    if (ch === "-" || ch === "−") { calcPress("−"); return; }
    if (ch === "%") { calcPercent(); return; }
    if (/^[0-9.]$/.test(ch)) { calcPress(ch); return; }
    if (ch === "+") { calcPress("+"); return; }
    if (ch === "=") { calcPress("="); }
  }
  /* الأرقام بتيجي من الـ input نفسه (موبايل) أو من الكيبورد (كمبيوتر) */
  function calcSanitize(raw) {
    var s = String(raw == null ? "" : raw);
    s = s.replace(/[\u0660-\u0669]/g, function (d) { return String("\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669".indexOf(d)); });
    s = s.replace(/[\u06F0-\u06F9]/g, function (d) { return String("\u06F0\u06F1\u06F2\u06F3\u06F4\u06F5\u06F6\u06F7\u06F8\u06F9".indexOf(d)); });
    s = s.replace(/[^0-9.\-]/g, "");
    var neg = s.charAt(0) === "-";
    s = s.replace(/-/g, "");
    var dot = s.indexOf(".");
    if (dot >= 0) s = s.slice(0, dot + 1) + s.slice(dot + 1).replace(/\./g, "");
    s = s.replace(/^0+(?=\d)/, "");
    if (s === "") s = "0";
    if (s === ".") s = "0.";
    return (neg && s !== "0" ? "-" : "") + s;
  }
  function onCalcInput() {
    var inp = $("calcInput");
    if (!inp) return;
    var c = state.calc;
    var s = calcSanitize(inp.value);
    var fresh = c.eq || c.wait || c.error;
    c.error = false;
    c.eq = false;
    c.wait = false;
    if (fresh) c.expr = "";
    c.cur = s;
    /* بنكتب في الخانة بس لو اللي فيها مختلف، عشان ما نمسحش اللي بيكتبه */
    if (inp.value !== s) {
      inp.value = s;
      try { inp.setSelectionRange(s.length, s.length); } catch (e) {}
    }
    var ex = $("calcExpr");
    if (ex) ex.textContent = c.expr || "";
    inp.classList.remove("calc__val--err");
    calcPainted = s;
  }
  function paintCalc(force) {
    var c = state.calc;
    var inp = $("calcInput"), ex = $("calcExpr");
    if (!inp) return;
    var txt = c.error ? "خطأ" : (c.wait || c.eq ? calcFmt(c.acc == null ? 0 : c.acc) : calcShow(c.cur));
    calcPainted = txt;
    /* لو المستخدم بيكتب في الخانة نفسها ما نكتبش عليها؛ بس لو الزرار اللي اتضغط نكتب */
    var typing = document.activeElement === inp;
    if (force || !typing) { if (inp.value !== txt) inp.value = txt; }
    if (ex) ex.textContent = c.expr || "";
    inp.classList.toggle("calc__val--err", !!c.error);
    try { inp.setSelectionRange(txt.length, txt.length); } catch (e) {}
  }
  var CALC_KEYS = [
    ["c", "C", "fn"], ["back", "⌫", "fn"], ["÷", "÷", "op"], ["×", "×", "op"],
    ["7", "7", ""], ["8", "8", ""], ["9", "9", ""], ["−", "−", "op"],
    ["4", "4", ""], ["5", "5", ""], ["6", "6", ""], ["+", "+", "op"],
    ["1", "1", ""], ["2", "2", ""], ["3", "3", ""], ["=", "=", "eq"],
    ["0", "0", "wide"], [".", ".", ""]
  ];
  function renderCalc() {
    var box = $("tab-calc");
    if (!box) return;
    if (!box.dataset.built) {
      var keys = CALC_KEYS.map(function (k) {
        return '<button class="calc__k' + (k[2] ? " calc__k--" + k[2] : "") + '" data-k="' + k[0] + '" type="button">' + k[1] + '</button>';
      }).join("");
      box.innerHTML = '<div class="calc">' +
        '<div class="calc__screen">' +
          '<div class="calc__expr" id="calcExpr"></div>' +
          '<input class="calc__val calc__input" id="calcInput" type="text" inputmode="decimal"' +
            ' enterkeyhint="done" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="0"' +
            ' aria-label="شاشة الحاسبة" />' +
        '</div>' +
        '<div class="calc__pad" id="calcPad">' + keys + '</div>' +
        '<p class="hint">حاسبة سريعة لجمع حساب الترابيزة. الحساب بالترتيب زي الآلة العادية. تقدر تكتب من الكيبورد كمان.</p>' +
        '</div>';
      box.dataset.built = "1";
      $("calcPad").addEventListener("click", function (e) {
        var b = e.target.closest("[data-k]");
        if (!b) return;
        calcPress(b.dataset.k);
        var ip = $("calcInput");
        if (ip) { try { ip.focus(); } catch (err) {} }
      });

      /* دوس في أي حتة في الحاسبة => الشاشة تاخد التركيز والكيبورد يفتح */
      var calcBox = box.querySelector(".calc");
      if (calcBox) {
        calcBox.addEventListener("click", function (e) {
          var ip = $("calcInput");
          if (!ip) return;
          if (e.target && e.target.closest && e.target.closest("#calcInput")) return;
          try { ip.focus(); } catch (err) {}
        });
      }

      var inp = $("calcInput");
      if (inp) {
        inp.addEventListener("input", onCalcInput);
        inp.addEventListener("keydown", function (e) { calcHandleKey(e); });
        inp.addEventListener("focus", function () {
          try { inp.setSelectionRange(inp.value.length, inp.value.length); } catch (e) {}
        });
        inp.addEventListener("blur", function () {
          setTimeout(function () {
            if (state.tab !== "calc") return;
            var a = document.activeElement;
            if (!a || a === document.body || a === document.documentElement) {
              try { inp.focus(); } catch (e) {}
            }
          }, 60);
        });
      }
    }
    paintCalc();
  }

  /* ---------- تشغيل ---------- */
  function boot() {
    $("loginBtn").addEventListener("click", login);
    $("passInput").addEventListener("keydown", function (e) { if (e.key === "Enter") login(); });
    $("suBtn").addEventListener("click", doSetup);
    $("logoutBtn").addEventListener("click", function () { logout(false); });
    $("alertOpen").addEventListener("click", openFirstUnacked);
    $("alertMute").addEventListener("click", ackAll);
    $("alertSound").addEventListener("click", function () {
      unlockAudio();
      chime();
      state.alert.soundBlocked = false;
      $("alertSound").hidden = true;
      refreshAlert();
    });
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && state.pass && state.data) poll();
    });
    // أول دوسة على الشاشة تفكّ الصوت (المتصفحات بتمنع الصوت من غير لمسة)
    document.addEventListener("click", function () {
      if (state.pass) unlockAudio();
    }, true);
    $("tabs").addEventListener("click", function (e) {
      var b = e.target.closest("[data-tab]");
      if (!b) return;
      state.tab = b.dataset.tab;
      state.editor = null;
      renderTab();
    });

    var saved = null;
    try { saved = sessionStorage.getItem(PASS_KEY); } catch (e) {}
    if (saved) {
      state.pass = saved;
      api("bootstrap").then(function (d) {
        setData(d);
        showApp();
        loadDeletedTabs();
      }).catch(function () { logout(true); });
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
