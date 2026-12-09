/* native.js - capa nativa de Kardex (Capacitor). Se carga DESPUÉS de la app.
   En navegador normal no hace nada; solo actúa dentro de la app instalada.
   MN_V238: copia automática semanal en Documentos; Avisos sin títulos repetidos.
   MN_V216: avisos rediseñados (estilos rápidos + una fila por aviso, siempre visibles) y nuevo aviso «Antes de cerrar» para pendientes con hora de cierre. */
(function () {
  var C = window.Capacitor;
  if (!C || !C.isNativePlatform || !C.isNativePlatform()) return;

  function pl(n) { return (window.Capacitor.Plugins || {})[n]; }

  /* MN_V209: logo (birrete) en las notificaciones. Los PNG viven en android/app/src/main/res/
     (drawable-DPI/ic_stat_notify.png = ícono blanco de la barra de estado; drawable-nodpi/ic_notify_large.png = logo grande). */
  function brand(n) { n.smallIcon = "ic_stat_notify"; n.largeIcon = "ic_notify_large"; n.iconColor = "#4AA8FF"; return n; }

  /* da = días antes del pendiente (0 = sin aviso previo), ha = hora de ese aviso;
     hd = hora del aviso el mismo día (-1 = sin aviso ese día);
     mp = minutos antes de la hora de apertura del pendiente (0 = sin aviso; solo si el pendiente tiene hora de apertura);
     mc = minutos antes de la hora de cierre del pendiente (0 = sin aviso; solo si el pendiente tiene hora de cierre) */
  var KEY = "notas_native", MC = [0, 15, 30, 60, 120, 180], NP = { pen: true, cla: true, min: 15, da: 1, ha: 18, hd: 7, mp: 15, mc: 30 };
  function inR(v, a, b) { return typeof v === "number" && v >= a && v <= b && v === Math.floor(v); }
  try {
    var r = JSON.parse(localStorage.getItem(KEY) || "null");
    if (r) {
      NP.pen = r.pen !== false;
      NP.cla = r.cla !== false;
      if ([5, 10, 15, 30, 60].indexOf(r.min) >= 0) NP.min = r.min;
      if (inR(r.da, 0, 7)) NP.da = r.da;
      if (inR(r.ha, 0, 23)) NP.ha = r.ha;
      if (inR(r.hd, -1, 23)) NP.hd = r.hd;
      if ([0, 5, 10, 15, 30, 60].indexOf(r.mp) >= 0) NP.mp = r.mp;
      if (MC.indexOf(r.mc) >= 0) NP.mc = r.mc;
    }
  } catch (e) {}
  function saveNP() { try { localStorage.setItem(KEY, JSON.stringify(NP)); } catch (e) {} }
  function h12(h) { return (h % 12 || 12) + ":00 " + (h < 12 ? "am" : "pm"); }
  function fmin(m) { return m < 60 ? m + " min" : m === 60 ? "1 hora" : (m / 60) + " horas"; }

  var MAXN = 60; /* iOS permite 64 pendientes; Android muchos más */
  function wd(d) { return d === 6 ? 1 : d + 2; } /* app: 0=Lun..6=Dom -> Capacitor: 1=Dom..7=Sáb */

  function build() {
    var out = [], now = Date.now(), ev = [];

    /* Avisos de clase como fechas concretas para las próximas 4 semanas (ya no como repetición semanal).
       Así el aviso de hoy, si ya pasó su hora, lo cubre el aviso inmediato y no se duplica. */
    if (NP.cla) {
      var hoyI = new Date(), nC = 0;
      hoyI.setHours(0, 0, 0, 0);
      for (var k = 0; k < 28 && nC < 40; k++) {
        var dayD = new Date(hoyI.getFullYear(), hoyI.getMonth(), hoyI.getDate() + k);
        var dIdx = (dayD.getDay() + 6) % 7;
        (S.hor || []).forEach(function (b) {
          if (b.d !== dIdx || nC >= 40) return;
          var rem = new Date(dayD.getFullYear(), dayD.getMonth(), dayD.getDate(), 0, b.a - NP.min).getTime();
          if (rem <= now + 10000) return;
          var sol = [];
          S.subs.forEach(function (s) { s.todos.forEach(function (t) { if (!t.x && !t.d && t.k === b.id && t.kt === "s") sol.push(t.n); }); });
          out.push({
            title: b.n,
            body: "Empieza a las " + hrT(b.a) + (b.r ? " · " + b.r : "") + (sol.length ? " · Llevar: " + sol.join(", ") : ""),
            schedule: { at: new Date(rem), allowWhileIdle: true },
            channelId: "recordatorios"
          });
          nC++;
        });
      }
    }

    /* MN_V231: si la clase es hoy, todavía no empieza y ya pasó su hora de aviso, avisa de inmediato.
       El aviso semanal de la clase no vuelve a sonar hasta la próxima semana. Se recuerda la hora
       en localStorage para no repetirlo en cada reprogramación. */
    if (NP.cla) {
      var tdy = (new Date().getDay() + 6) % 7, ini = new Date();
      ini.setHours(0, 0, 0, 0);
      (S.hor || []).forEach(function (b) {
        if (b.d !== tdy) return;
        var sMs = ini.getTime() + b.a * 60000, rMs = sMs - NP.min * 60000;
        if (!(sMs > now + 10000 && rMs <= now + 10000)) return;
        var key = "mn_imm_" + b.id + "_" + ini.getTime(), at = 0;
        try { at = +(localStorage.getItem(key) || 0); } catch (e) {}
        if (!at) {
          at = now + 10000;
          try { localStorage.setItem(key, String(at)); } catch (e) {}
        }
        if (at <= now) return;
        var mins = Math.max(1, Math.round((sMs - at) / 60000));
        out.push({ title: "Empieza en " + mins + " min: " + b.n, body: "Empieza a las " + hrT(b.a) + (b.r ? " · " + b.r : ""), schedule: { at: new Date(at), allowWhileIdle: true }, channelId: "recordatorios" });
      });
    }

    if (NP.pen) {
      DB.sems.forEach(function (sm) {
        sm.subs.forEach(function (sb) {
          sb.todos.forEach(function (t) {
            if (t.x || !t.d) return;
            var d = dstr(t.d);
            if (NP.da > 0) {
              var antes = new Date(d.getFullYear(), d.getMonth(), d.getDate() - NP.da, NP.ha, 0).getTime();
              if (antes > now + 10000) ev.push({ at: antes, title: (NP.da === 1 ? "Mañana: " : "En " + NP.da + " días: ") + t.n, body: sb.name });
            }
            if (NP.hd >= 0) {
              var dia = new Date(d.getFullYear(), d.getMonth(), d.getDate(), NP.hd, 0).getTime();
              if (dia > now + 10000) ev.push({ at: dia, title: "Hoy: " + t.n, body: sb.name });
            }
            if (NP.mp > 0 && typeof t.ha === "number" && typeof t.hb === "number" && t.hb > t.ha) {
              var ap = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, t.ha - NP.mp).getTime();
              if (ap > now + 10000) ev.push({ at: ap, title: "Abre en " + NP.mp + " min: " + t.n, body: sb.name + " · abre a las " + hrT(t.ha) });
            }
            /* aviso X minutos antes de que cierre; si el pendiente tiene apertura y ese momento cae antes de que abra, se omite (ya avisa «Antes de abrir») */
            if (NP.mc > 0 && typeof t.hb === "number" && t.hb > 0 && (typeof t.ha !== "number" || t.hb - NP.mc >= t.ha)) {
              var cr = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, t.hb - NP.mc).getTime();
              if (cr > now + 10000) ev.push({ at: cr, title: "Cierra en " + fmin(NP.mc) + ": " + t.n, body: sb.name + " · cierra a las " + hrT(t.hb) });
            }
            if (t.k) {
              var cb = (sm.hor || []).filter(function (b) { return b.id === t.k; })[0];
              if (cb) {
                var cl = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, cb.a - NP.min).getTime();
                if (cl > now + 10000) ev.push({ at: cl, title: (t.kt === "s" ? "Solo en esta clase: " : "Entregar en esta clase: ") + t.n, body: cb.n + " · " + hrT(cb.a) + (cb.r ? " · " + cb.r : "") });
              }
            }
          });
        });
      });
      ev.sort(function (a, b) { return a.at - b.at; });
      ev.slice(0, Math.max(0, MAXN - out.length)).forEach(function (e) {
        out.push({ title: e.title, body: e.body, schedule: { at: new Date(e.at), allowWhileIdle: true }, channelId: "recordatorios" });
      });
    }

    out.forEach(function (n, i) { n.id = i + 1; });
    return out;
  }

  function mnRep(msg, n) { try { localStorage.setItem("mn_rep", JSON.stringify({ t: Date.now(), m: msg, n: n || 0 })); } catch (e) {} }
  var busy = false, pend = false, pAsk = false;
  async function reprog(ask) {
    var LN = pl("LocalNotifications");
    if (!LN) return;
    if (busy) { pend = true; if (ask) pAsk = true; return; }
    busy = true;
    try {
      var items = build();
      var pd = await LN.getPending();
      if (pd.notifications && pd.notifications.length)
        await LN.cancel({ notifications: pd.notifications.map(function (n) { return { id: n.id }; }) });
      if (!items.length) { mnRep("sin avisos", 0); return; }
      var pm = await LN.checkPermissions();
      if (pm.display === "prompt" || pm.display === "prompt-with-rationale") {
        if (!ask) return;
        pm = await LN.requestPermissions();
      }
      if (pm.display !== "granted") { mnRep("permiso: " + pm.display, 0); return; }
      try { await LN.createChannel({ id: "recordatorios", name: "Recordatorios", importance: 4 }); } catch (e) {}
      await LN.schedule({ notifications: items.map(brand) });
      var pn = await LN.getPending(); mnRep("ok", pn && pn.notifications ? pn.notifications.length : -1);
    } catch (e) {
      mnRep("error: " + ((e && e.message) || String(e)), 0);
    } finally {
      busy = false;
      if (pend) { pend = false; var a = pAsk; pAsk = false; reprog(a); }
    }
  }

  var tmr = null;
  function sched(ask) {
    clearTimeout(tmr);
    tmr = setTimeout(function () { reprog(!!ask); }, 800);
  }

  var saveOrig = window.save;
  if (typeof saveOrig === "function") window.save = function () {
    var r0 = saveOrig.apply(this, arguments);
    sched(true);
    return r0;
  };

  var vAjOrig = window.vAj;
  function tg(k, l, on) {
    return '<button type="button" class="tgl" role="switch" aria-checked="' + on + '" onclick="NATIVE.set(\'' + k + '\')"><span class="tgt" style="min-width:0;flex:1">' + l + '</span><span class="tgk" aria-hidden="true"></span></button>';
  }
  function opt(v, l, sel) { return '<option value="' + v + '"' + (sel ? " selected" : "") + '>' + l + '</option>'; }
  function hrOpts(sel, none) {
    var s = none ? opt(-1, "No avisar", sel === -1) : "";
    for (var h = 0; h < 24; h++) s += opt(h, h12(h), sel === h);
    return s;
  }
  var SW = ' style="width:100%"', SN = ' style="width:auto;min-width:150px;max-width:100%"';
  var PRF = {
    t: { n: "Tranquilo", d: "Solo el mismo día.", da: 0, ha: 18, hd: 7, mp: 0, mc: 0 },
    e: { n: "Equilibrado", d: "1 día antes, el mismo día y poco antes de abrir y de cerrar.", da: 1, ha: 18, hd: 7, mp: 15, mc: 30 },
    i: { n: "Insistente", d: "2 días antes, el mismo día y más avisos antes de abrir y de cerrar.", da: 2, ha: 18, hd: 7, mp: 30, mc: 60 }
  };
  function perfil() {
    for (var k in PRF) {
      var p = PRF[k];
      if (p.da === NP.da && (p.da === 0 || p.ha === NP.ha) && p.hd === NP.hd && p.mp === NP.mp && p.mc === NP.mc) return k;
    }
    return "";
  }
  function fila(lbl, inner) {
    return '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:6px 0"><span style="flex:1;min-width:0;font-size:.9rem;line-height:1.25">' + lbl + '</span><span style="flex:0 0 auto">' + inner + '</span></div>';
  }
  function nota(t) { return '<span class="mu" style="display:block;font-size:.76rem;line-height:1.3">' + t + '</span>'; }
  function selMin() {
    return '<select' + SN + ' aria-label="Minutos de anticipación" onchange="NATIVE.min(this.value)">' +
      [5, 10, 15, 30, 60].map(function (m) { return opt(m, m + " min antes", NP.min === m); }).join("") + '</select>';
  }
  function chip(k) {
    var on = perfil() === k;
    return '<button type="button" class="ch' + (on ? ' on' : '') + '" role="radio" aria-checked="' + on + '" onclick="NATIVE.perfil(\'' + k + '\')" style="text-align:center;padding:6px 4px">' + PRF[k].n + '</button>';
  }
  function pendFilas() {
    var dias = opt(0, "No avisar", NP.da === 0), n;
    for (n = 1; n <= 7; n++) dias += opt(n, n === 1 ? "1 día antes" : n + " días antes", NP.da === n);
    return fila("Con días de anticipación", '<select' + SN + ' aria-label="Días de anticipación" onchange="NATIVE.cfg(\'da\',this.value)">' + dias + '</select>') +
      (NP.da > 0 ? fila("A qué hora", '<select' + SN + ' aria-label="Hora del aviso con anticipación" onchange="NATIVE.cfg(\'ha\',this.value)">' + hrOpts(NP.ha, false) + '</select>') : '') +
      fila("El mismo día", '<select' + SN + ' aria-label="Hora del aviso del mismo día" onchange="NATIVE.cfg(\'hd\',this.value)">' + hrOpts(NP.hd, true) + '</select>') +
      fila('Antes de que abra' + nota('Para pendientes con hora de apertura'), '<select' + SN + ' aria-label="Minutos antes de la hora de apertura" onchange="NATIVE.cfg(\'mp\',this.value)">' + opt(0, "No avisar", NP.mp === 0) + [5, 10, 15, 30, 60].map(function (m) { return opt(m, m + " min antes", NP.mp === m); }).join("") + '</select>') +
      fila('Antes de que cierre' + nota('Para pendientes con hora de cierre'), '<select' + SN + ' aria-label="Tiempo antes de la hora de cierre" onchange="NATIVE.cfg(\'mc\',this.value)">' + opt(0, "No avisar", NP.mc === 0) + MC.slice(1).map(function (m) { return opt(m, fmin(m) + " antes", NP.mc === m); }).join("") + '</select>') +
      (NP.cla ? "" : fila('Pendiente de una clase' + nota('Antes de que empiece la clase'), selMin()));
  }
  function hm(d) { var h = d.getHours(), m = d.getMinutes(); return (h % 12 || 12) + ":" + (m < 10 ? "0" : "") + m + " " + (h < 12 ? "am" : "pm"); }
  function falta(at) {
    var ahora = new Date(), a = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate()).getTime(),
      b = new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime(),
      n = Math.round((b - a) / 864e5), min = Math.round((at - ahora) / 60000);
    if (n === 0) return min < 60 ? "en " + Math.max(1, min) + " min" : "hoy";
    return n === 1 ? "mañana" : "en " + n + " días";
  }
  function mnRpLine() {
    var r = null; try { r = JSON.parse(localStorage.getItem("mn_rep") || "null"); } catch (e) {}
    if (!r) return '<div class="mu" style="font-size:.78rem;margin-top:4px">Todavía no hay envíos registrados.</div>';
    var txt = r.m === "ok" ? (r.n + " avisos programados en el sistema") : r.m;
    return '<div class="mu" style="font-size:.78rem;margin-top:4px">Último envío ' + hm(new Date(r.t)) + ": " + esc(txt) + "</div>";
  }
  function proximos() {
    if (window.TG) return "";
    var A = [];
    try { A = build().filter(function (n) { return n.schedule && n.schedule.at; }); } catch (e) {}
    var L = A.slice(0, 5);
    var h = '<div style="margin:16px 4px 4px"><div style="font-size:.95rem;font-weight:600">Próximos avisos</div><div class="mu" style="font-size:.78rem;line-height:1.35">Así te llegarán los siguientes, con los ajustes de arriba.</div>' + mnRpLine() + '</div>';
    if (!L.length) return h + '<p class="mu" style="margin:2px 4px 10px;font-size:.82rem;line-height:1.4">Ninguno por ahora. Aparecen al registrar pendientes con fecha.</p>';
    return h + '<div style="margin:0 4px 10px">' + L.map(function (n) {
      var at = n.schedule.at, dia = at.toLocaleDateString("es", { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
      dia = dia.charAt(0).toUpperCase() + dia.slice(1);
      return '<div style="padding:8px 0;border-top:1px solid var(--bd)"><div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px"><span style="font-size:.9rem;font-weight:600">' + esc(dia) + ' · ' + hm(at) + '</span><span class="mu" style="font-size:.76rem;white-space:nowrap">' + falta(at) + '</span></div><div class="mu" style="font-size:.8rem;line-height:1.35;overflow-wrap:anywhere;margin-top:1px">«' + esc(n.title) + '» · ' + esc(n.body) + '</div></div>';
    }).join("") + (A.length > L.length ? '<div class="mu" style="font-size:.78rem;padding-top:6px;border-top:1px solid var(--bd)">Y ' + (A.length - L.length) + ' más programados.</div>' : '') + '</div>';
  }
  function card() {
    var on = !!(NP.pen || NP.cla), pf = perfil(), nx = null, dev = false;
    try { dev = localStorage.getItem("mn_dev") === "1"; } catch (e) {}
    try {
      var its = build(), cands = [], now0 = new Date();
      its.forEach(function (n) {
        if (n.schedule && n.schedule.at) cands.push(new Date(n.schedule.at));
        else if (n.schedule && n.schedule.on) {
          var o = n.schedule.on, base = new Date(now0.getTime());
          base.setHours(o.hour, o.minute, 0, 0);
          for (var k = 0; k < 8; k++) {
            var c = new Date(base.getTime() + k * 864e5);
            if (c.getDay() === o.weekday - 1 && c > now0) { cands.push(c); break; }
          }
        }
      });
      cands.sort(function (x, y) { return x - y; });
      nx = cands.length ? cands[0] : null;
    } catch (e) {}
    var sec = function (cuerpo) { return '<div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--bd)">' + cuerpo + "</div>"; };
    var hero = '<button type="button" class="tgl" role="switch" aria-checked="' + on + '" onclick="NATIVE.master()" style="padding:14px;font-size:1rem;margin-top:8px"><span class="tgt" style="min-width:0;flex:1;font-weight:700">Avisos</span><span class="tgk" aria-hidden="true"></span></button>';
    var proximo = on
      ? (nx
          ? '<div class="mu" style="font-size:.84rem;margin:8px 4px 0">Próximo: <b style="color:var(--tx)">' + esc(nx.toLocaleDateString("es", { weekday: "short", day: "numeric", month: "short" }).replace(",", "")) + " · " + hm(nx) + "</b> · " + falta(nx) + "</div>"
          : '<div class="mu" style="font-size:.84rem;margin:8px 4px 0">Nada programado por ahora.</div>')
      : "";
    var clases = sec(tg("cla", "Clases", NP.cla) + (NP.cla ? '<div style="margin-top:6px">' + fila("Avisar antes de la clase", selMin()) + "</div>" : ""));
    var estilos = '<div role="radiogroup" aria-label="Estilo de avisos de pendientes" style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:6px 0 4px">' + chip("t") + chip("e") + chip("i") + "</div>" +
      '<p class="mu" style="margin:0;font-size:.8rem;line-height:1.35">' + (pf ? PRF[pf].d : "Ajuste personalizado.") + "</p>";
    var finos = '<details' + AJD("p") + ' style="margin-top:10px"><summary class="mu" style="cursor:pointer;font-size:.86rem">Ajustes finos</summary><div style="margin-top:8px">' + pendFilas() + "</div></details>";
    var pendientes = sec(tg("pen", "Pendientes", NP.pen) + (NP.pen ? '<div style="margin-top:8px">' + estilos + finos + "</div>" : ""));
    return '<details class="card cp"' + AJD("n") + '><summary id="avt">Avisos</summary>' + hero + proximo +
      (on ? clases + pendientes : "") +
      (dev ? mnRpLine() : "") +
      '<button id="pbtn" class="g" style="width:100%;margin-top:14px" onclick="NATIVE.test()">Probar aviso</button></details>';
  }
  /* Diagnóstico oculto: mantener presionado «Avisos» 3 s en este teléfono */
  document.addEventListener("pointerdown", function (e) {
    var s = e.target.closest && e.target.closest("#pbtn");
    if (!s) return;
    var tm = setTimeout(function () {
      try { localStorage.setItem("mn_dev", localStorage.getItem("mn_dev") === "1" ? "0" : "1"); } catch (x) {}
      window.__dLP = Date.now(); stop(); render();
    }, 2000);
    function stop() { clearTimeout(tm); document.removeEventListener("pointerup", stop, true); document.removeEventListener("pointercancel", stop, true); }
    document.addEventListener("pointerup", stop, true);
    document.addEventListener("pointercancel", stop, true);
  }, true);
  /* Evita que la pulsación larga también ejecute «Probar aviso» */
  document.addEventListener("click", function (e) {
    if (Date.now() - (window.__dLP || 0) < 1500 && e.target.closest && e.target.closest("#pbtn")) { e.stopPropagation(); e.preventDefault(); }
  }, true);
  if (typeof vAjOrig === "function") window.vAj = function () {
    var h = vAjOrig(), k = "<h2>Datos</h2>", i = h.indexOf(k);
    if (i >= 0) h = h.slice(0, i) + card() + h.slice(i);
    else h += card();
    return h + otaCard();
  };

  window.NATIVE = {
    master: function () { var on = !(NP.pen || NP.cla); NP.pen = on; NP.cla = on; saveNP(); render(); sched(true); },
    set: function (k) { NP[k] = !NP[k]; saveNP(); render(); sched(true); },
    min: function (m) { m = parseInt(m, 10); if ([5, 10, 15, 30, 60].indexOf(m) < 0) return; NP.min = m; saveNP(); render(); sched(true); },
    perfil: function (k) {
      var p = PRF[k];
      if (!p) return;
      NP.da = p.da; NP.ha = p.ha; NP.hd = p.hd; NP.mp = p.mp; NP.mc = p.mc;
      saveNP(); render(); sched(true);
    },
    cfg: function (k, v) {
      v = parseInt(v, 10);
      if (isNaN(v)) return;
      if (k === "da" && inR(v, 0, 7)) NP.da = v;
      else if (k === "ha" && inR(v, 0, 23)) NP.ha = v;
      else if (k === "hd" && inR(v, -1, 23)) NP.hd = v;
      else if (k === "mp" && [0, 5, 10, 15, 30, 60].indexOf(v) >= 0) NP.mp = v;
      else if (k === "mc" && MC.indexOf(v) >= 0) NP.mc = v;
      else return;
      saveNP(); render(); sched(true);
    },
    test: async function () {
      var LN = pl("LocalNotifications");
      if (!LN) return;
      try {
        var pm = await LN.checkPermissions();
        if (pm.display !== "granted") pm = await LN.requestPermissions();
        if (pm.display !== "granted") { alert("Activar las notificaciones de Kardex en los ajustes del teléfono."); return; }
        try { await LN.createChannel({ id: "recordatorios", name: "Recordatorios", importance: 4 }); } catch (e) {}
        await LN.schedule({ notifications: [brand({ id: 9999, title: "Kardex", body: "Aviso de prueba.", channelId: "recordatorios" })] });
      } catch (e) { alert("No se pudo programar el aviso de prueba."); }
    }
  };

  var tEl = null, tTm = 0;
  function toastOff() { clearTimeout(tTm); if (tEl) tEl.style.display = "none"; }
  function toast(msg, ms) {
    try {
      if (!tEl) {
        tEl = document.createElement("div");
        tEl.setAttribute("role", "status");
        tEl.style.cssText = "position:fixed;left:50%;transform:translateX(-50%);bottom:calc(84px + env(safe-area-inset-bottom,0px));max-width:88vw;z-index:140;padding:9px 16px;border-radius:999px;background:var(--card);color:var(--tx);border:1.5px solid var(--ink);font-size:.85rem;font-weight:600;box-shadow:0 4px 16px rgba(0,0,0,.35);pointer-events:none;text-align:center";
        document.body.appendChild(tEl);
      }
      tEl.textContent = msg;
      tEl.style.display = "block";
      clearTimeout(tTm);
      tTm = setTimeout(toastOff, ms || 60000);
    } catch (e) {}
  }
  function toB64(x) {
    return new Promise(function (ok, no) {
      var rd = new FileReader();
      rd.onload = function () { ok(String(rd.result).split(",")[1] || ""); };
      rd.onerror = function () { no(rd.error); };
      rd.readAsDataURL(x instanceof Blob ? x : new Blob([x]));
    });
  }

  async function toDevice(w, fn, mime) {
    var SF = pl("SaveFile"), SH = pl("Share");
    if (SH) {
      try {
        await SH.share({ title: fn, url: w.uri, dialogTitle: "Compartir archivo" });
        return true;
      } catch (e) {
        if (/cancel/i.test(String(e && (e.message || e)))) return false;
      }
    }
    if (SF) {
      var r = await SF.save({ path: w.uri, name: fn, mime: mime || "application/octet-stream" });
      return !!(r && r.saved);
    }
    return false;
  }
  window.NATIVE.save = async function (fn, u8, mime) {
    var FS = pl("Filesystem");
    var w = await FS.writeFile({ path: fn, data: await toB64(u8), directory: "CACHE" });
    if (await toDevice(w, fn, mime)) note("Listo: " + fn, true);
  };

  window.NATIVE.file = async function (fn, u8) {
    var FS = pl("Filesystem"), SH = pl("Share");
    var w = await FS.writeFile({ path: fn, data: await toB64(u8), directory: "CACHE" });
    await SH.share({ title: fn, url: w.uri, dialogTitle: "Guardar archivo" });
    note("Archivo listo: " + fn, true);
  };
  window.NATIVE.fileBlob = async function (fn, blob) {
    var FS = pl("Filesystem"), SH = pl("Share");
    toast("Preparando archivo…");
    try {
      var w = await FS.writeFile({ path: fn, data: await toB64(blob), directory: "CACHE" });
      toastOff();
      await SH.share({ title: fn, url: w.uri, dialogTitle: "Guardar archivo" });
      note("Archivo listo: " + fn, true);
    } catch (e) {
      toastOff();
      if (!/cancel/i.test(String(e && (e.message || e)))) toast("No se pudo abrir el archivo", 3000);
    }
  };

  var AP = pl("App");
  if (AP) {
    AP.addListener("backButton", function () {
      var ov = document.getElementById("ov");
      if (typeof DDP !== "undefined" && DDP) { ddClose(); return; }
      if (ov && ov.style.display !== "none") { cm(); return; }
      if (V.t === "mat" && V.s) { go("mat"); return; }
      if (V.t !== "ini") { go("ini"); return; }
      AP.exitApp();
    });
    AP.addListener("appStateChange", function (s) { if (s && s.isActive) { reprog(false); bars(); } });
  }

  /* MN_V238: copia automática semanal en Documentos. Se revisa al abrir o volver a la app. */
  var autoBusy = false;
  async function autoBk() {
    var FS = pl("Filesystem");
    if (!FS || autoBusy || window.TG) return;
    try {
      if (Date.now() - (+localStorage.getItem("mn_auto") || 0) < 7 * 864e5) return;
      if (!DB.sems.some(function (x) { return x.subs.length || x.fin; })) return;
      autoBusy = true;
      var d = new Date(), p = function (n) { return (n < 10 ? "0" : "") + n; };
      var fn = "kardex-copia-" + d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes()) + ".json";
      var prev = localStorage.getItem("mn_auto_fn");
      await FS.writeFile({ path: fn, data: await backupJSON(), directory: "DOCUMENTS", encoding: "utf8" });
      localStorage.setItem("mn_auto", String(Date.now()));
      localStorage.setItem("mn_auto_fn", fn);
      if (prev && prev !== fn) { try { await FS.deleteFile({ path: prev, directory: "DOCUMENTS" }); } catch (e) {} }
      try { bkOk(); } catch (e) {}
      toast("Copia automática guardada en Documentos", 3000);
    } catch (e) {
      toast("No se pudo guardar la copia automática", 3000);
    } finally { autoBusy = false; }
  }
  setTimeout(autoBk, 6000);
  if (AP) AP.addListener("appStateChange", function (s) { if (s && s.isActive) autoBk(); });

  window.exportData = async function () {
    var FS = pl("Filesystem");
    var fn = "mis-notas-respaldo.json";
    toast("Preparando copia…", 120000);
    try {
      var j = await backupJSON();
      var CH = 2097152, w;
      if (j.length <= CH) {
        w = await FS.writeFile({ path: fn, data: j, directory: "CACHE", encoding: "utf8" });
      } else {
        var i = 0, first = true;
        while (i < j.length) {
          var e2 = Math.min(j.length, i + CH), cc = j.charCodeAt(e2 - 1);
          if (e2 < j.length && cc >= 0xD800 && cc <= 0xDBFF) e2++; /* no partir un par de sustitución */
          var part = j.slice(i, e2);
          if (first) { w = await FS.writeFile({ path: fn, data: part, directory: "CACHE", encoding: "utf8" }); first = false; }
          else await FS.appendFile({ path: fn, data: part, directory: "CACHE", encoding: "utf8" });
          i = e2;
        }
      }
      toastOff();
      if (await toDevice(w, fn, "application/json")) { try { bkOk(); } catch (e3) {} note("Copia lista: " + fn, true); }
    } catch (e) {
      toastOff();
      if (e && /cancel/i.test(String(e.message || e))) return;
      note("No se pudo guardar la copia", false);
    }
  };

  try {
    if (typeof window.backupJSON === "function" && typeof window.fRefs === "function" && typeof window.fGet === "function") {
      window.backupJSON = async function () {
        var o = { ver: 3, cur: S.id, sems: DB.sems }, F = {}, ids = Object.keys(fRefs()), n = 0, k = 0;
        async function worker() {
          while (k < ids.length) {
            var id = ids[k++];
            try {
              var r = await fGet(+id);
              if (r) { F[id] = { n: r.n, t: r.t, d: await toB64(r.b) }; n++; }
            } catch (e) {}
          }
        }
        await Promise.all([worker(), worker(), worker(), worker()]);
        if (n) o.files = F;
        return JSON.stringify(o);
      };
    }

    if (typeof window.patAdd === "function" && typeof window.fPut === "function") {
      window.patAdd = async function (el) {
        var fs = Array.prototype.slice.call(el.files || []);
        el.value = "";
        if (!fs.length) return;
        var total = fs.length, hecho = 0, cola = fs.slice();
        function showErr(m) { try { err(m); } catch (e) {} }
        function prog() { toast(total > 1 ? "Procesando " + hecho + " de " + total + "…" : "Procesando archivo…"); }
        async function uno(f) {
          var rec = null, name = f.name || "archivo";
          if (/^image\//.test(f.type || "") && f.size > 6e5 && typeof window.evPrep === "function") {
            try { var r = await evPrep(f); rec = r.rec; name = r.n; } catch (e) { rec = null; }
          }
          if (!rec) {
            if (f.size > FMAX) { showErr("«" + name + "» pesa más de " + Math.round(FMAX / 1048576) + " MB"); return; }
            rec = { b: f, n: name, t: f.type || "" };
          }
          var id = Date.now() + (++SQ);
          try { await fPut(id, rec); PA.push({ id: id, n: name, s: rec.b.size, t: rec.t || "" }); }
          catch (e) { showErr("No se pudo guardar «" + name + "»"); }
        }
        async function obrero() {
          while (cola.length) {
            var f = cola.shift();
            await uno(f);
            hecho++;
            prog();
          }
        }
        prog();
        try { await Promise.all([obrero(), obrero(), obrero()]); }
        finally { toastOff(); }
        var p = document.getElementById("pat");
        if (p && typeof patHTML === "function") p.innerHTML = patHTML();
      };
    }

    if (typeof window.evAdd === "function" && typeof window.evPrep === "function" && typeof window.fPut === "function") {
      window.evAdd = async function (el) {
        var fs = Array.prototype.slice.call(el.files || []);
        el.value = "";
        if (!fs.length) return;
        var me = document.getElementById("me");
        if (me) me.style.display = "none";
        var total = fs.length, hecho = 0, mal = 0, cola = fs.slice(), w = document.getElementById("evw"), pr = document.createElement("div");
        pr.className = "mu"; pr.style.cssText = "align-self:center";
        function mostrar() {
          var q = document.getElementById("evw");
          if (!q) return;
          q.innerHTML = evHTML();
          if (hecho + mal < total) { pr.textContent = "Procesando " + (hecho + mal) + " de " + total + "…"; q.appendChild(pr); }
        }
        async function guardar(f) {
          var buf = await f.arrayBuffer(), ty = f.type || "", nm = f.name || "foto", f2 = new File([buf], nm, { type: ty }), r;
          try { r = await evPrep(f2); }
          catch (e) { if (f2.size > FMAX) throw e; r = { n: nm, rec: { b: f2, n: nm, t: ty } }; }
          var id = Date.now() + (++SQ);
          await fPut(id, r.rec);
          PA.push({ id: id, n: r.n, s: r.rec.b.size, t: r.rec.t });
        }
        async function uno(f) {
          try { await guardar(f); hecho++; }
          catch (e1) {
            await new Promise(function (ok) { setTimeout(ok, 400); });
            try { await guardar(f); hecho++; } catch (e2) { mal++; }
          }
          mostrar();
        }
        async function obrero() { while (cola.length) await uno(cola.shift()); }
        mostrar();
        var nW = (navigator.deviceMemory || 4) <= 4 ? 1 : 2, ws = [], i;
        for (i = 0; i < nW; i++) ws.push(obrero());
        await Promise.all(ws);
        w = document.getElementById("evw");
        if (w) w.innerHTML = evHTML();
        if (mal) { try { err(mal === 1 ? "No se pudo guardar una foto" : "No se pudieron guardar " + mal + " fotos"); } catch (e) {} }
      };
    }

    if (typeof window.fOpen === "function" && typeof window.fGet === "function") {
      var fOpenOrig = window.fOpen;
      window.fOpen = async function (id) {
        try {
          var r = await fGet(id);
          if (!r) throw 0;
          var fn = String(r.n || "archivo").replace(/[\\\/:*?"<>|]/g, "_");
          NATIVE.fileBlob(fn, r.b);
          return;
        } catch (e) { return fOpenOrig.apply(this, arguments); }
      };
    }

    [["shareSub", "Preparando imagen…"], ["expSem", "Preparando archivo…"]].forEach(function (p) {
      var orig = window[p[0]];
      if (typeof orig !== "function") return;
      window[p[0]] = async function () {
        toast(p[1]);
        try { return await orig.apply(this, arguments); }
        finally { toastOff(); }
      };
    });
  } catch (e) {}

  function otaDb(mode, fn) {
    return new Promise(function (ok, no) {
      var q = indexedDB.open("mn_ota", 1);
      q.onupgradeneeded = function () { q.result.createObjectStore("k"); };
      q.onerror = function () { no(q.error); };
      q.onsuccess = function () {
        var tx = q.result.transaction("k", mode);
        fn(tx.objectStore("k"));
        tx.oncomplete = function () { ok(); };
        tx.onerror = tx.onabort = function () { no(tx.error); };
      };
    });
  }
  function otaMsg(t, good) {
    var e = document.getElementById("otam");
    if (!e) { alert(t); return; }
    e.className = "msg " + (good ? "ok" : "no");
    e.textContent = t;
    e.style.display = "block";
  }
  function xform(h) {
    if (document.querySelector('link[href="fonts/fonts.css"]')) {
      var re = /<link rel="preconnect" href="https:\/\/fonts\.googleapis\.com">[\s\S]*?<\/noscript>/;
      if (re.test(h)) h = h.replace(re, '<link rel="stylesheet" href="fonts/fonts.css">');
      if (h.indexOf("var FNT={") >= 0) h = h.replace("var FNT={", "var FNT={},FNT_OFF={");
    }
    if (h.indexOf('<script src="native.js">') < 0) {
      var i = h.lastIndexOf("</body>");
      h = h.slice(0, i) + '<script src="native.js"><\/script>\n' + h.slice(i);
    }
    return h;
  }
  function otaCard() {
    var o = window.MN_OTA, pre = false, dev = false;
    try { pre = !!localStorage.getItem("mn_preota_data"); dev = localStorage.getItem("mn_dev") === "1"; } catch (e) {}
    var st = o
      ? 'Instalada: <b>' + esc(o.name) + '</b> · ' + new Date(o.at).toLocaleString("es", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })
      : 'Usando la versión de fábrica (la del APK).';
    return '<details class="card cp"' + AJD("u") + '><summary>Actualizar app</summary>' +
      '<p class="mu" style="line-height:1.45">Instala una versión nueva desde un archivo HTML, sin reinstalar el APK. Los datos no se modifican.</p>' +
      '<p class="mu" style="margin-top:10px">' + st + '</p>' +
      (dev ? '<p class="mu" style="font-size:.75rem;opacity:.8;word-break:break-word">Arranque: ' + esc(timing()) + '</p>' +
      '<p class="mu" style="font-size:.75rem;opacity:.8;word-break:break-word">Recepción de archivos: ' + esc(window.MN_SHDBG || "sin datos todavía") + '</p>' : '') +
      '<div id="otam" class="msg no" style="display:none"></div>' +
      '<input type="file" id="otaf" accept=".html,.htm,text/html" style="display:none" onchange="NATIVE.otaPick(this)">' +
      '<div class="row" style="gap:10px;margin-top:14px"><button onclick="document.getElementById(\'otaf\').click()">Elegir archivo</button>' +
      (o ? '<button class="g" onclick="NATIVE.otaOff()">Versión de fábrica</button>' : '') + '</div>' +
      (o && pre ? '<div class="row" style="margin-top:10px"><button class="g" onclick="NATIVE.otaData()">Recuperar datos previos</button></div>' : '') +
      '<p class="mu" style="margin-top:16px;line-height:1.45">Un APK nuevo restaura la versión de fábrica. Si una actualización no abre, se restaura sola. Usar solo archivos propios.</p></details>';
  }
  async function otaFlow(h, name, size) {
    try {
      if (size > 4e6) throw "Archivo demasiado grande.";
      if (!/<\/body>/i.test(h) || h.indexOf("localStorage") < 0 || !/Kardex|Mis notas/.test(h))
        throw "Archivo no válido: no es la app Kardex.";
      if (!confirm("¿Instalar «" + name + "» (" + Math.round(size / 1024) + " KB)?\n\nSe guarda una copia previa de los datos y la app se reinicia.")) return;
      try {
        var dk = (typeof CFG === "object" && CFG && CFG.key) || "notas_v3", cur = localStorage.getItem(dk);
        if (cur) { localStorage.setItem("mn_preota_key", dk); localStorage.setItem("mn_preota_data", cur); }
      } catch (e) {}
      await otaDb("readwrite", function (s) { s.put({ html: xform(h), name: name, size: size, at: Date.now(), base: window.MN_BUILD }, "html"); });
      try { localStorage.setItem("mn_ota_on", "1"); } catch (e) {}
      try { localStorage.setItem("mn_try", "0"); } catch (e) {}
      location.reload();
    } catch (e) {
      otaMsg(typeof e === "string" ? e : "No se pudo instalar la actualización.", false);
    }
  }
  window.NATIVE.otaPick = async function (inp) {
    var f = inp.files && inp.files[0];
    inp.value = "";
    if (!f) return;
    var h;
    try { h = await f.text(); } catch (e) { otaMsg("No se pudo leer el archivo.", false); return; }
    otaFlow(h, f.name, f.size);
  };
  var shBusy = false, shTry = 0, shGot = false;
  async function otaSharedOnce() {
    var SF = pl("SaveFile");
    if (!SF || !SF.getShared) { window.MN_SHDBG = "este APK no trae la función de recibir archivos"; return true; }
    try {
      var r = await SF.getShared();
      if (!(r && r.html) && shGot) return true; /* no pisar el diagnóstico de un archivo ya recibido */
      window.MN_SHDBG = (r && r.html ? "archivo recibido · " : "ningún archivo pendiente · ") + ((r && r.dbg) || "Android no entregó datos");
      if (r && r.html) {
        shGot = true;
        var nm = r.name || "archivo", t = String(r.html).replace(/^\uFEFF/, "").trimStart();
        if (/\.json$/i.test(nm) || (t.charAt(0) === "{" && !/<html|<!doctype/i.test(t.slice(0, 300)))) {
          if (typeof importData === "function") {
            var jr = null, je = "";
            try { jr = JSON.parse(t); } catch (e) { je = (e && e.message) || String(e); }
            if (!jr) { alert("El respaldo «" + nm + "» llegó dañado o incompleto (recibí " + t.length + " caracteres). " + je.slice(0, 120)); return true; }
            try { importData({ target: { files: [new File([r.html], nm, { type: "application/json" })], value: "" } }); }
            catch (e) { alert("No se pudo abrir la copia de respaldo: " + ((e && e.message) || e)); return true; }
            var t0 = Date.now();
            (function esperarPanel() {
              var ov = document.getElementById("ov");
              if (ov && ov.style.display !== "none") return;
              if (Date.now() - t0 < 30000) { setTimeout(esperarPanel, 400); return; }
              alert("Leí «" + nm + "» (" + t.length + " caracteres, " + ((jr.sems && jr.sems.length) || 0) + " semestre(s)) pero la app no abrió el panel de restaurar. Avísame y lo reviso.");
            })();
          } else otaMsg("La app aún no está lista; vuelve a abrir el archivo.", false);
        } else otaFlow(r.html, nm, r.html.length);
      }
      return !!(r && r.html);
    } catch (e) { window.MN_SHDBG = "error: " + ((e && e.message) || e); return false; }
  }
  async function otaShared() {
    if (shBusy) return;
    shBusy = true;
    var got = false;
    try { got = await otaSharedOnce(); } finally { shBusy = false; }
    if (!got && shTry < 5) { shTry++; setTimeout(otaShared, 1200 * shTry); }
  }
  window.addEventListener("mnshared", function () { shTry = 0; shGot = false; otaShared(); });
  document.addEventListener("visibilitychange", function () { if (!document.hidden) { shTry = 3; otaShared(); } });
  setTimeout(otaShared, 1800);
  window.NATIVE.otaOff = async function () {
    if (!confirm("¿Volver a la versión de fábrica? Los datos se conservan.")) return;
    try {
      await otaDb("readwrite", function (s) { s.delete("html"); });
      try { localStorage.removeItem("mn_ota_on"); } catch (e) {}
      try { localStorage.removeItem("mn_try"); } catch (e) {}
      location.reload();
    } catch (e) { otaMsg("No se pudo volver a la versión de fábrica.", false); }
  };
  window.NATIVE.otaData = function () {
    if (!confirm("Reemplaza los datos actuales por la copia guardada antes de la última actualización. Lo registrado después se pierde.\n\n¿Continuar?")) return;
    try {
      localStorage.setItem(localStorage.getItem("mn_preota_key"), localStorage.getItem("mn_preota_data"));
      location.reload();
    } catch (e) { otaMsg("No se pudieron recuperar los datos.", false); }
  };

  try {
    if (localStorage.getItem("mn_ota_fail") === "1") {
      localStorage.removeItem("mn_ota_fail");
      setTimeout(function () { alert("La actualización no abrió; se restauró la versión de fábrica. Datos intactos."); }, 1200);
    }
  } catch (e) {}
  setTimeout(function () {
    var ok = false;
    try { ok = typeof render === "function" && typeof DB === "object" && !!DB && document.getElementById("app").children.length > 0; } catch (e) {}
    if (ok) { try { localStorage.setItem("mn_try", "0"); } catch (e) {} return; }
    if (window.MN_OTA) {
      try { localStorage.removeItem("mn_ota_on"); } catch (e) {}
      otaDb("readwrite", function (s) { s.delete("html"); }).then(function () {
        try { localStorage.removeItem("mn_try"); localStorage.setItem("mn_ota_fail", "1"); } catch (e) {}
        location.reload();
      }).catch(function () {});
    }
  }, 3500);


  var TM = window.MN_T || {};
  function timing() {
    var p = [];
    if (TM.ini != null) p.push("cargador " + TM.ini);
    if (TM.write != null) p.push("app leída " + TM.write);
    if (TM.ready != null) p.push("lista " + TM.ready);
    if (TM.paint != null) p.push("primer dibujo " + TM.paint);
    return p.length ? p.join(" · ") + " ms" : "sin datos";
  }
  function mark(k) { TM[k] = Math.round(performance.now()); window.MN_T = TM; }
  if (document.readyState === "complete") mark("ready"); else window.addEventListener("load", function () { mark("ready"); });
  try { requestAnimationFrame(function () { requestAnimationFrame(function () { mark("paint"); }); }); } catch (e) {}
  function bars() {
    var m = document.querySelector('meta[name="theme-color"]'), c = m && m.getAttribute("content");
    if (!c || !/^#[0-9a-f]{6}$/i.test(c)) return;
    try { localStorage.setItem("mn_bg", c); } catch (e) {}
    var BG = pl("SaveFile");
    try { if (BG && BG.setBg) BG.setBg({ color: c }).catch(function () {}); } catch (e) {}
    var SB = pl("StatusBar");
    if (!SB) return;
    var L = (0.299 * parseInt(c.substr(1, 2), 16) + 0.587 * parseInt(c.substr(3, 2), 16) + 0.114 * parseInt(c.substr(5, 2), 16)) / 255;
    try { SB.setBackgroundColor({ color: c }).catch(function () {}); } catch (e) {}
    try { SB.setStyle({ style: L > 0.6 ? "LIGHT" : "DARK" }).catch(function () {}); } catch (e) {}
  }
  try {
    var mt = document.querySelector('meta[name="theme-color"]');
    if (mt) new MutationObserver(bars).observe(mt, { attributes: true, attributeFilter: ["content"] });
  } catch (e) {}
  setTimeout(bars, 300);

  setTimeout(function () { reprog(false); }, 1500);
})();
