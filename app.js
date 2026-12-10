/* ============================================================
   منيو العميل: عرض الأصناف، السلة، وإرسال الأوردر
   ============================================================ */
(function () {
  "use strict";

  var CFG = window.CAFE_CONFIG;
  var sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey);
  var $ = function (id) { return document.getElementById(id); };
  var CUR = CFG.currency || "ج";
  var CART_KEY = "cart_" + CFG.slug;
  var ORDER_KEY = "order_" + CFG.slug;
  var ASK_KEY = "notif_asked_" + CFG.slug;

  var state = {
    categories: [],
    cart: {},          // "id:price" -> {id, name, price, qty}
    mode: "inside",
    controls: {},      // "id:price" -> element
    photoIds: null,    // أصناف عندها صور
    activeCat: null,   // القسم المفتوح دلوقتي
    paused: false,     // صاحب الكافيه وقّف استقبال الطلبات مؤقتاً؟
    pauseMsg: ""       // الرسالة اللي كتبها للعميل
  };

  var photoCache = {};

  /* ---------- أدوات ---------- */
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
    toast._t = setTimeout(function () { t.classList.remove("is-on"); }, 1600);
  }
  function saveCart() {
    try { localStorage.setItem(CART_KEY, JSON.stringify(state.cart)); } catch (e) {}
  }
  function loadCart() {
    try {
      var raw = localStorage.getItem(CART_KEY);
      if (raw) state.cart = JSON.parse(raw) || {};
    } catch (e) { state.cart = {}; }
  }
  function cartLines() { return Object.keys(state.cart).map(function (k) { return state.cart[k]; }); }
  function cartCount() { return cartLines().reduce(function (s, l) { return s + l.qty; }, 0); }
  function cartTotal() { return cartLines().reduce(function (s, l) { return s + l.price * l.qty; }, 0); }

  /* ---------- تحميل المنيو ---------- */
  /* ---------- بانر المنيو (بيغيّره صاحب الكافيه من اللوحة) ---------- */
  function loadBanner() {
    var wrap = $("bannerWrap"), img = $("bannerImg");
    if (!wrap || !img) return;
    sb.rpc("banner_get", { p_slug: CFG.slug }).then(function (res) {
      var d = (res && res.data) || {};
      if (d && d.ok && d.has && d.data) {
        img.src = "data:" + (d.mime || "image/jpeg") + ";base64," + d.data;
        wrap.hidden = false;
      } else {
        img.removeAttribute("src");
        wrap.hidden = true;
      }
    }).catch(function () { wrap.hidden = true; });
  }

  /* ---------- لينكات الكافيه (فيسبوك/إنستجرام/واتساب/لوكيشن) ---------- */
  var ICONS = {
    fb: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.5 3.5h-2.2A4.3 4.3 0 0 0 9 7.8v2.4H6.8v3.1H9v7.2h3.2v-7.2h2.4l.4-3.1h-2.8V8.1c0-.9.3-1.5 1.5-1.5h1.8z"/></svg>',
    ig: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="5"/><circle cx="12" cy="12" r="3.6"/><circle cx="16.7" cy="7.3" r="1"/></svg>',
    wa: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11.8a8 8 0 0 1-11.7 7.1L4 20l1.1-4.1A8 8 0 1 1 20 11.8z"/><path d="M9.3 8.6c.3 2.6 2.3 4.6 4.9 5.1"/></svg>',
    map: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s6.6-5.4 6.6-10.4A6.6 6.6 0 0 0 5.4 10.6C5.4 15.6 12 21 12 21z"/><circle cx="12" cy="10.4" r="2.4"/></svg>'
  };

  function waHref(v) {
    var d = String(v || "").replace(/[^0-9]/g, "");
    if (!d) return "";
    if (d.charAt(0) === "0") d = "20" + d.slice(1);
    else if (d.indexOf("00") === 0) d = d.slice(2);
    return "https://wa.me/" + d;
  }
  function mapHref(v) {
    var t = String(v || "").trim();
    if (!t) return "";
    if (/^https?:\/\//i.test(t)) return t;
    return "https://maps.google.com/?q=" + encodeURIComponent(t);
  }
  function withScheme(v) {
    var t = String(v || "").trim();
    if (!t) return "";
    if (/^https?:\/\//i.test(t)) return t;
    return "https://" + t.replace(/^\/+/, "");
  }

  function linkBtn(kind, href, label) {
    var a = document.createElement("a");
    a.className = "brand__link brand__link--" + kind;
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener";
    a.setAttribute("aria-label", label);
    a.title = label;
    a.innerHTML = ICONS[kind] || "";
    return a;
  }

  function loadLinks() {
    var brand = document.querySelector(".topbar .brand");
    var left = $("brandLinksA"), right = $("brandLinksB");
    if (!brand || !left || !right) return;
    sb.rpc("cafe_links", { p_slug: CFG.slug }).then(function (res) {
      var d = (res && res.data) || {};
      if (!d.ok) return;
      var a = [], b = [];
      if (d.fb) a.push(linkBtn("fb", withScheme(d.fb), "فيسبوك"));
      if (d.ig) a.push(linkBtn("ig", withScheme(d.ig), "إنستجرام"));
      var w = waHref(d.wa);
      if (w) b.push(linkBtn("wa", w, "واتساب"));
      var m = mapHref(d.map);
      if (m) b.push(linkBtn("map", m, "اللوكيشن"));
      if (!a.length && !b.length) return;
      a.forEach(function (el) { left.appendChild(el); });
      b.forEach(function (el) { right.appendChild(el); });
      brand.classList.add("has-links");
    }).catch(function () {});
  }

  function loadMenu() {
    return sb.rpc("menu_public", { p_slug: CFG.slug }).then(function (res) {
      if (res.error) throw res.error;
      var data = res.data;
      if (!data || !data.ok) throw new Error("not_found");
      state.categories = data.categories || [];
      if (data.cafe) {
        if (data.cafe.name) $("cafeName").textContent = data.cafe.name;
        if (data.cafe.tagline) $("cafeTag").textContent = data.cafe.tagline;
        document.title = data.cafe.name || "المنيو";
        if (CFG.brand && CFG.brand.mark) $("brandMark").textContent = CFG.brand.mark;
        state.paused = !!data.cafe.paused;
        state.pauseMsg = data.cafe.pause_msg || "";
        applyPaused(false);
      }
      try { localStorage.setItem("menu_" + CFG.slug, JSON.stringify(data)); } catch (e) {}
      return data;
    }).catch(function (err) {
      // لو الشبكة قطعت: استخدم آخر نسخة محفوظة
      try {
        var cached = localStorage.getItem("menu_" + CFG.slug);
        if (cached) {
          var d = JSON.parse(cached);
          state.categories = d.categories || [];
          if (d.cafe && d.cafe.name) $("cafeName").textContent = d.cafe.name;
          if (d.cafe) { state.paused = !!d.cafe.paused; state.pauseMsg = d.cafe.pause_msg || ""; }
          applyPaused(false);
          return d;
        }
      } catch (e) {}
      throw err;
    });
  }

  /* ---------- إيقاف استقبال الطلبات (بيتحكم فيه صاحب الكافيه) ---------- */
  function applyPaused(refresh) {
    var bar = $("pausedBar");
    if (!bar) return;
    if (state.paused) {
      $("pausedMsg").textContent = state.pauseMsg || "بنرجع نستقبل الطلبات في أقرب وقت. شكراً لصبرك.";
      bar.hidden = false;
      document.body.classList.add("is-paused");
    } else {
      bar.hidden = true;
      document.body.classList.remove("is-paused");
    }
    if (refresh && state.categories.length) renderMenu();
  }

  /* ---------- رسم المنيو ---------- */
  /* القسم اللي بيتعرض دلوقتي: اللي اختاره العميل، أو أول قسم فيه أصناف */
  function activeCategory() {
    var list = state.categories.filter(function (c) { return c.items && c.items.length; });
    if (!list.length) return null;
    var found = list.filter(function (c) { return String(c.id) === String(state.activeCat); })[0];
    return found || list[0];
  }

  function renderChips() {
    var chips = $("chips");
    chips.innerHTML = "";
    var active = activeCategory();
    state.categories.forEach(function (cat) {
      if (!cat.items || !cat.items.length) return;
      var on = active && String(cat.id) === String(active.id);
      var b = document.createElement("button");
      b.type = "button";
      b.className = "chip" + (on ? " is-on" : "");
      b.textContent = cat.name;
      b.dataset.target = "cat-" + cat.id;
      b.addEventListener("click", function () {
        if (on) return;
        state.activeCat = cat.id;
        renderMenu();
        var cur = document.querySelector(".chip.is-on");
        if (cur && cur.scrollIntoView) cur.scrollIntoView({ inline: "center", block: "nearest" });
      });
      chips.appendChild(b);
    });
  }

  function labelFor(item, price) {
    var ps = (item && item.prices) || [];
    for (var li = 0; li < ps.length; li++) {
      if (Number(ps[li].price) === Number(price) && ps[li].label) return ps[li].label;
    }
    return "";
  }

  /* مربع السعر: المقاس فوق والسعر تحت — مربع مش كبسولة */
  function priceTile(label, price) {
    var el = document.createElement("div");
    el.className = "price" + (label ? "" : " price--solo");
    el.setAttribute("aria-label", (label ? label + " " : "") + money(price) + " " + CUR);
    el.innerHTML = (label ? '<span class="price__size">' + esc(label) + '</span>' : '') +
      '<span class="price__val">' + money(price) + " " + CUR + '</span>';
    return el;
  }

  function control(key, item, price, label) {
    if (label === undefined || label === null) {
      var ps = (item && item.prices) || [];
      for (var pi = 0; pi < ps.length; pi++) {
        if (Number(ps[pi].price) === Number(price) && ps[pi].label) { label = ps[pi].label; break; }
      }
    }
    if (state.paused) {
      var off = priceTile(label, price);
      off.className = "price is-off" + (label ? "" : " price--solo");
      off.setAttribute("role", "button");
      off.setAttribute("tabindex", "0");
      off.addEventListener("click", function () { toast("الطلبات متوقفة مؤقتاً"); });
      state.controls[key] = off;
      return off;
    }
    var el = document.createElement("div");
    var line = state.cart[key];
    if (line && line.qty > 0) {
      el.className = "qty";
      el.innerHTML = '<button type="button" aria-label="زيادة">+</button><span>' + line.qty +
        '</span><button type="button" aria-label="تقليل">−</button>';
      var btns = el.querySelectorAll("button");
      btns[0].addEventListener("click", function () { add(item, price, +1); });
      btns[1].addEventListener("click", function () { add(item, price, -1); });
    } else {
      el = priceTile(label, price);
      el.setAttribute("role", "button");
      el.setAttribute("tabindex", "0");
      el.addEventListener("click", function () { add(item, price, +1); });
    }
    state.controls[key] = el;
    return el;
  }

  function priceList(it) {
    var ps = (it.prices && it.prices.length)
      ? it.prices
      : [{ label: null, price: it.price }].concat(it.price2 != null ? [{ label: null, price: it.price2 }] : []);
    return ps.filter(function (p) { return p.price != null && p.price !== ""; });
  }

  /* ورقة تفاصيل الصنف: الصورة + الأسعار بالمقاسات + الكمية + إرسال للسلة */
  function openItem(it) {
    state.controls = {};
    var key = String(it.id);
    var src = photoCache[key] || "";
    var html = '<div class="pd">' +
      '<img class="pd__img' + (src ? "" : " is-loading") + '" id="pdImg" alt=""' + (src ? ' src="' + src + '"' : "") + '>' +
      '<h2 class="pd__name" id="sheetTitle">' + esc(it.name) + '</h2>' +
      '<div class="pd__prices" id="pdPrices"></div>' +
      '<div class="pd__qty" id="pdQty">' +
        '<span class="pd__qtylabel">الكمية</span>' +
        '<button class="pd__step" type="button" id="pdMinus" aria-label="تقليل">−</button>' +
        '<span class="pd__qtyval" id="pdQtyVal">1</span>' +
        '<button class="pd__step" type="button" id="pdPlus" aria-label="زيادة">+</button>' +
      '</div>' +
      '<button class="btn btn--dark pd__send" id="pdSend" type="button">إرسال للسلة</button>' +
      '<button class="btn btn--ghost btn--sm pd__close" id="pdClose" type="button">رجوع للمنيو</button>' +
      '</div>';
    openSheet(html);

    var prices = priceList(it);
    var sel = -1, qty = 1, tiles = [];
    var box = $("pdPrices");

    function paint() {
      tiles.forEach(function (t, i) {
        t.classList.toggle("is-sel", i === sel);
        t.setAttribute("aria-pressed", i === sel ? "true" : "false");
      });
    }
    function needSize() {
      tiles.forEach(function (t) { t.classList.add("needs"); });
      setTimeout(function () { tiles.forEach(function (t) { t.classList.remove("needs"); }); }, 1200);
      toast("اختار المقاس الأول");
    }

    prices.forEach(function (p, i) {
      var el = priceTile(p.label, p.price);
      el.classList.add("pd__tile");
      el.setAttribute("role", "button");
      el.setAttribute("tabindex", "0");
      el.setAttribute("aria-pressed", "false");
      function pick() { sel = i; paint(); }
      el.addEventListener("click", pick);
      el.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); }
      });
      tiles.push(el);
      box.appendChild(el);
    });
    if (prices.length === 1) { sel = 0; paint(); }

    function setQty(n) {
      qty = Math.max(1, Math.min(99, n));
      $("pdQtyVal").textContent = qty;
    }
    $("pdMinus").addEventListener("click", function () { setQty(qty - 1); });
    $("pdPlus").addEventListener("click", function () { setQty(qty + 1); });

    $("pdSend").addEventListener("click", function () {
      if (state.paused) { toast("الطلبات متوقفة مؤقتاً"); return; }
      if (!prices.length) { toast("الصنف ده مفيش له سعر"); return; }
      if (sel < 0) {
        if (prices.length === 1) { sel = 0; paint(); }
        else { needSize(); return; }
      }
      add(it, Number(prices[sel].price), qty);
      closeSheet();
      toast("اتضاف للسلة");
    });

    $("pdClose").addEventListener("click", closeSheet);
    loadSheetPhoto(it.id, $("pdImg"));
  }

  function loadSheetPhoto(id, img) {
    var key = String(id);
    if (!img) return;
    if (photoCache[key]) {
      img.src = photoCache[key];
      img.classList.remove("is-loading");
      return;
    }
    sb.rpc("item_photo", { p_slug: CFG.slug, p_item_id: Number(id) }).then(function (res) {
      var d = (res && res.data) || {};
      if (!d || !d.ok || !d.data) throw new Error("none");
      var url = "data:" + (d.mime || "image/jpeg") + ";base64," + d.data;
      photoCache[key] = url;
      img.src = url;
      img.classList.remove("is-loading");
    }).catch(function () {
      if (img.parentNode) img.parentNode.removeChild(img);
    });
  }

  function renderMenu() {
    var wrap = $("menu");
    wrap.innerHTML = "";
    state.controls = {};

    var cat = activeCategory();
    if (!cat) {
      wrap.innerHTML = '<p style="text-align:center;color:#6d5b4c;padding:30px 0">المنيو فاضي دلوقتي.</p>';
      renderChips();
      return;
    }

    var sect = document.createElement("section");
    sect.className = "sect";
    sect.id = "cat-" + cat.id;

    var head = document.createElement("div");
    head.className = "sect__head";
    head.innerHTML = '<h2 class="sect__title">' + esc(cat.name) + '</h2>' +
      '<div class="sect__line"></div>';
    sect.appendChild(head);

    var list = document.createElement("div");
    list.className = "items";

    cat.items.forEach(function (it) {
      var row = document.createElement("div");
      row.className = "item";
      row.dataset.id = it.id;
      row.setAttribute("role", "button");
      row.setAttribute("tabindex", "0");

      var th = document.createElement("div");
      th.className = "item__thumb";
      row.appendChild(th);

      var nm = document.createElement("div");
      nm.className = "item__name";
      nm.textContent = it.name;
      row.appendChild(nm);

      row.addEventListener("click", function () { openItem(it); });
      row.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openItem(it); }
      });
      list.appendChild(row);
    });

    sect.appendChild(list);
    wrap.appendChild(sect);

    renderChips();
    syncControls();
    if (state.photoIds) markPhotos(); else loadPhotoIds();
  }

  /* ---------- صور الأصناف (بتتحمّل لما الصنف يبان في الشاشة) ---------- */
  function loadPhotoIds() {
    return sb.rpc("photos_list", { p_slug: CFG.slug }).then(function (res) {
      var d = (res && res.data) || {};
      state.photoIds = (d && d.ids) ? d.ids.map(String) : [];
      markPhotos();
    }).catch(function () { state.photoIds = []; });
  }

  function markPhotos() {
    if (!state.photoIds || !state.photoIds.length) return;
    var set = {};
    state.photoIds.forEach(function (id) { set[String(id)] = 1; });

    var io = ("IntersectionObserver" in window)
      ? new IntersectionObserver(function (entries) {
          entries.forEach(function (en) {
            if (en.isIntersecting) { io.unobserve(en.target); fetchPhoto(en.target); }
          });
        }, { rootMargin: "300px" })
      : null;

    Array.prototype.forEach.call(document.querySelectorAll(".item"), function (row) {
      var id = String(row.dataset.id);
      var th = row.querySelector(".item__thumb");
      if (!set[id] || !th || th.querySelector("img")) return;
      var img = document.createElement("img");
      img.className = "item__photo is-loading";
      img.alt = "";
      img.dataset.photoFor = id;
      th.appendChild(img);
      if (io) io.observe(img); else fetchPhoto(img);
    });
  }

  function fetchPhoto(img) {
    var id = img.dataset.photoFor;
    if (photoCache[id]) { img.src = photoCache[id]; img.classList.remove("is-loading"); return; }
    sb.rpc("item_photo", { p_slug: CFG.slug, p_item_id: Number(id) }).then(function (res) {
      var d = (res && res.data) || {};
      if (!d || !d.ok || !d.data) throw new Error("none");
      var url = "data:" + (d.mime || "image/jpeg") + ";base64," + d.data;
      photoCache[id] = url;
      img.src = url;
      img.classList.remove("is-loading");
    }).catch(function () {
      if (img.parentNode) img.parentNode.removeChild(img);
    });
  }

  function syncControls() {
    Object.keys(state.controls).forEach(function (k) {
      var old = state.controls[k];
      var parts = k.split(":");
      var id = Number(parts[0]);
      var price = Number(parts[1]);
      var item = null;
      state.categories.some(function (c) {
        return (c.items || []).some(function (i) { if (Number(i.id) === id) { item = i; return true; } return false; });
      });
      if (!item) return;
      var fresh = control(k, item, price);
      if (old && old.parentNode) old.parentNode.replaceChild(fresh, old);
    });
    renderCartBar();
  }

  /* ---------- السلة ---------- */
  function add(item, price, delta) {
    if (state.paused) { toast("الطلبات متوقفة مؤقتاً"); return; }
    var key = item.id + ":" + price;
    var line = state.cart[key];
    if (!line) {
      if (delta <= 0) return;
      var q0 = Math.max(1, Math.min(99, Math.round(Number(delta) || 1)));
      state.cart[key] = { id: Number(item.id), name: item.name, price: Number(price), qty: q0, label: labelFor(item, price) };
    } else {
      line.qty += delta;
      if (line.qty <= 0) delete state.cart[key];
    }
    saveCart();
    syncControls();
    var el = state.controls[key];
    if (el && el.closest) {
      var row = el.closest(".item");
      if (row && delta > 0) { row.classList.remove("is-pop"); void row.offsetWidth; row.classList.add("is-pop"); }
    }
  }

  function renderCartBar() {
    var n = cartCount();
    var bar = $("cartbar");
    if (n > 0 && !state.paused) {
      bar.hidden = false;
      $("cartCount").textContent = n;
      $("cartTotal").textContent = money(cartTotal());
    } else {
      bar.hidden = true;
    }
  }

  /* ---------- الشيت ---------- */
  function openSheet(html) {
    $("sheetBody").innerHTML = html;
    $("sheetwrap").hidden = false;
    document.body.style.overflow = "hidden";
  }
  function closeSheet() {
    $("sheetwrap").hidden = true;
    document.body.style.overflow = "";
  }

  function renderCart() {
    var lines = cartLines();
    var html = '<h2 id="sheetTitle">طلبك</h2><p class="sub">راجع الأصناف والكميات قبل ما تكمّل.</p>';
    lines.forEach(function (l, i) {
      html += '<div class="line">' +
        '<div class="line__name">' + esc(l.name) + (l.label ? ' <span style="font-size:12px;color:#8a7561">' + esc(l.label) + '</span>' : '') + '<small>' + money(l.price) + " " + CUR + ' × ' + l.qty + '</small></div>' +
        '<div class="qty"><button type="button" data-plus="' + i + '">+</button><span>' + l.qty +
        '</span><button type="button" data-minus="' + i + '">−</button></div>' +
        '<div class="line__sum">' + money(l.price * l.qty) + ' ' + CUR + '</div>' +
        '<button class="line__rm" type="button" data-rm="' + i + '" aria-label="حذف الصنف من السلة">✕</button>' +
        '</div>';
    });
    html += '<div class="totalrow"><span>الإجمالي</span><b>' + money(cartTotal()) + " " + CUR + '</b></div>';
    html += '<button class="btn btn--dark" id="toCheckout" type="button" style="margin-top:12px">كمّل الطلب</button>';
    html += '<button class="btn btn--ghost btn--sm" id="closeSheet" type="button" style="margin-top:8px">رجوع للمنيو</button>';
    openSheet(html);

    $("sheetBody").querySelectorAll("[data-plus]").forEach(function (b) {
      b.addEventListener("click", function () {
        var l = cartLines()[Number(b.dataset.plus)];
        add(l, l.price, +1); renderCart();
      });
    });
    $("sheetBody").querySelectorAll("[data-minus]").forEach(function (b) {
      b.addEventListener("click", function () {
        var l = cartLines()[Number(b.dataset.minus)];
        add(l, l.price, -1);
        if (cartCount() === 0) { closeSheet(); return; }
        renderCart();
      });
    });
    $("sheetBody").querySelectorAll("[data-rm]").forEach(function (b) {
      b.addEventListener("click", function () {
        var l = cartLines()[Number(b.dataset.rm)];
        if (!l) return;
        delete state.cart[l.id + ":" + l.price];
        saveCart();
        syncControls();
        renderCartBar();
        if (cartCount() === 0) { closeSheet(); return; }
        renderCart();
      });
    });
    $("closeSheet").addEventListener("click", closeSheet);
    $("toCheckout").addEventListener("click", renderCheckout);
  }

  function renderCheckout() {
    if (state.paused) { closeSheet(); applyPaused(true); toast("الطلبات متوقفة مؤقتاً"); return; }
    var html = '<h2 id="sheetTitle">بيانات الطلب</h2><p class="sub">إنت جوه الكافيه ولا الأوردر هيتبعت لك بره؟</p>' +
      '<div class="seg" id="seg">' +
      '<button type="button" data-mode="inside" class="' + (state.mode === "inside" ? "is-on" : "") + '">جوه المكان</button>' +
      '<button type="button" data-mode="outside" class="' + (state.mode === "outside" ? "is-on" : "") + '">بره المكان</button>' +
      '</div>' +
      '<label class="field"><span>اسمك</span><input id="fName" type="text" autocomplete="name" placeholder="عشان ننادي عليك" /></label>' +
      '<label class="field" id="wrapTable"><span>رقم الترابيزة أو اسم الترابيزة</span><input id="fTable" type="text" placeholder="مثال: ٧ أو ترابيزة الشباك" /></label>' +
      '<label class="field" id="wrapAddr" hidden><span>العنوان</span><textarea id="fAddr" placeholder="اكتب العنوان بالتفصيل"></textarea></label>' +
      '<label class="field" id="wrapPhone" hidden><span>رقم الموبايل</span><input id="fPhone" type="tel" inputmode="tel" dir="ltr" autocomplete="tel" placeholder="01xxxxxxxxx" /></label>' +
      '<label class="field"><span>ملاحظات على الطلب (اختياري)</span><textarea id="fNote" placeholder="مثال: سكر زيادة، بدون ثلج"></textarea></label>' +
      '<p class="err" id="fErr"></p>' +
      '<button class="btn btn--dark" id="sendOrder" type="button">إرسال الطلب · ' + money(cartTotal()) + " " + CUR + '</button>' +
      '<button class="btn btn--ghost btn--sm" id="backCart" type="button" style="margin-top:8px">رجوع للسلة</button>';
    openSheet(html);

    var seg = $("seg");
    seg.addEventListener("click", function (e) {
      var b = e.target.closest("[data-mode]");
      if (!b) return;
      state.mode = b.dataset.mode;
      seg.querySelectorAll("button").forEach(function (x) { x.classList.toggle("is-on", x === b); });
      $("wrapTable").hidden = state.mode !== "inside";
      $("wrapAddr").hidden = state.mode !== "outside";
      $("wrapPhone").hidden = state.mode !== "outside";
    });
    $("wrapTable").hidden = state.mode !== "inside";
    $("wrapAddr").hidden = state.mode !== "outside";
    $("wrapPhone").hidden = state.mode !== "outside";

    $("backCart").addEventListener("click", renderCart);
    $("sendOrder").addEventListener("click", sendOrder);
  }

  function sendOrder() {
    var name = ($("fName").value || "").trim();
    var table = ($("fTable").value || "").trim();
    var addr = ($("fAddr").value || "").trim();
    var phone = ($("fPhone").value || "").trim();
    var note = ($("fNote").value || "").trim();
    var err = $("fErr");
    err.textContent = "";

    if (!name) { err.textContent = "اكتب اسمك الأول."; $("fName").focus(); return; }
    if (state.mode === "inside" && !table) { err.textContent = "اكتب رقم الترابيزة أو اسمها."; $("fTable").focus(); return; }
    if (state.mode === "outside" && !addr) { err.textContent = "اكتب العنوان عشان نوصّلك."; $("fAddr").focus(); return; }
    if (state.mode === "outside" && !phone) { err.textContent = "اكتب رقم موبايلك عشان نقدر نكلمك."; $("fPhone").focus(); return; }
    if (state.mode === "outside" && phone.replace(/[^0-9]/g, "").length < 8) { err.textContent = "رقم الموبايل مش مظبوط."; $("fPhone").focus(); return; }

    var btn = $("sendOrder");
    btn.disabled = true;
    btn.textContent = "بيتبعت…";

    var items = cartLines().map(function (l) { return { id: l.id, qty: l.qty, price: l.price, label: l.label || null }; });

    sb.rpc("place_order", {
      p_slug: CFG.slug,
      p_customer: name,
      p_mode: state.mode,
      p_table: state.mode === "inside" ? table : null,
      p_address: state.mode === "outside" ? addr : null,
      p_phone: state.mode === "outside" ? phone : null,
      p_note: note || null,
      p_items: items
    }).then(function (res) {
      if (res.error) throw res.error;
      var d = res.data || {};
      if (!d.ok) { var er = new Error(d.error || "failed"); er.data = d; throw er; }
      state.cart = {};
      saveCart();
      syncControls();
      if (d.id) {
        saveOrderRef(d.id);
        startTracking(d.id);
      }
      renderDone(d, name, table, addr, note, phone);
      askNotify();
    }).catch(function (e) {
      btn.disabled = false;
      btn.textContent = "إرسال الطلب · " + money(cartTotal()) + " " + CUR;
      var code = (e && e.message) || "";
      if (code === "paused") {
        // الكافيه وقّف استقبال الطلبات — السيرفر رفض الطلب
        state.paused = true;
        state.pauseMsg = (e.data && e.data.message) || state.pauseMsg;
        closeSheet();
        applyPaused(true);
        toast("الطلبات متوقفة مؤقتاً");
        return;
      }
      err.textContent = "مش عارفين نرسل الطلب دلوقتي. جرّب تاني أو نادِ الويتر.";
      console.error(e);
    });
  }

  /* ---------- متابعة الطلب: لما يبقى جاهز نبلّغ العميل ---------- */
  var track = { id: null, timer: null, ready: false, ctx: null, wired: false };

  function saveOrderRef(id) {
    try { localStorage.setItem(ORDER_KEY, JSON.stringify({ id: id, at: Date.now() })); } catch (e) {}
  }
  function loadOrderRef() {
    try {
      var raw = localStorage.getItem(ORDER_KEY);
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (!o || !o.id) return null;
      if (Date.now() - (o.at || 0) > 6 * 3600 * 1000) { localStorage.removeItem(ORDER_KEY); return null; }
      return o;
    } catch (e) { return null; }
  }
  function clearOrderRef() { try { localStorage.removeItem(ORDER_KEY); } catch (e) {} }

  /* نغمة قصيرة لما الطلب يبقى جاهز */
  function readyBeep() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!track.ctx) track.ctx = new AC();
      var ctx = track.ctx;
      if (ctx.state === "suspended") ctx.resume();
      var t0 = ctx.currentTime;
      [0, 0.2].forEach(function (off, i) {
        var o = ctx.createOscillator(), g = ctx.createGain();
        o.type = "sine";
        o.frequency.value = i ? 1046 : 784;
        g.gain.setValueAtTime(0.0001, t0 + off);
        g.gain.exponentialRampToValueAtTime(0.32, t0 + off + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + off + 0.17);
        o.connect(g); g.connect(ctx.destination);
        o.start(t0 + off); o.stop(t0 + off + 0.19);
      });
    } catch (e) {}
  }

  function showReadyBanner(sub) {
    var b = $("readyBar");
    if (!b) return;
    var sb2 = $("readyBarSub");
    if (sb2) sb2.textContent = sub || "تعالى استلمه من الكاشير";
    b.hidden = false;
    readyBeep();
    try { if (navigator.vibrate) navigator.vibrate([120, 80, 120]); } catch (e) {}
    try {
      if (window.Notification && Notification.permission === "granted") {
        new Notification("طلبك جاهز ☕", { body: "تعالى استلمه من الكاشير", tag: "order-ready" });
      }
    } catch (e) {}
  }

  /* بنسأل إذن الإشعارات بسؤال في الصفحة نفسها، مش نافذة المتصفح على طول */
  function askNotify() {
    var box = $("notifAsk");
    if (!box) return;
    if (!window.Notification || !Notification.requestPermission) return;
    if (Notification.permission !== "default") return;
    try { if (localStorage.getItem(ASK_KEY) === "1") return; } catch (e) {}
    box.hidden = false;
    var done = function () {
      box.hidden = true;
      try { localStorage.setItem(ASK_KEY, "1"); } catch (e) {}
    };
    $("notifYes").onclick = function () {
      done();
      try {
        var pr = Notification.requestPermission();
        if (pr && pr.then) pr.then(function (r) { if (r === "granted") toast("تمام، هنبلّغك أول ما يجهز"); });
        else if (Notification.permission === "granted") toast("تمام، هنبلّغك أول ما يجهز");
      } catch (e) {}
    };
    $("notifNo").onclick = function () { done(); toast("ماشي، هنعرضلك تنبيه على الصفحة بس"); };
  }

  function checkOrder() {
    if (!track.id || track.ready) return;
    sb.rpc("order_check", { p_slug: CFG.slug, p_id: track.id }).then(function (res) {
      var d = (res && res.data) || {};
      if (!d.ok) { if (d.error === "not_found") stopTracking(true); return; }
      if (d.status === "ready") {
        track.ready = true;
        showReadyBanner("تعالى استلمه من الكاشير");
        stopTracking(false);
      } else if (d.status === "done") {
        stopTracking(true);
      }
    }).catch(function () {});
  }

  function startTracking(id) {
    if (!id) return;
    stopTracking(false);
    track.id = id;
    track.ready = false;
    if (track.timer) clearInterval(track.timer);
    track.timer = setInterval(checkOrder, 10000);
    setTimeout(checkOrder, 4000);
  }

  function stopTracking(clear) {
    if (track.timer) clearInterval(track.timer);
    track.timer = null;
    if (clear) { track.id = null; clearOrderRef(); }
  }

  function wireReadyBar() {
    if (track.wired) return;
    track.wired = true;
    var x = $("readyBarClose");
    if (x) x.addEventListener("click", function () { $("readyBar").hidden = true; });
    document.addEventListener("visibilitychange", function () { if (!document.hidden) checkOrder(); });
    window.addEventListener("focus", checkOrder);
  }

  function renderDone(order, name, table, addr, note, phone) {
    var lines = (order.items || []).map(function (l) {
      return '<div class="line"><div class="line__name">' + esc(l.name) + ' × ' + l.qty + '</div>' +
        '<div class="line__sum">' + money(l.price * l.qty) + " " + CUR + '</div></div>';
    }).join("");
    var where = order.id ? "" : "";
    var html = '<div class="done">' +
      '<div class="done__mark">✓</div>' +
      '<h2 id="sheetTitle">وصلنا طلبك، ' + esc(name) + '</h2>' +
      '<p class="sub">' + (state.mode === "inside"
        ? "هنجهزّه وننادي عليك على ترابيزة " + esc(table)
        : "هنجهزه ونبعته على العنوان اللي كتبته، وهنكلمك على " + esc(phone || "")) + '</p>' +
      '</div>' +
      lines +
      (note ? '<div class="line"><div class="line__name">ملاحظاتك<small>' + esc(note) + '</small></div></div>' : "") +
      '<div class="totalrow"><span>الإجمالي</span><b>' + money(order.total) + " " + CUR + '</b></div>' +
      '<p class="done__id">رقم الطلب: ' + esc(String(order.id || "").slice(0, 8)) + '</p>' +
      '<button class="btn btn--dark" id="againBtn" type="button" style="margin-top:14px">تمام</button>';
    openSheet(html);
    $("againBtn").addEventListener("click", function () {
      closeSheet();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  /* ---------- عارض الصور: الصورة تكبر لما العميل يدوس عليها ---------- */
  var lb = {
    open: false,
    index: 0,
    list: [],
    pushed: false,
    startX: 0,
    startY: 0,
    dx: 0,
    axis: null,
    dragging: false,
    moved: false,
    movedAt: 0
  };

  /* كل الصور اللي بتتعرض دلوقتي: البانر + صور أصناف القسم المفتوح */
  function lbImages() {
    var out = [];
    var wrap = $("bannerWrap");
    var banner = $("bannerImg");
    if (wrap && banner && !wrap.hidden && banner.getAttribute("src")) {
      out.push({ src: banner.src, caption: "صورة المنيو" });
    }
    return out;
  }

  function lbBuild() {
    var track = $("lbTrack");
    track.innerHTML = "";
    lb.list.forEach(function (im) {
      var slide = document.createElement("div");
      slide.className = "lb__slide";
      var img = document.createElement("img");
      img.className = "lb__img";
      img.src = im.src;
      img.alt = im.caption || "";
      img.draggable = false;
      slide.appendChild(img);
      track.appendChild(slide);
    });
    var many = lb.list.length > 1;
    $("lbPrev").hidden = !many;
    $("lbNext").hidden = !many;
    $("lbCount").hidden = !many;
  }

  function lbPaint(offset, animate) {
    var track = $("lbTrack");
    track.style.transition = animate ? "transform .26s cubic-bezier(.22,.85,.3,1)" : "none";
    track.style.transform = "translate3d(calc(" + (-lb.index * 100) + "% + " + (offset || 0) + "px),0,0)";
    $("lbCount").textContent = (lb.index + 1) + " / " + lb.list.length;
    var cur = lb.list[lb.index];
    $("lbCaption").textContent = cur && cur.caption ? cur.caption : "";
  }

  function lbOpen(target) {
    lb.list = lbImages();
    if (!lb.list.length) return;
    var idx = 0;
    if (target) {
      var src = target.currentSrc || target.src;
      for (var i = 0; i < lb.list.length; i++) {
        if (lb.list[i].src === src) { idx = i; break; }
      }
    }
    lb.index = idx;
    lbBuild();
    lbPaint(0, false);
    var box = $("lightbox");
    box.hidden = false;
    box.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
    lb.open = true;
    lb.moved = false;
    lb.movedAt = 0;
    if (!lb.pushed) {
      try { history.pushState({ lb: 1 }, ""); lb.pushed = true; } catch (e) {}
    }
    try { $("lbClose").focus({ preventScroll: true }); } catch (e) {}
  }

  /* fromHistory: القفل جاي من زرار الرجوع في الموبايل، فمش بنعمل history.back تاني */
  function lbClose(fromHistory) {
    if (!lb.open) return;
    var box = $("lightbox");
    box.hidden = true;
    box.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";
    lb.open = false;
    var goBack = lb.pushed && !fromHistory;
    lb.pushed = false;
    if (goBack) {
      try { history.back(); } catch (e) {}
    }
  }

  function lbGo(delta) {
    var n = lb.list.length;
    if (n < 2) return;
    lb.index = (lb.index + delta + n) % n;
    lbPaint(0, true);
  }

  function lbWire() {
    var stage = $("lbStage");

    $("lbClose").addEventListener("click", function () { lbClose(false); });
    $("lbPrev").addEventListener("click", function () { lbGo(-1); });
    $("lbNext").addEventListener("click", function () { lbGo(1); });

    /* دوسة بره الصورة (على الخلفية الغامقة) تقفل */
    stage.addEventListener("click", function (ev) {
      /* لو الدوسة دي جاية في آخر سحب صبع، مش بنقفل */
      if (Date.now() - (lb.movedAt || 0) < 500) return;
      var slide = $("lbTrack").children[lb.index];
      var img = slide ? slide.querySelector("img") : null;
      if (img) {
        var r = img.getBoundingClientRect();
        if (ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom) return;
      }
      lbClose(false);
    });

    /* سحب بالإصبع بين الصور */
    stage.addEventListener("touchstart", function (ev) {
      if (ev.touches.length !== 1) return;
      lb.dragging = true;
      lb.axis = null;
      lb.moved = false;
      lb.dx = 0;
      lb.startX = ev.touches[0].clientX;
      lb.startY = ev.touches[0].clientY;
    }, { passive: true });

    stage.addEventListener("touchmove", function (ev) {
      if (!lb.dragging || ev.touches.length !== 1) return;
      var dx = ev.touches[0].clientX - lb.startX;
      var dy = ev.touches[0].clientY - lb.startY;
      if (!lb.axis) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        lb.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
      }
      if (lb.axis !== "x") return;
      if (ev.cancelable) ev.preventDefault();
      lb.moved = Math.abs(dx) > 8;
      if (lb.moved) lb.movedAt = Date.now();
      var n = lb.list.length;
      lb.dx = dx;
      if (n < 2) lb.dx = dx * 0.25;
      else if ((lb.index === 0 && dx > 0) || (lb.index === n - 1 && dx < 0)) lb.dx = dx * 0.35;
      lbPaint(lb.dx, false);
    }, { passive: false });

    stage.addEventListener("touchend", function () {
      if (!lb.dragging) return;
      lb.dragging = false;
      var n = lb.list.length;
      var dx = lb.dx;
      lb.dx = 0;
      if (n > 1 && Math.abs(dx) > 55) {
        if (dx < 0 && lb.index < n - 1) lb.index++;
        else if (dx > 0 && lb.index > 0) lb.index--;
      }
      lbPaint(0, true);
    });

    /* كيبورد للكمبيوتر */
    document.addEventListener("keydown", function (ev) {
      if (!lb.open) return;
      if (ev.key === "Escape") lbClose(false);
      else if (ev.key === "ArrowRight") lbGo(1);
      else if (ev.key === "ArrowLeft") lbGo(-1);
    });

    /* زرار الرجوع في الموبايل */
    window.addEventListener("popstate", function () {
      if (lb.open) lbClose(true);
    });

    /* دوسة على صورة صنف أو على البانر */
    document.addEventListener("click", function (ev) {
      if (lb.open) return;
      var t = ev.target;
      if (!t || t.nodeType !== 1) return;
      var isPhoto = t.id === "bannerImg";
      if (!isPhoto || !t.getAttribute("src")) return;
      ev.preventDefault();
      lbOpen(t);
    });
  }

  /* ---------- تشغيل ---------- */
  function boot() {
    loadCart();
    if (CFG.brand && CFG.brand.name) $("cafeName").textContent = CFG.brand.name;
    if (CFG.brand && CFG.brand.tagline) $("cafeTag").textContent = CFG.brand.tagline;
    if (CFG.brand && CFG.brand.mark) $("brandMark").textContent = CFG.brand.mark;

    lbWire();
    wireReadyBar();
    var ref = loadOrderRef();
    if (ref) startTracking(ref.id);

    $("openCart").addEventListener("click", renderCart);
    $("sheetwrap").addEventListener("click", function (e) {
      if (e.target === $("sheetwrap")) closeSheet();
    });

    loadBanner();
    loadLinks();
    loadMenu().then(function () {
      var sk = $("skeleton");
      if (sk) sk.remove();
      renderMenu();
    }).catch(function () {
      $("menu").innerHTML = '<p style="text-align:center;color:#6d5b4c;padding:36px 10px;line-height:1.9">' +
        "مش قادرين نحمّل المنيو.<br>اتأكد من النت وجرّب تحدّث الصفحة.</p>";
    });

    // تمييز القسم الظاهر في شرايط الأقسام
    if ("IntersectionObserver" in window) {
      var obs = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (!en.isIntersecting) return;
          var id = en.target.id;
          document.querySelectorAll(".chip").forEach(function (c) {
            c.classList.toggle("is-on", c.dataset.target === id);
          });
        });
      }, { rootMargin: "-70px 0px -70% 0px", threshold: 0 });
      setTimeout(function () {
        document.querySelectorAll(".sect").forEach(function (s) { obs.observe(s); });
      }, 400);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else { boot(); }
})();
