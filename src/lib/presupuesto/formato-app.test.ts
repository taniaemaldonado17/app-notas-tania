/**
 * The Cómputo y Presupuesto app's JSON ↔ this system, and moving items/rubros.
 * Run with: npm run test:presupuesto
 * The real-project tests read "computo y presupuesto/app_computo/datos" (kept out of git); skipped if missing.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { leerJsonApp, snapshotAProyecto } from './formato-app.ts'
import { aplicarLocal, derivarDetalle, derivarInsumos, moverItem, verificar, type Snapshot } from './local.ts'
import type { PlanillaPresupuesto } from './importar.ts'

const DATOS = [
  'computo y presupuesto/app_computo_02_12/app_computo/datos',
  'computo y presupuesto/app_computo/datos',
].map((d) => path.resolve(d)).find((d) => existsSync(d)) ?? path.resolve('computo y presupuesto/app_computo/datos')
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) <= 0.005, `${a} != ${b}`)

/** What guardarPlanilla would store, as a snapshot. */
function aSnapshot(p: PlanillaPresupuesto): Snapshot {
  let n = 0
  const id = () => `x${n++}`
  const insumos = p.insumos.map((i, position) => ({ id: id(), ...i, unidad: i.unidad || null, fuente: i.fuente || null, position }))
  const porCodigo = new Map(insumos.map((i) => [i.codigo, i.id]))
  const s: Snapshot = {
    info: {
      id: 'p', pageId: null, rowId: null, nombre: p.nombre, descripcion: null, ubicacion: null, tipoCambio: p.tipoCambio,
      cargasSociales: p.cargasSociales, coefAjuste: p.coefAjuste, superficieCubierta: null, superficiePredio: null,
      gastosGenerales: p.gastosGenerales ?? 0, beneficio: p.beneficio ?? 0, impuestos: p.impuestos ?? 0, totalCache: 0,
      transporte: p.transporte ?? null,
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    },
    insumos, rubros: [], items: [], apu: [], mediciones: [],
  }
  p.rubros.forEach((r, position) => {
    const rubroId = id()
    s.rubros.push({ id: rubroId, numero: r.numero, descripcion: r.descripcion, position })
    for (const it of r.items) {
      const itemId = id()
      s.items.push({ id: itemId, rubroId, codigo: it.codigo, descripcion: it.descripcion, unidad: it.unidad || null, observaciones: it.observaciones || null, position: s.items.length })
      it.apu.forEach((l, position) => s.apu.push({ id: id(), itemId, insumoId: porCodigo.get(l.insumo)!, cantidad: l.cantidad, position }))
      it.mediciones.forEach((m, position) => s.mediciones.push({ id: id(), itemId, ...m, sector: m.sector || null, criterio: m.criterio || null, position }))
    }
  })
  return s
}

for (const [archivo, total] of [
  ['Predio Deportivo - 1a etapa.json', 182728680.73],
  ['Predio Deportivo - proyecto completo rev2.json', 1703747001.04],
] as const) {
  const ruta = path.join(DATOS, archivo)
  test(`JSON de la app: ${archivo} → mismo total, y vuelta al formato de la app`, { skip: !existsSync(ruta) }, () => {
    const planilla = leerJsonApp(JSON.parse(readFileSync(ruta, 'utf8')), archivo)
    const s = aSnapshot(planilla)
    close(derivarDetalle(s).calc.total, total)
    assert.equal(typeof planilla.gastosGenerales, 'number')
    // Back to the app's format: its own engine gives the same total.
    const CPCalculo = createRequire(import.meta.url)('./app-computo/calculo.js')
    close(CPCalculo.planilla(snapshotAProyecto(s)).total, total)
    assert.equal(verificar(s).filter((c) => c.nivel === 'error').length, 0)
  })
}

/** A small project with transport (by load and fixed trips) and a computed equipment hourly cost. */
function proyectoConTransporte() {
  return {
    id: 'p1',
    meta: {
      nombre: 'Con transporte', tc: 1000, cargas: 1.2, coef: 1.1, gg: 0.1, ben: 0.1, imp: 0.21,
      rubros: [{ id: 'r1', n: 'Movimiento de suelos' }],
      tr: {
        obra: { lat: -31.4, lng: -64.2 }, gasoil: 1500, aceite: 9000, hd: 8, vu: 10000, int: 0.12, ha: 2000, seg: 0.02, ac: 'AY',
        veh: [
          { id: 'v1', d: 'Volcador', capT: 10, capM3: 6, hp: 145, usd: 21875, kmd: 200, gas: 0.145, ace: 0.0029, cub: 6, pcub: 300000, vcub: 45000, rr: 0.5, ops: [{ c: 'OF', n: 1 }] },
          { id: 'v2', d: 'Carretón', capT: 25, capM3: 0, hp: 260, usd: 148000, kmd: 200, gas: 0.26, ace: 0.0052, cub: 14, pcub: 0, vcub: 45000, rr: 0.5, ops: [{ c: 'OF', n: 1 }] },
        ],
        rutas: [
          { id: 'ru1', d: 'Cantera', o: { lat: -31.3, lng: -64.3 }, km: 18.5, fuente: 'ruta' },
          { id: 'ru2', d: 'Depósito', o: { lat: -31.5, lng: -64.1 }, km: 30, fuente: 'manual' },
        ],
        links: [
          { id: 'l1', c: 'ARE', ruta: 'ru1', veh: 'v1', modo: 'carga', carga: 6, iv: true, acopio: 0.1, perd: 0.05 },
          { id: 'l2', c: 'RETRO', ruta: 'ru2', veh: 'v2', modo: 'viajes', viajes: 2, iv: false, acopio: 0, perd: 0 },
        ],
      },
    },
    ins: [
      { c: 'OF', d: 'Oficial', u: 'h', t: 'MO', p: 5000, f: '' },
      { c: 'AY', d: 'Ayudante', u: 'h', t: 'MO', p: 4000, f: '' },
      { c: 'ARE', d: 'Arena', u: 'm3', t: 'MAT', p: 20000, f: '' },
      { c: 'RETRO', d: 'Retroexcavadora', u: 'h', t: 'EQ', p: 99999, f: '',
        eq: { usd: 90000, hp: 90, rr: 0.75, gas: 13.5, ace: 0.27, otros: 500, seg: true, auto: true, pManual: 60000, ops: [{ c: 'OF', n: 1 }] } },
    ],
    items: [
      { id: 'i1', r: 'r1', o: 1, d: 'Relleno con arena', u: 'm3', apu: [{ c: 'ARE', q: 1.2 }, { c: 'AY', q: 2 }, { c: 'RETRO', q: 0.1 }], med: [{ s: '', d: '', n: 1, l: 20, a: 10, h: 0.5 }] },
      { id: 'i2', r: 'r1', o: 2, d: 'Excavación', u: 'm3', apu: [{ c: 'RETRO', q: 0.25 }, { c: 'AY', q: 1 }], med: [{ s: '', d: '', l: 50, a: 2, h: 1.5 }] },
    ],
  }
}

test('transporte y costo horario de equipos: mismo total que la app, y vuelta al formato de la app', () => {
  const CPCalculo = createRequire(import.meta.url)('./app-computo/calculo.js')
  const app = proyectoConTransporte()
  const totalApp = CPCalculo.planilla(structuredClone(app)).total
  const planilla = leerJsonApp({ formato: 'computo-presupuesto', version: 1, proyecto: app }, 'x.json')
  // The hand-typed price is kept as the base price; the computed hourly cost is used instead.
  assert.equal(planilla.insumos.find((i) => i.codigo === 'RETRO')!.precioBase, 60000)
  const s = aSnapshot(planilla)
  const total = derivarDetalle(s).calc.total
  close(total, totalApp)
  // The transport changes the total (it isn't ignored).
  const sin = aSnapshot({ ...planilla, transporte: null })
  assert.ok(total > derivarDetalle(sin).calc.total)
  // Back to the app's format: same total there, transport and equipment kept.
  const vuelta = snapshotAProyecto(s)
  close(CPCalculo.planilla(vuelta).total, totalApp)
  assert.equal(vuelta.meta.tr?.links?.length, 2)
  assert.equal(vuelta.ins!.find((i) => i.c === 'RETRO')!.eq!.pManual, 60000)
  // Transport detail per insumo, as the app shows it.
  const ins = derivarInsumos(s)
  const T = CPCalculo.aplicarTransporte(structuredClone(app))
  close(ins.find((i) => i.codigo === 'ARE')!.transporte, T.porInsumo.ARE)
  close(ins.find((i) => i.codigo === 'RETRO')!.transporte, T.porInsumo.RETRO)
  close(ins.find((i) => i.codigo === 'RETRO')!.costoEquipo!, T.equipos.RETRO.hora)
})

test('cambiar el código o borrar un insumo actualiza el transporte', () => {
  const s = aSnapshot(leerJsonApp({ proyecto: proyectoConTransporte() }, 'x.json'))
  const of = s.insumos.find((i) => i.codigo === 'OF')!
  const t = aplicarLocal(s, { op: 'insumo.editar', id: of.id, data: { codigo: 'OF1' } })
  assert.ok(t.info.transporte!.veh!.every((v) => v.ops!.every((o) => o.c === 'OF1')))
  assert.equal(t.insumos.find((i) => i.codigo === 'RETRO')!.equipo!.ops![0].c, 'OF1')
  close(derivarDetalle(t).calc.total, derivarDetalle(s).calc.total)
  const are = s.insumos.find((i) => i.codigo === 'ARE')!
  const sinApu = { ...s, apu: s.apu.filter((a) => a.insumoId !== are.id) }
  const u = aplicarLocal(sinApu, { op: 'insumo.eliminar', id: are.id })
  assert.deepEqual(u.info.transporte!.links!.map((l) => l.c), ['RETRO'])
})

test('un JSON que no es de la app da un error claro', () => {
  assert.throws(() => leerJsonApp({ hola: 1 }, 'x.json'), /no es un respaldo/)
})

test('mover ítems renumera los códigos del rubro', () => {
  const s = aSnapshot({
    nombre: 'x', descripcion: '', ubicacion: '', tipoCambio: null, cargasSociales: 0, coefAjuste: 1, superficieCubierta: null, superficiePredio: null,
    insumos: [],
    rubros: [
      { numero: 1, descripcion: 'Uno', items: ['A', 'B', 'C'].map((d, k) => ({ codigo: `1.0${k + 1}`, descripcion: d, unidad: 'u', observaciones: '', apu: [], mediciones: [] })) },
      { numero: 2, descripcion: 'Dos', items: [{ codigo: '2.01', descripcion: 'D', unidad: 'u', observaciones: '', apu: [], mediciones: [] }] },
    ],
  })
  const c = s.items.find((i) => i.descripcion === 'C')!
  let t = aplicarLocal(s, { op: 'item.mover', id: c.id, dir: -1 })
  const orden = (x: Snapshot) => derivarDetalle(x).calc.rubros.map((r) => r.items.map((i) => `${i.codigo} ${i.descripcion}`))
  assert.deepEqual(orden(t), [['1.01 A', '1.02 C', '1.03 B'], ['2.01 D']])
  assert.equal(moverItem(t, s.items[0].id, -1), null) // first one can't go up
  const r2 = t.rubros.find((r) => r.descripcion === 'Dos')!
  t = aplicarLocal(t, { op: 'rubro.mover', id: r2.id, dir: -1 })
  assert.deepEqual(orden(t), [['1.01 D'], ['2.01 A', '2.02 C', '2.03 B']])
})
