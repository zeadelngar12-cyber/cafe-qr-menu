/* ============================================================
   لوحة المدير: الطلبات + تعديل المنيو + الإعدادات
   ============================================================ */
(function () {
  "use strict";

  var CFG = window.CAFE_CONFIG;
  var sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey);
  var $ = function (id) { return document.getElementById(id); };
  var CUR = CFG.currency || "ج";
  var PIN_KEY = "pin_" + CFG.slug;

  var state = { pin: null, data: null, tab: "orders", onlyNew: false, editor: null, timer: null };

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

  function api(action, payload) {
    return sb.rpc("manager_api", {
      p_slug: CFG.slug,
      p_pin: state.pin,
      p_action: action,
      p_payload: payload || {}
    }).then(function (res) {
      if (res.error) throw res.error;
      var d = res.data || {};
      if (d.ok === false) {
        if (d.error === "auth") { logout(true); }
        throw new Error(d.error || "failed");
      }
      return d;
    });
  }

  /* ---------- الدخول ---------- */
  function login() {
    var pin = ($("pinInput").value || "").trim();
    if (!pin) { $("loginErr").textContent = "اكتب الرقم السري."; return; }
    $("loginBtn").disabled = true;
    $("loginBtn").textContent = "بيدخل…";
    state.pin = pin;
    api("bootstrap").then(function (d) {
      state.data = d;
      try { localStorage.setItem(PIN_KEY, pin); } catch (e) {}
      $("loginErr").textContent = "";
      showApp();
    }).catch(function () {
      state.pin = null;
      $("loginErr").textContent = "الرقم السري غلط. جرّب تاني.";
    }).then(function () {
      $("loginBtn").disabled = false;
      $("loginBtn").textContent = "دخول";
    });
  }

  function logout(silent) {
    try { localStorage.removeItem(PIN_KEY); } catch (e) {}
    state.pin = null; state.data = null;
    if (state.timer) { clearInterval(state.timer); state.timer = null; }
    $("appView").hidden = true;
    $("loginView").hidden = false;
    $("logoutBtn").hidden = true;
    if (!silent) toast("خرجت");
  }

  function showApp() {
    $("loginView").hidden = true;
    $("appView").hidden = false;
    $("logoutBtn").hidden = false;
    if (state.data && state.data.cafe && state.data.cafe.name) {
      $("admCafe").textContent = state.data.cafe.name;
      document.title = "لوحة " + state.data.cafe.name;
    }
    renderTab();
    if (state.timer) clearInterval(state.timer);
    state.timer = setInterval(refreshOrders, 15000);
  }

  /* ---------- تابات ---------- */
  function renderTab() {
    ["orders", "menu", "settings"].forEach(function (t) {
      $("tab-" + t).hidden = state.tab !== t;
    });
    document.querySelectorAll("#tabs .tab").forEach(function (b) {
      b.classList.toggle("is-on", b.dataset.tab === state.tab);
    });
    if (state.tab === "orders") renderOrders();
    if (state.tab === "menu") renderMenuTab();
    if (state.tab === "settings") renderSettings();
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

    if (state.onlyNew) orders = orders.filter(function (o) { return o.status === "new"; });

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

  function groupHtml(title, list, kind) {
    var h = '<div class="grouphead"><h2>' + title + '</h2><span class="pill">' + list.length + '</span><div class="line"></div></div>';
    if (!list.length) return h + '<p class="hint">مفيش طلبات هنا دلوقتي.</p>';
    return h + list.map(function (o) { return cardHtml(o, kind); }).join("");
  }

  function cardHtml(o, kind) {
    var items = (o.items || []).map(function (it) {
      return '<div class="ocard__item"><span>' + esc(it.name) + ' × ' + it.qty + '</span><b>' + money(it.price * it.qty) + " " + CUR + '</b></div>';
    }).join("");

    var where = o.mode === "inside"
      ? "ترابيزة: " + esc(o.table_label || "—")
      : "عنوان: " + esc(o.address || "—");

    return '<article class="ocard ' + (o.status === "done" ? "ocard--done" : "") + '" data-id="' + esc(o.id) + '">' +
      '<div class="ocard__top">' +
      '<span class="badge badge--' + kind + '">' + (kind === "in" ? "جوه" : "بره") + '</span>' +
      (o.status === "new" ? '<span class="badge badge--new">جديد</span>' : "") +
      '<span class="ocard__name">' + esc(o.customer_name) + '</span>' +
      '<span class="ocard__time">' + timeLabel(o.created_at) + '</span>' +
      '</div>' +
      '<div class="ocard__where">' + where + '</div>' +
      '<div class="ocard__items">' + items + '</div>' +
      (o.note ? '<div class="ocard__note">📝 ' + esc(o.note) + '</div>' : "") +
      '<div class="ocard__foot">' +
      '<span class="ocard__total">' + money(o.total) + " " + CUR + '</span>' +
      (o.status === "new"
        ? '<button class="btn btn--dark btn--sm" data-done="' + esc(o.id) + '" type="button" style="width:auto;padding:9px 16px">تم</button>'
        : '<button class="btn btn--ghost btn--sm" data-undo="' + esc(o.id) + '" type="button" style="width:auto;padding:9px 16px">رجّع</button>') +
      '<button class="iconbtn iconbtn--danger" data-del="' + esc(o.id) + '" type="button" aria-label="حذف">✕</button>' +
      '</div></article>';
  }

  function bindOrderButtons(box) {
    box.querySelectorAll("[data-done]").forEach(function (b) {
      b.addEventListener("click", function () { setStatus(b.dataset.done, "done"); });
    });
    box.querySelectorAll("[data-undo]").forEach(function (b) {
      b.addEventListener("click", function () { setStatus(b.dataset.undo, "new"); });
    });
    box.querySelectorAll("[data-del]").forEach(function (b) {
      b.addEventListener("click", function () {
        if (!confirm("تحذف الطلب ده؟")) return;
        api("order_delete", { id: b.dataset.del }).then(function () {
          state.data.orders = state.data.orders.filter(function (o) { return o.id !== b.dataset.del; });
          renderOrders(); toast("اتحذف");
        }).catch(function () { toast("مش عارف أحذفه"); });
      });
    });
  }

  function setStatus(id, status) {
    api("order_status", { id: id, status: status }).then(function () {
      (state.data.orders || []).forEach(function (o) { if (o.id === id) o.status = status; });
      renderOrders();
    }).catch(function () { toast("مش عارف أحدّث الطلب"); });
  }

  function refreshOrders() {
    if (!state.pin || document.hidden) return;
    api("orders").then(function (d) {
      var before = (state.data.orders || []).filter(function (o) { return o.status === "new"; }).length;
      state.data.orders = d.orders || [];
      var after = state.data.orders.filter(function (o) { return o.status === "new"; }).length;
      if (state.tab === "orders") renderOrders();
      if (after > before) toast("طلب جديد وصل");
    }).catch(function () {});
  }

  /* ---------- المنيو ---------- */
  function renderMenuTab() {
    var cats = (state.data.categories || []);
    var html = '<p class="hint">دوس على أي صنف تعدّل اسمه أو سعره أو تخفيه لو خلص. أي تعديل هنا بيظهر للعميل على طول.</p>';

    cats.forEach(function (cat) {
      html += '<div class="cathead"><h3>' + esc(cat.name) + '</h3>' +
        '<button class="btn btn--ghost btn--sm" data-add="' + cat.id + '" type="button" style="width:auto;padding:7px 12px">+ صنف</button></div>';
      html += (cat.items || []).map(function (it) {
        if (state.editor && state.editor.id === it.id) return editorHtml(it, cat.id);
        return '<div class="mitem ' + (it.hidden ? "mitem--hidden" : "") + '">' +
          '<span class="mitem__name">' + esc(it.name) + '</span>' +
          '<span class="mitem__price">' + money(it.price) + (it.price2 != null ? " / " + money(it.price2) : "") + '</span>' +
          '<button class="iconbtn" data-edit="' + it.id + '" type="button" aria-label="تعديل">✎</button>' +
          '<button class="iconbtn ' + (it.hidden ? "" : "iconbtn--danger") + '" data-hide="' + it.id + '" type="button" aria-label="إظهار/إخفاء">' +
          (it.hidden ? "◌" : "✓") + '</button>' +
          '</div>';
      }).join("");
      if (state.editor && state.editor.newFor === cat.id) html += editorHtml(null, cat.id);
    });

    var box = $("tab-menu");
    box.innerHTML = html;

    box.querySelectorAll("[data-edit]").forEach(function (b) {
      b.addEventListener("click", function () {
        state.editor = { id: Number(b.dataset.edit) };
        renderMenuTab();
      });
    });
    box.querySelectorAll("[data-add]").forEach(function (b) {
      b.addEventListener("click", function () {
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
    if (form) bindEditor(form);
  }

  function findItem(id) {
    var found = null;
    (state.data.categories || []).forEach(function (c) {
      (c.items || []).forEach(function (i) { if (Number(i.id) === Number(id)) found = i; });
    });
    return found;
  }

  function editorHtml(it, catId) {
    var isNew = !it;
    it = it || { name: "", price: "", price2: "" };
    return '<div class="editor" id="itemForm" data-cat="' + catId + '" data-id="' + (isNew ? "" : it.id) + '">' +
      '<label class="field"><span>الاسم</span><input id="edName" type="text" value="' + esc(it.name) + '" /></label>' +
      '<div class="row2">' +
      '<label class="field"><span>السعر</span><input id="edPrice" type="number" inputmode="decimal" value="' + esc(it.price) + '" /></label>' +
      '<label class="field"><span>سعر تاني (اختياري)</span><input id="edPrice2" type="number" inputmode="decimal" value="' + (it.price2 == null ? "" : esc(it.price2)) + '" /></label>' +
      '</div>' +
      '<div class="row2">' +
      '<button class="btn btn--dark btn--sm" id="edSave" type="button">حفظ</button>' +
      '<button class="btn btn--ghost btn--sm" id="edCancel" type="button">إلغاء</button>' +
      '</div>' +
      (isNew ? "" : '<button class="btn btn--ghost btn--sm" id="edDelete" type="button" style="margin-top:8px;color:#a52a1e">حذف الصنف</button>') +
      '</div>';
  }

  function bindEditor(form) {
    var catId = Number(form.dataset.cat);
    var id = form.dataset.id ? Number(form.dataset.id) : null;

    form.querySelector("#edCancel").addEventListener("click", function () {
      state.editor = null; renderMenuTab();
    });

    form.querySelector("#edSave").addEventListener("click", function () {
      var name = (form.querySelector("#edName").value || "").trim();
      var price = (form.querySelector("#edPrice").value || "").trim();
      var price2 = (form.querySelector("#edPrice2").value || "").trim();
      if (!name) { toast("اكتب اسم الصنف"); return; }
      if (price === "" || isNaN(Number(price))) { toast("اكتب سعر صح"); return; }

      var payload = { name: name, price: Number(price), price2: price2 === "" ? "" : Number(price2) };
      var call = id
        ? api("item_save", Object.assign({ id: id }, payload))
        : api("item_add", Object.assign({ category_id: catId }, payload));

      call.then(function () {
        return api("bootstrap");
      }).then(function (d) {
        state.data = d;
        state.editor = null;
        renderMenuTab();
        toast("اتحفظ");
      }).catch(function () { toast("مش عارف أحفظ"); });
    });

    var del = form.querySelector("#edDelete");
    if (del) del.addEventListener("click", function () {
      if (!confirm("تحذف الصنف من المنيو نهائي؟")) return;
      api("item_delete", { id: id }).then(function () { return api("bootstrap"); })
        .then(function (d) { state.data = d; state.editor = null; renderMenuTab(); toast("اتحذف"); })
        .catch(function () { toast("مش عارف أحذفه"); });
    });
  }

  /* ---------- الإعدادات ---------- */
  function renderSettings() {
    var c = (state.data && state.data.cafe) || {};
    var box = $("tab-settings");
    box.innerHTML =
      '<div class="panel">' +
      '<h2>بيانات الكافيه</h2>' +
      '<p class="muted" style="margin-bottom:14px">الاسم ده هو اللي بيظهر للعميل في أول صفحة المنيو.</p>' +
      '<label class="field"><span>اسم الكافيه</span><input id="stName" type="text" value="' + esc(c.name || "") + '" /></label>' +
      '<label class="field"><span>سطر تحت الاسم</span><input id="stTag" type="text" value="' + esc(c.tagline || "") + '" /></label>' +
      '<label class="field"><span>رقم التليفون (اختياري)</span><input id="stPhone" type="tel" dir="ltr" value="' + esc(c.phone || "") + '" /></label>' +
      '<button class="btn btn--dark btn--sm" id="stSave" type="button">حفظ البيانات</button>' +
      '</div>' +

      '<div class="panel" style="margin-top:14px">' +
      '<h2>الرقم السري</h2>' +
      '<p class="muted" style="margin-bottom:14px">غيّره لأي رقم من ٤ أرقام أو أكتر.</p>' +
      '<label class="field"><span>الرقم السري الجديد</span><input id="stPin" type="password" inputmode="numeric" dir="ltr" /></label>' +
      '<button class="btn btn--ghost btn--sm" id="stPinSave" type="button">تغيير الرقم السري</button>' +
      '</div>' +

      '<p class="hint">لينك المنيو: <span dir="ltr">' + esc(location.origin + location.pathname.replace("manager.html", "")) + '</span></p>';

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

    $("stPinSave").addEventListener("click", function () {
      var pin = ($("stPin").value || "").trim();
      if (pin.length < 4) { toast("٤ أرقام على الأقل"); return; }
      api("pin_save", { pin: pin }).then(function () {
        state.pin = pin;
        try { localStorage.setItem(PIN_KEY, pin); } catch (e) {}
        $("stPin").value = "";
        toast("الرقم السري اتغيّر");
      }).catch(function () { toast("مش عارف أغيّره"); });
    });
  }

  /* ---------- تشغيل ---------- */
  function boot() {
    $("loginBtn").addEventListener("click", login);
    $("pinInput").addEventListener("keydown", function (e) { if (e.key === "Enter") login(); });
    $("logoutBtn").addEventListener("click", function () { logout(false); });
    $("tabs").addEventListener("click", function (e) {
      var b = e.target.closest("[data-tab]");
      if (!b) return;
      state.tab = b.dataset.tab;
      state.editor = null;
      renderTab();
    });

    var saved = null;
    try { saved = localStorage.getItem(PIN_KEY); } catch (e) {}
    if (saved) {
      state.pin = saved;
      api("bootstrap").then(function (d) {
        state.data = d;
        showApp();
      }).catch(function () { logout(true); });
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
