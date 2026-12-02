/**
 * Cómputo y presupuesto costo-costo: cálculo puro (sin base de datos), igual
 * que la planilla Excel de cómputo y presupuesto.
 *
 *   precio de cálculo del insumo = base × (1 + cargas sociales)   si es MO
 *                                = base × coeficiente de ajuste   si no
 *   P.U. del ítem por tipo        = Σ cantidad × precio de cálculo
 *                                   (EQ y SUB van juntos en "equipos")
 *   cantidad del ítem             = Σ parciales de sus mediciones
 *   parcial de una medición       = producto de los factores cargados
 *   subtotal                      = cantidad × P.U. total
 *
 *   Equipos con costo horario calculado: ese costo (sin coeficiente) en vez del precio base.
 *   Insumos transportados: + recargo de transporte, acopio y pérdida (calcularTransporte).
 *
 * Sin imports a propósito: se testea con `node --test` (ver *.test.ts).
 */

export const TIPOS_INSUMO = ['MO', 'MAT', 'EQ', 'SUB'] as const
export type TipoInsumo = (typeof TIPOS_INSUMO)[number]

export const NOMBRES_TIPO: Record<TipoInsumo, string> = {
  MO: 'Mano de obra',
  MAT: 'Materiales',
  EQ: 'Equipos',
  SUB: 'Subcontratos',
}

export const FACTORES_MEDICION = ['cant', 'largo', 'ancho', 'alto', 'coef'] as const
export type FactorMedicion = (typeof FACTORES_MEDICION)[number]

export type Parametros = {
  tipoCambio: number | null
  cargasSociales: number
  coefAjuste: number
  superficieCubierta: number | null
  superficiePredio: number | null
  /** Transporte hasta la obra (ver más abajo). */
  transporte?: Transporte | null
}

/** codigo: needed for transport and equipment costs (they refer to insumos by code); equipo: hourly cost config. */
export type InsumoIn = { id: string; tipo: string; precioBase: number; codigo?: string; equipo?: Equipo | null }
export type RubroIn = { id: string; numero: number; descripcion: string; position: number }
export type ItemIn = {
  id: string
  rubroId: string
  codigo: string
  descripcion: string
  unidad: string | null
  observaciones: string | null
  position: number
}
export type ApuIn = { itemId: string; insumoId: string; cantidad: number }
export type MedicionIn = { itemId: string } & Record<FactorMedicion, number | null>

export type ItemCalc = ItemIn & {
  cantidad: number
  mediciones: number
  puMat: number
  puMo: number
  puEq: number
  puTotal: number
  subtotal: number
  incidencia: number
}

export type RubroCalc = RubroIn & {
  items: ItemCalc[]
  total: number
  totalUsd: number | null
  incidencia: number
}

export type PresupuestoCalc = {
  rubros: RubroCalc[]
  total: number
  totalUsd: number | null
  porM2Cubierto: number | null
  porM2Predio: number | null
  cantidadItems: number
}

export function precioCalculo(tipo: string, precioBase: number | null, cargasSociales: number, coefAjuste: number): number {
  const base = precioBase ?? 0
  if (tipo === 'MO') return base * (1 + (cargasSociales ?? 0))
  return base * (coefAjuste ?? 1)
}

/** Producto de los factores cargados; los vacíos no cuentan (como PRODUCT() en Excel). */
export function parcialMedicion(m: Record<FactorMedicion, number | null | undefined>): number {
  const factores = FACTORES_MEDICION.map((f) => m[f]).filter((v): v is number => v !== null && v !== undefined)
  if (factores.length === 0) return 0
  return factores.reduce((a, b) => a * b, 1)
}

/* ------------------------------------------------------------------ */
/* Transporte hasta la obra y costo horario de equipos                  */
/* (mismo método que js/calculo.js de la app de cómputo y presupuesto)  */
/* ------------------------------------------------------------------ */

type N = number | null | undefined
export type Punto = { lat: number; lng: number }
/** A labour insumo (by code) and how many of them. */
export type Operario = { c: string; n?: N }
export type Vehiculo = {
  id: string
  d?: string
  capT?: N
  capM3?: N
  hp?: N
  /** Value in USD (× exchange rate). */
  usd?: N
  /** Km per day. */
  kmd?: N
  /** Litres per km. */
  gas?: N
  ace?: N
  /** Tyres: how many, price each, life in km. */
  cub?: N
  pcub?: N
  vcub?: N
  /** Repairs and spare parts, fraction of the amortization. */
  rr?: N
  ops?: Operario[]
}
export type Ruta = {
  id: string
  d?: string
  o?: Punto | null
  /** Km used (one way). */
  km?: N
  kmRuta?: N
  kmRecta?: N
  fuente?: string
  geo?: [number, number][] | null
}
export type InsumoTransportado = {
  id: string
  /** Insumo code. */
  c: string
  ruta?: string
  veh?: string
  /** carga: trip cost ÷ load per trip; viajes: fixed trips prorated over the insumo's quantity in the whole work. */
  modo?: 'carga' | 'viajes'
  carga?: N
  viajes?: N
  /** Count the (empty) return trip; true unless false. */
  iv?: boolean
  /** Labour hours of stockpiling and handling per unit. */
  acopio?: N
  /** Loss, fraction. */
  perd?: N
  auto?: boolean
}
export type Transporte = {
  obra?: Punto | null
  /** $/litre */
  gasoil?: N
  aceite?: N
  /** Hours per day, life (h), yearly interest, hours per year, insurance and licence (yearly fraction of the value). */
  hd?: N
  vu?: N
  int?: N
  ha?: N
  seg?: N
  /** Labour insumo code for stockpiling and handling. */
  ac?: string
  veh?: Vehiculo[]
  rutas?: Ruta[]
  links?: InsumoTransportado[]
}
/** Hourly cost of a piece of equipment ("Coef Fijos" method). vu empty = the general life. */
export type Equipo = {
  usd?: N
  hp?: N
  vu?: N
  /** Litres per hour. */
  gas?: N
  ace?: N
  rr?: N
  /** Other $/h (tyres, blades…). */
  otros?: N
  seg?: boolean
  /** Fuel and oil follow the power until edited. */
  auto?: boolean
  /** Name in the CyP spreadsheet's list it was taken from. */
  ref?: string
  /** Price typed by hand before (the app's field; here precioBase keeps it). */
  pManual?: N
  ops?: Operario[]
}

export const TR_DEF = { gasoil: 0, aceite: 0, hd: 8, vu: 10000, int: 0.12, ha: 2000, seg: 0.02, ac: 'AY' }
/** lt/HP·h of diesel (spreadsheet), lt/HP·h of oil (estimate), repairs as a fraction of the amortization. */
export const EQ_GAS = 0.15
export const EQ_ACE = 0.003
export const EQ_RR = 0.75

const nz = (v: unknown): number => {
  const x = Number(v)
  return Number.isFinite(x) ? x : 0
}
const vacio = (v: unknown) => v === undefined || v === null || v === ''

export type ConfigTransporte = {
  gasoil: number
  aceite: number
  hd: number
  vu: number
  int: number
  ha: number
  seg: number
  ac: string
  obra: Punto | null
  veh: Vehiculo[]
  rutas: Ruta[]
  links: InsumoTransportado[]
}

/** Transport config with the spreadsheet's defaults filled in. */
export function trConfig(tr: Transporte | null | undefined): ConfigTransporte {
  const t = tr ?? {}
  return {
    gasoil: vacio(t.gasoil) ? TR_DEF.gasoil : nz(t.gasoil),
    aceite: vacio(t.aceite) ? TR_DEF.aceite : nz(t.aceite),
    hd: vacio(t.hd) ? TR_DEF.hd : nz(t.hd),
    vu: vacio(t.vu) ? TR_DEF.vu : nz(t.vu),
    int: vacio(t.int) ? TR_DEF.int : nz(t.int),
    ha: vacio(t.ha) ? TR_DEF.ha : nz(t.ha),
    seg: vacio(t.seg) ? TR_DEF.seg : nz(t.seg),
    ac: vacio(t.ac) ? TR_DEF.ac : String(t.ac),
    obra: t.obra ?? null,
    veh: t.veh ?? [],
    rutas: t.rutas ?? [],
    links: t.links ?? [],
  }
}

export type CostoVehiculo = {
  valor: number
  aei: number
  rr: number
  gasoil: number
  aceite: number
  cub: number
  seg: number
  mo: number
  dia: number
  km: number
}
export type CostoEquipo = {
  valor: number
  vu: number
  aei: number
  rr: number
  gasoil: number
  aceite: number
  otros: number
  seg: number
  mo: number
  hora: number
}

type PrecioLabor = (codigo: string) => number

/**
 * Daily cost of a vehicle (spreadsheet's Transporte sheet):
 *   A e I = V·hd/vu + V·int·hd/(2·ha) · R y R = rr·V·hd/vu · fuel and oil = lt/km · km/day · $/lt
 *   tyres = n · $ · km/day / life · insurance = V·seg·hd/ha · operators = n · hd · $/h (with social charges)
 * Cost per km = daily cost / km per day.
 */
export function costoVehiculo(v: Vehiculo, cfg: ConfigTransporte, tipoCambio: number | null, precio: PrecioLabor): CostoVehiculo {
  const V = nz(v.usd) * nz(tipoCambio)
  const { hd, vu, ha } = cfg
  const kmd = nz(v.kmd)
  let aei = vu ? (V * hd) / vu : 0
  if (ha) aei += (V * cfg.int * hd) / (2 * ha)
  const rr = vu ? (nz(v.rr) * V * hd) / vu : 0
  const gasoil = nz(v.gas) * kmd * cfg.gasoil
  const aceite = nz(v.ace) * kmd * cfg.aceite
  const cub = nz(v.vcub) ? (nz(v.cub) * nz(v.pcub) * kmd) / nz(v.vcub) : 0
  const seg = ha ? (V * cfg.seg * hd) / ha : 0
  let mo = 0
  for (const op of v.ops ?? []) mo += nz(op.n) * hd * precio(op.c)
  const dia = aei + rr + gasoil + aceite + cub + seg + mo
  return { valor: V, aei, rr, gasoil, aceite, cub, seg, mo, dia, km: kmd ? dia / kmd : 0 }
}

/**
 * Hourly cost of a piece of equipment ("Coef Fijos" method, per hour):
 *   A e I = V/vu + V·int/(2·ha) · R y R = rr·V/vu (75 % by default) · fuel and oil = lt/h × $/lt
 *   + other $/h + insurance (optional) V·seg/ha + operators n × $/h (with social charges)
 * precio(code) returns null for an operator that doesn't count (unknown, or itself a computed equipment).
 */
export function costoEquipo(eq: Equipo, cfg: ConfigTransporte, tipoCambio: number | null, precio: (c: string) => number | null): CostoEquipo {
  const V = nz(eq.usd) * nz(tipoCambio)
  const vu = nz(eq.vu) || cfg.vu
  const ha = cfg.ha
  const aei = (vu ? V / vu : 0) + (ha ? (V * cfg.int) / (2 * ha) : 0)
  const rr = vu ? ((vacio(eq.rr) ? EQ_RR : nz(eq.rr)) * V) / vu : 0
  const gasoil = nz(eq.gas) * cfg.gasoil
  const aceite = nz(eq.ace) * cfg.aceite
  const otros = nz(eq.otros)
  const seg = eq.seg && ha ? (V * cfg.seg) / ha : 0
  let mo = 0
  for (const op of eq.ops ?? []) {
    const p = precio(op.c)
    if (p !== null) mo += nz(op.n) * p
  }
  return { valor: V, vu, aei, rr, gasoil, aceite, otros, seg, mo, hora: aei + rr + gasoil + aceite + otros + seg + mo }
}

export type DetalleTransporte = {
  link: InsumoTransportado
  /** Id of the transported insumo (null if the code doesn't exist). */
  insumoId: string | null
  errores: string[]
  kmViaje: number
  costoViaje: number
  /** "viajes" mode: insumo quantity in the whole work, and cost of all trips. */
  cantidadObra: number
  total: number
  transp: number
  acopio: number
  base: number
  recargo: number
  puesto: number
}

export type PrecioInsumo = {
  /** Base adjusted (social charges or coefficient), or the computed hourly cost. */
  ajustado: number
  /** Computed hourly cost (equipment with `equipo`), else null. */
  equipo: number | null
  /** Transport, stockpiling and loss surcharge. */
  transporte: number
  /** Price used in the analyses = ajustado + transporte. */
  precio: number
}

export type CalculoTransporte = {
  config: ConfigTransporte
  veh: Record<string, CostoVehiculo>
  links: DetalleTransporte[]
  /** By insumo id. */
  equipos: Record<string, CostoEquipo>
  precios: Map<string, PrecioInsumo>
}

/**
 * Prices of every insumo with the equipment hourly costs and the transport surcharge:
 *   km per trip = route km × (2 if the return counts) · trip cost = vehicle $/km × km per trip
 *   "carga":  transport per unit = trip cost / units carried per trip
 *   "viajes": transport per unit = trips × trip cost / quantity of the insumo in the whole work
 *   surcharge = (adjusted price + transport + stockpiling) × (1 + loss) − adjusted price
 */
export function calcularTransporte(
  params: Pick<Parametros, 'tipoCambio' | 'cargasSociales' | 'coefAjuste' | 'transporte'>,
  insumos: InsumoIn[],
  apu: ApuIn[],
  mediciones: MedicionIn[]
): CalculoTransporte {
  const cfg = trConfig(params.transporte)
  const tc = params.tipoCambio
  const porCodigo = new Map<string, InsumoIn>()
  for (const i of insumos) {
    const c = i.codigo ?? i.id
    if (!porCodigo.has(c)) porCodigo.set(c, i)
  }
  const basico = (i: InsumoIn | undefined) => (i ? precioCalculo(i.tipo, i.precioBase, params.cargasSociales, params.coefAjuste) : 0)

  // Equipment hourly costs, in order (an operator that is an already computed equipment doesn't count, as in the app).
  const equipos: Record<string, CostoEquipo> = {}
  const horaPorId = new Map<string, number>()
  for (const i of insumos) {
    if (i.tipo !== 'EQ' || !i.equipo) continue
    const c = costoEquipo(i.equipo, cfg, tc, (cod) => {
      const m = porCodigo.get(cod)
      return !m || horaPorId.has(m.id) ? null : basico(m)
    })
    equipos[i.id] = c
    horaPorId.set(i.id, c.hora)
  }
  const ajustado = (i: InsumoIn | undefined) => (!i ? 0 : (horaPorId.get(i.id) ?? basico(i)))
  const ajustadoCodigo = (c: string) => ajustado(porCodigo.get(c))

  const veh: Record<string, CostoVehiculo> = {}
  for (const v of cfg.veh) veh[v.id] = costoVehiculo(v, cfg, tc, ajustadoCodigo)
  const rutas = new Map(cfg.rutas.map((r) => [r.id, r]))
  const acopioH = ajustadoCodigo(cfg.ac)

  let cantidades: Map<string, number> | null = null
  const cantidadEnObra = (insumoId: string) => {
    if (!cantidades) {
      const qItem = new Map<string, number>()
      for (const m of mediciones) qItem.set(m.itemId, (qItem.get(m.itemId) ?? 0) + parcialMedicion(m))
      cantidades = new Map()
      for (const l of apu) cantidades.set(l.insumoId, (cantidades.get(l.insumoId) ?? 0) + (qItem.get(l.itemId) ?? 0) * nz(l.cantidad))
    }
    return cantidades.get(insumoId) ?? 0
  }

  const recargos = new Map<string, number>()
  const links = cfg.links.map((l): DetalleTransporte => {
    const i = porCodigo.get(l.c)
    const r = l.ruta ? rutas.get(l.ruta) : undefined
    const cv = l.veh ? veh[l.veh] : undefined
    const errores: string[] = []
    if (!i) errores.push(`el insumo ${l.c || '(sin elegir)'} no existe`)
    if (!r) errores.push('falta elegir el recorrido')
    else if (!nz(r.km)) errores.push(`el recorrido «${r.d ?? ''}» tiene 0 km`)
    if (!cv) errores.push('falta elegir el vehículo')
    else if (!cv.km) errores.push('el vehículo no tiene costo por km (revisá valor, km por día y precios)')
    const kmViaje = r ? nz(r.km) * (l.iv === false ? 1 : 2) : 0
    const costoViaje = cv ? cv.km * kmViaje : 0
    let cantidadObra = 0
    let total = 0
    let transp: number
    if (l.modo === 'viajes') {
      cantidadObra = i ? cantidadEnObra(i.id) : 0
      total = nz(l.viajes) * costoViaje
      transp = cantidadObra ? total / cantidadObra : 0
      if (i && !cantidadObra) errores.push('el insumo no se usa en ningún ítem con cantidad, no hay en qué prorratear el traslado')
    } else {
      transp = nz(l.carga) ? costoViaje / nz(l.carga) : 0
      if (i && !nz(l.carga)) errores.push('falta la cantidad que lleva cada viaje')
    }
    const acopio = nz(l.acopio) * acopioH
    const base = ajustado(i)
    const recargo = (base + transp + acopio) * (1 + nz(l.perd)) - base
    if (i) recargos.set(i.id, (recargos.get(i.id) ?? 0) + recargo)
    return { link: l, insumoId: i?.id ?? null, errores, kmViaje, costoViaje, cantidadObra, total, transp, acopio, base, recargo, puesto: base + recargo }
  })

  const precios = new Map<string, PrecioInsumo>()
  for (const i of insumos) {
    const a = ajustado(i)
    const t = recargos.get(i.id) ?? 0
    precios.set(i.id, { ajustado: a, equipo: horaPorId.get(i.id) ?? null, transporte: t, precio: a + t })
  }
  return { config: cfg, veh, links, equipos, precios }
}

/**
 * Keeps transport and equipment references when an insumo code changes
 * (they refer to insumos by code). Returns null when nothing changes.
 */
export function renombrarEnTransporte(tr: Transporte | null | undefined, viejo: string, nuevo: string): Transporte | null {
  if (!tr) return null
  let cambio = false
  const op = (o: Operario) => (o.c === viejo ? ((cambio = true), { ...o, c: nuevo }) : o)
  const t: Transporte = {
    ...tr,
    links: tr.links?.map((l) => (l.c === viejo ? ((cambio = true), { ...l, c: nuevo }) : l)),
    veh: tr.veh?.map((v) => (v.ops ? { ...v, ops: v.ops.map(op) } : v)),
  }
  if (tr.ac === viejo) {
    t.ac = nuevo
    cambio = true
  }
  return cambio ? t : null
}
export function renombrarEnEquipo(eq: Equipo | null | undefined, viejo: string, nuevo: string): Equipo | null {
  if (!eq?.ops?.some((o) => o.c === viejo)) return null
  return { ...eq, ops: eq.ops.map((o) => (o.c === viejo ? { ...o, c: nuevo } : o)) }
}
/** Drops the transport rows of a deleted insumo. Null when nothing changes. */
export function quitarDeTransporte(tr: Transporte | null | undefined, codigo: string): Transporte | null {
  if (!tr?.links?.some((l) => l.c === codigo)) return null
  return { ...tr, links: tr.links.filter((l) => l.c !== codigo) }
}

function grupoPU(tipo: string): 'puMat' | 'puMo' | 'puEq' {
  if (tipo === 'MO') return 'puMo'
  if (tipo === 'MAT') return 'puMat'
  return 'puEq'
}

export function calcular(
  params: Parametros,
  insumos: InsumoIn[],
  rubros: RubroIn[],
  items: ItemIn[],
  apu: ApuIn[],
  mediciones: MedicionIn[]
): PresupuestoCalc {
  const { precios } = calcularTransporte(params, insumos, apu, mediciones)
  const precioInsumo = new Map<string, { tipo: string; precio: number }>()
  for (const ins of insumos) precioInsumo.set(ins.id, { tipo: ins.tipo, precio: precios.get(ins.id)?.precio ?? 0 })

  const pu = new Map<string, { puMat: number; puMo: number; puEq: number }>()
  for (const linea of apu) {
    const ins = precioInsumo.get(linea.insumoId)
    if (!ins) continue
    const acc = pu.get(linea.itemId) ?? { puMat: 0, puMo: 0, puEq: 0 }
    acc[grupoPU(ins.tipo)] += (linea.cantidad ?? 0) * ins.precio
    pu.set(linea.itemId, acc)
  }

  const cantidades = new Map<string, { total: number; n: number }>()
  for (const m of mediciones) {
    const acc = cantidades.get(m.itemId) ?? { total: 0, n: 0 }
    acc.total += parcialMedicion(m)
    acc.n += 1
    cantidades.set(m.itemId, acc)
  }

  const porRubro = new Map<string, ItemCalc[]>()
  const ordenados = [...items].sort((a, b) => a.position - b.position)
  for (const item of ordenados) {
    const p = pu.get(item.id) ?? { puMat: 0, puMo: 0, puEq: 0 }
    const c = cantidades.get(item.id) ?? { total: 0, n: 0 }
    const puTotal = p.puMat + p.puMo + p.puEq
    const lista = porRubro.get(item.rubroId) ?? []
    lista.push({ ...item, ...p, puTotal, cantidad: c.total, mediciones: c.n, subtotal: c.total * puTotal, incidencia: 0 })
    porRubro.set(item.rubroId, lista)
  }

  const rubrosCalc: RubroCalc[] = [...rubros]
    .sort((a, b) => a.numero - b.numero || a.position - b.position)
    .map((r) => {
      const lista = porRubro.get(r.id) ?? []
      return { ...r, items: lista, total: lista.reduce((s, i) => s + i.subtotal, 0), totalUsd: null, incidencia: 0 }
    })

  const total = rubrosCalc.reduce((s, r) => s + r.total, 0)
  const tc = params.tipoCambio
  for (const r of rubrosCalc) {
    r.incidencia = total ? r.total / total : 0
    r.totalUsd = tc ? r.total / tc : null
    for (const i of r.items) i.incidencia = total ? i.subtotal / total : 0
  }

  return {
    rubros: rubrosCalc,
    total,
    totalUsd: tc ? total / tc : null,
    porM2Cubierto: params.superficieCubierta ? total / params.superficieCubierta : null,
    porM2Predio: params.superficiePredio ? total / params.superficiePredio : null,
    cantidadItems: items.length,
  }
}

/* ------------------------------------------------------------------ */
/* Precio de venta                                                      */
/* ------------------------------------------------------------------ */

export type Coeficientes = { gastosGenerales: number; beneficio: number; impuestos: number }

export type PrecioVenta = {
  gastosGenerales: number
  subtotal1: number
  beneficio: number
  subtotal2: number
  impuestos: number
  precio: number
  /** Precio de venta / costo-costo ("coeficiente de pase"). */
  coeficiente: number
}

/** Precio de venta = costo-costo × (1 + GG) × (1 + beneficio) × (1 + impuestos). */
export function precioVenta(total: number, c: Coeficientes): PrecioVenta {
  const gg = c.gastosGenerales || 0
  const ben = c.beneficio || 0
  const imp = c.impuestos || 0
  const s1 = total * (1 + gg)
  const s2 = s1 * (1 + ben)
  const precio = s2 * (1 + imp)
  return {
    gastosGenerales: total * gg,
    subtotal1: s1,
    beneficio: s1 * ben,
    subtotal2: s2,
    impuestos: s2 * imp,
    precio,
    coeficiente: total ? precio / total : 0,
  }
}
