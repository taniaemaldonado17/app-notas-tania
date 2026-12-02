/*
 * calculo.js — Motor de cálculo del cómputo y presupuesto (sin interfaz).
 *
 * Funciona en el navegador (queda disponible como window.CPCalculo) y en Node.js
 * (const CPCalculo = require("./calculo.js")). No depende de ninguna librería.
 *
 * Modelo de datos de un proyecto (ver README.md para el detalle):
 *   {
 *     id: "etapa1",
 *     meta:  { nombre, creado, tc, cargas, coef, gg, ben, imp, rubros: [{ id, n }] },
 *     ins:   [{ c, d, u, t, p, f }],          // insumos: código, descripción, unidad, tipo, precio base, fuente
 *     items: [{ id, r, o, d, u, obs,          // ítems: rubro (id), orden, descripción, unidad, observaciones
 *               apu: [{ c, q }],              //   análisis de precios: código de insumo y cantidad (rendimiento)
 *               med: [{ s, d, n, l, a, h, k }] }] //  mediciones: sector, criterio, cant., largo, ancho, alto, coef.
 *   }
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.CPCalculo = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var TIPOS = { MAT: "Material", MO: "Mano de obra", EQ: "Equipo", SUB: "Subcontrato" };
  var CAMPOS_MEDICION = ["n", "l", "a", "h", "k"];

  function num(v) { var x = +v; return isFinite(x) ? x : 0; }

  /** Índice de insumos por código. */
  function indexarInsumos(ins) {
    var m = {};
    (ins || []).forEach(function (i) { m[i.c] = i; });
    return m;
  }

  /**
   * Precio base ajustado, sin transporte: mano de obra x (1 + cargas); resto x coeficiente de ajuste.
   * Un equipo con costo horario calculado (insumo.eq) usa ese costo (insumo._eq), sin coeficiente:
   * ya sale de precios actuales (valor en USD x tipo de cambio, gasoil, aceite, jornales).
   */
  function precioAjustado(insumo, meta) {
    if (!insumo) return 0;
    if (insumo._eq != null) return insumo._eq;
    var p = num(insumo.p);
    return insumo.t === "MO" ? p * (1 + num(meta && meta.cargas)) : p * (meta && meta.coef != null && meta.coef !== "" ? num(meta.coef) : 1);
  }

  /**
   * Precio de cálculo de un insumo: precio ajustado + recargo de transporte (insumo._tr).
   * El recargo lo calcula aplicarTransporte(); estructura() lo llama antes de calcular.
   */
  function precioCalculo(insumo, meta) {
    if (!insumo) return 0;
    return precioAjustado(insumo, meta) + num(insumo._tr);
  }

  // ---------------------------------------------------------------- transporte
  /*
   * meta.tr = {
   *   obra:  { lat, lng },                       // ubicación del predio
   *   gasoil, aceite,                            // $/litro
   *   hd, vu, int, ha, seg,                      // h/día, vida útil (h), interés anual, h/año, seguro y patente anual
   *   ac,                                        // código del insumo de mano de obra para acopio y manipuleo
   *   veh:   [{ id, d, capT, capM3, hp, usd, kmd, gas, ace, cub, pcub, vcub, rr, ops: [{ c, n }] }],
   *   rutas: [{ id, d, o: { lat, lng }, km, kmRuta, kmRecta, fuente, geo }],
   *   links: [{ id, c, ruta, veh, modo: "carga"|"viajes", carga, viajes, iv, acopio, perd }]
   * }
   * Costo diario de un vehículo (método de la planilla de Transporte):
   *   A e I = V·hd/vu + V·int·hd/(2·ha) · R y R = rr·V·hd/vu · gasoil y aceite = lt/km · km/día · $/lt
   *   cubiertas = n · $ · km/día / vida (km) · seguro y patente = V·seg·hd/ha · operarios = n · hd · $/h (con cargas)
   * Costo por km = costo diario / km recorridos por día.
   */
  var TR_DEF = { gasoil: 0, aceite: 0, hd: 8, vu: 10000, int: 0.12, ha: 2000, seg: 0.02, ac: "AY" };

  function trConfig(meta) {
    var tr = (meta && meta.tr) || {}, out = {};
    Object.keys(TR_DEF).forEach(function (k) { out[k] = (tr[k] === undefined || tr[k] === null || tr[k] === "") ? TR_DEF[k] : tr[k]; });
    out.obra = tr.obra || null; out.veh = tr.veh || []; out.rutas = tr.rutas || []; out.links = tr.links || [];
    return out;
  }

  /** Costo diario abierto y costo por km de un vehículo. */
  function costoVehiculo(v, meta, insMap) {
    var tr = trConfig(meta), V = num(v.usd) * num(meta && meta.tc), hd = num(tr.hd), vu = num(tr.vu), ha = num(tr.ha), kmd = num(v.kmd);
    var o = { valor: V };
    o.aei = vu ? V * hd / vu : 0;
    if (ha) o.aei += V * num(tr.int) * hd / (2 * ha);
    o.rr = vu ? num(v.rr) * V * hd / vu : 0;
    o.gasoil = num(v.gas) * kmd * num(tr.gasoil);
    o.aceite = num(v.ace) * kmd * num(tr.aceite);
    o.cub = num(v.vcub) ? num(v.cub) * num(v.pcub) * kmd / num(v.vcub) : 0;
    o.seg = ha ? V * num(tr.seg) * hd / ha : 0;
    o.mo = 0;
    (v.ops || []).forEach(function (op) { o.mo += num(op.n) * hd * precioAjustado(insMap && insMap[op.c], meta); });
    o.dia = o.aei + o.rr + o.gasoil + o.aceite + o.cub + o.seg + o.mo;
    o.km = kmd ? o.dia / kmd : 0;
    return o;
  }

  /**
   * Costo horario de un equipo (método de "Coef Fijos" de la planilla, por hora):
   *   amortización e intereses = V/vu + V·int/(2·ha) · reparaciones y repuestos = rr·V/vu (75 % para equipos)
   *   gasoil y aceite = lt/h x $/lt · otros ($/h: cubiertas, tren rodante, cuchillas…)
   *   seguro (opcional) = V·seg/ha · operarios = n x $/h (con cargas)
   * eq = { usd, hp, vu, gas, ace, rr, otros, seg (bool), ops: [{ c, n }] }. vu vacío = la vida útil general.
   */
  var EQ_GAS = 0.15, EQ_ACE = 0.003, EQ_RR = 0.75; // lt/HP·h de gasoil (planilla), lt/HP·h de aceite (estimado), R y R
  function costoEquipo(eq, meta, insMap) {
    var tr = trConfig(meta), V = num(eq.usd) * num(meta && meta.tc), vu = num(eq.vu) || num(tr.vu), ha = num(tr.ha);
    var o = { valor: V, vu: vu };
    o.aei = (vu ? V / vu : 0) + (ha ? V * num(tr.int) / (2 * ha) : 0);
    o.rr = vu ? (eq.rr == null || eq.rr === "" ? EQ_RR : num(eq.rr)) * V / vu : 0;
    o.gasoil = num(eq.gas) * num(tr.gasoil);
    o.aceite = num(eq.ace) * num(tr.aceite);
    o.otros = num(eq.otros);
    o.seg = eq.seg && ha ? V * num(tr.seg) / ha : 0;
    o.mo = 0;
    (eq.ops || []).forEach(function (op) { var m = insMap && insMap[op.c]; if (m && m._eq == null) o.mo += num(op.n) * precioAjustado(m, meta); });
    o.hora = o.aei + o.rr + o.gasoil + o.aceite + o.otros + o.seg + o.mo;
    return o;
  }
  /** Deja en cada equipo con costo calculado su costo por hora (insumo._eq, no se guarda). */
  function aplicarEquipos(proyecto) {
    var meta = proyecto.meta || {}, insMap = indexarInsumos(proyecto.ins), out = {};
    (proyecto.ins || []).forEach(function (i) { delete i._eq; });
    (proyecto.ins || []).forEach(function (i) { if (i.t === "EQ" && i.eq) { out[i.c] = costoEquipo(i.eq, meta, insMap); i._eq = out[i.c].hora; } });
    return out;
  }

  /** Cantidad total de cada insumo en la obra: suma de cantidad del ítem x rendimiento. */
  function cantidadesEnObra(proyecto) {
    var out = {};
    (proyecto.items || []).forEach(function (it) {
      var q = 0;
      (it.med || []).forEach(function (m) { q += parcialMedicion(m); });
      (it.apu || []).forEach(function (l) { out[l.c] = (out[l.c] || 0) + q * num(l.q); });
    });
    return out;
  }

  /**
   * Calcula el transporte del proyecto. Para cada insumo transportado:
   *   km por viaje = km del recorrido x (2 si cuenta la vuelta vacía) · costo del viaje = $/km del vehículo x km por viaje
   *   modo "carga":  transporte por unidad = costo del viaje / unidades que lleva cada viaje
   *   modo "viajes": transporte por unidad = viajes x costo del viaje / cantidad del insumo en toda la obra
   *                  (traslado de un equipo: se prorratea en sus horas de uso)
   *   recargo = (precio ajustado + transporte + acopio) x (1 + pérdida) − precio ajustado
   * Devuelve { veh: { id: costo }, links: [detalle], porInsumo: { código: recargo } }.
   */
  function transporte(proyecto) {
    var meta = proyecto.meta || {}, tr = trConfig(meta), insMap = indexarInsumos(proyecto.ins);
    var veh = {}, rutas = {}, porInsumo = {}, cant = null;
    tr.veh.forEach(function (v) { veh[v.id] = costoVehiculo(v, meta, insMap); });
    tr.rutas.forEach(function (r) { rutas[r.id] = r; });
    var acopioH = precioAjustado(insMap[tr.ac], meta);
    var links = tr.links.map(function (l) {
      var i = insMap[l.c], r = rutas[l.ruta], cv = veh[l.veh], d = { link: l, errores: [] };
      if (!i) d.errores.push("el insumo " + (l.c || "(sin elegir)") + " no existe");
      if (!r) d.errores.push("falta elegir el recorrido"); else if (!num(r.km)) d.errores.push("el recorrido “" + (r.d || "") + "” tiene 0 km");
      if (!cv) d.errores.push("falta elegir el vehículo"); else if (!cv.km) d.errores.push("el vehículo no tiene costo por km (revisá valor, km por día y precios)");
      d.kmViaje = r ? num(r.km) * (l.iv === false ? 1 : 2) : 0;
      d.costoViaje = cv ? cv.km * d.kmViaje : 0;
      if (l.modo === "viajes") {
        if (!cant) cant = cantidadesEnObra(proyecto);
        d.cantidadObra = cant[l.c] || 0; d.total = num(l.viajes) * d.costoViaje;
        d.transp = d.cantidadObra ? d.total / d.cantidadObra : 0;
        if (i && !d.cantidadObra) d.errores.push("el insumo no se usa en ningún ítem con cantidad, no hay en qué prorratear el traslado");
      } else {
        d.transp = num(l.carga) ? d.costoViaje / num(l.carga) : 0;
        if (i && !num(l.carga)) d.errores.push("falta la cantidad que lleva cada viaje");
      }
      d.acopio = num(l.acopio) * acopioH;
      d.base = precioAjustado(i, meta);
      d.recargo = (d.base + d.transp + d.acopio) * (1 + num(l.perd)) - d.base;
      d.puesto = d.base + d.recargo;
      if (i) porInsumo[l.c] = (porInsumo[l.c] || 0) + d.recargo;
      return d;
    });
    return { config: tr, veh: veh, links: links, porInsumo: porInsumo };
  }

  /** Deja en cada insumo su recargo de transporte (insumo._tr, no se guarda). Devuelve el cálculo de transporte. */
  function aplicarTransporte(proyecto) {
    var eqs = aplicarEquipos(proyecto), t = transporte(proyecto);
    t.equipos = eqs;
    (proyecto.ins || []).forEach(function (i) { if (t.porInsumo[i.c]) i._tr = t.porInsumo[i.c]; else delete i._tr; });
    return t;
  }

  /** Parcial de una medición: producto de los campos cargados (los vacíos no intervienen). Sin campos = 0. */
  function parcialMedicion(m) {
    var any = false, p = 1;
    CAMPOS_MEDICION.forEach(function (k) {
      var v = m[k];
      if (v !== null && v !== undefined && v !== "") { any = true; p *= num(v); }
    });
    return any ? p : 0;
  }

  /** Cantidad, precio unitario abierto (materiales / mano de obra / equipos y subcontratos) y subtotal de un ítem. */
  function calcularItem(item, insMap, meta) {
    var q = 0, mat = 0, mo = 0, eq = 0;
    (item.med || []).forEach(function (m) { q += parcialMedicion(m); });
    (item.apu || []).forEach(function (l) {
      var i = insMap[l.c];
      if (!i) return;
      var v = num(l.q) * precioCalculo(i, meta);
      if (i.t === "MAT") mat += v; else if (i.t === "MO") mo += v; else eq += v;
    });
    var pu = mat + mo + eq;
    return { q: q, mat: mat, mo: mo, eq: eq, pu: pu, sub: q * pu };
  }

  /**
   * Arma la estructura ordenada del presupuesto y numera los ítems.
   * El código de cada ítem es "<n° de rubro>.<n° de ítem con 2 dígitos>" según el orden: nunca se repite.
   * Devuelve { rubros: [{ id, n, numero, subtotal, items: [{ item, codigo, calc }] }], total, insMap }.
   */
  function estructura(proyecto) {
    var meta = proyecto.meta || {};
    var tr = aplicarTransporte(proyecto);
    var insMap = indexarInsumos(proyecto.ins);
    var rubros = (meta.rubros || []).map(function (r, k) { return { id: r.id, n: r.n, numero: k + 1, subtotal: 0, items: [] }; });
    var porId = {};
    rubros.forEach(function (r) { porId[r.id] = r; });
    var sueltos = [];
    (proyecto.items || []).forEach(function (it) { (porId[it.r] ? porId[it.r].items : sueltos).push({ item: it }); });
    if (sueltos.length && rubros.length) Array.prototype.push.apply(rubros[rubros.length - 1].items, sueltos);
    var total = 0;
    rubros.forEach(function (r) {
      r.items.sort(function (a, b) { return (num(a.item.o) - num(b.item.o)) || String(a.item.id).localeCompare(String(b.item.id)); });
      r.items.forEach(function (x, k) {
        x.codigo = r.numero + "." + String(k + 1).padStart(2, "0");
        x.calc = calcularItem(x.item, insMap, meta);
        r.subtotal += x.calc.sub;
      });
      total += r.subtotal;
    });
    return { rubros: rubros, total: total, insMap: insMap, transporte: tr };
  }

  /** Precio de venta: costo-costo x (1 + GG) x (1 + beneficio) x (1 + impuestos). */
  function precioVenta(total, meta) {
    var gg = num(meta.gg), ben = num(meta.ben), imp = num(meta.imp);
    var s1 = total * (1 + gg), s2 = s1 * (1 + ben), precio = s2 * (1 + imp);
    return { gastosGenerales: total * gg, subtotal1: s1, beneficio: s1 * ben, subtotal2: s2, impuestos: s2 * imp, precio: precio, coeficiente: total ? precio / total : 0 };
  }

  /** Controles de consistencia. Devuelve [{ nivel: "error"|"aviso", texto, itemId? }]. */
  function verificar(proyecto) {
    var st = estructura(proyecto), out = [], usos = usosDeInsumos(proyecto);
    st.rubros.forEach(function (r) {
      if (!r.items.length) out.push({ nivel: "aviso", texto: "El rubro " + r.numero + " “" + r.n + "” no tiene ítems." });
      r.items.forEach(function (x) {
        var it = x.item, c = x.calc, L = x.codigo + " " + it.d;
        if (!String(it.d || "").trim()) out.push({ nivel: "error", texto: "El ítem " + x.codigo + " no tiene descripción.", itemId: it.id });
        if (!(it.apu || []).length) out.push({ nivel: "error", texto: L + ": no tiene análisis de precios (P.U. = 0).", itemId: it.id });
        (it.apu || []).forEach(function (l) {
          if (!st.insMap[l.c]) out.push({ nivel: "error", texto: L + ": usa el insumo " + l.c + ", que no existe en Insumos.", itemId: it.id });
          else if (!num(l.q)) out.push({ nivel: "aviso", texto: L + ": el insumo " + l.c + " tiene cantidad 0.", itemId: it.id });
        });
        if (!(it.med || []).length) out.push({ nivel: "error", texto: L + ": no tiene mediciones (cantidad 0).", itemId: it.id });
        else if (!c.q) out.push({ nivel: "aviso", texto: L + ": la cantidad da 0.", itemId: it.id });
        if ((it.apu || []).length && !c.pu) out.push({ nivel: "aviso", texto: L + ": el precio unitario da 0.", itemId: it.id });
      });
    });
    (proyecto.ins || []).forEach(function (i) {
      if (usos[i.c] && !num(i.p)) out.push({ nivel: "aviso", texto: "El insumo " + i.c + " (" + i.d + ") tiene precio 0 y se usa en " + usos[i.c].length + " ítem(s)." });
    });
    var T = st.transporte;
    T.links.forEach(function (d) {
      if (d.errores.length) out.push({ nivel: "aviso", texto: "Transporte de " + (d.link.c || "(insumo sin elegir)") + ": " + d.errores.join("; ") + "." });
    });
    Object.keys(T.equipos || {}).forEach(function (c) {
      var e = T.equipos[c];
      if (!e.valor) out.push({ nivel: "aviso", texto: "El equipo " + c + " tiene costo horario calculado pero sin valor (USD) o con tipo de cambio 0." });
    });
    if (Object.keys(T.equipos || {}).length && !num(T.config.gasoil)) out.push({ nivel: "aviso", texto: "Costo horario de equipos: falta el precio del litro de gasoil (pestaña Transporte)." });
    if (T.links.length) {
      if (!num(T.config.gasoil)) out.push({ nivel: "aviso", texto: "Transporte: falta el precio del litro de gasoil." });
      if (!num(T.config.aceite)) out.push({ nivel: "aviso", texto: "Transporte: falta el precio del litro de aceite." });
      if (!num(proyecto.meta && proyecto.meta.tc)) out.push({ nivel: "aviso", texto: "Transporte: el tipo de cambio es 0, así que el valor de los vehículos (en USD) da 0." });
    }
    var cuenta = {};
    (proyecto.ins || []).forEach(function (i) { cuenta[i.c] = (cuenta[i.c] || 0) + 1; });
    Object.keys(cuenta).forEach(function (c) { if (cuenta[c] > 1) out.push({ nivel: "error", texto: "El código de insumo " + c + " está repetido " + cuenta[c] + " veces." }); });
    return out;
  }

  /** Para cada código de insumo, la lista de ids de ítems que lo usan. */
  function usosDeInsumos(proyecto) {
    var u = {};
    (proyecto.items || []).forEach(function (it) {
      (it.apu || []).forEach(function (l) {
        u[l.c] = u[l.c] || [];
        if (u[l.c].indexOf(it.id) < 0) u[l.c].push(it.id);
      });
    });
    return u;
  }

  /** Resumen plano del presupuesto, útil para pasar a otro sistema. */
  function planilla(proyecto) {
    var st = estructura(proyecto);
    var filas = [];
    st.rubros.forEach(function (r) {
      filas.push({ tipo: "rubro", codigo: String(r.numero), descripcion: r.n, subtotal: r.subtotal });
      r.items.forEach(function (x) {
        filas.push({ tipo: "item", codigo: x.codigo, descripcion: x.item.d, unidad: x.item.u, cantidad: x.calc.q,
          puMateriales: x.calc.mat, puManoObra: x.calc.mo, puEquipos: x.calc.eq, puTotal: x.calc.pu, subtotal: x.calc.sub, observaciones: x.item.obs || "" });
      });
    });
    return { proyecto: (proyecto.meta || {}).nombre, total: st.total, venta: precioVenta(st.total, proyecto.meta || {}), filas: filas };
  }

  return {
    TIPOS: TIPOS, CAMPOS_MEDICION: CAMPOS_MEDICION,
    indexarInsumos: indexarInsumos, precioCalculo: precioCalculo, precioAjustado: precioAjustado, parcialMedicion: parcialMedicion,
    TR_DEF: TR_DEF, EQ_GAS: EQ_GAS, EQ_ACE: EQ_ACE, EQ_RR: EQ_RR, costoEquipo: costoEquipo, aplicarEquipos: aplicarEquipos, trConfig: trConfig, costoVehiculo: costoVehiculo, cantidadesEnObra: cantidadesEnObra,
    transporte: transporte, aplicarTransporte: aplicarTransporte,
    calcularItem: calcularItem, estructura: estructura, precioVenta: precioVenta,
    verificar: verificar, usosDeInsumos: usosDeInsumos, planilla: planilla
  };
});
