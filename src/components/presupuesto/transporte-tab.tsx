'use client'

import { useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import { toast } from 'sonner'
import { Loader2, Plus, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { calcularTransporte, type InsumoTransportado, type Punto, type Ruta, type Vehiculo } from '@/lib/presupuesto/calculo'
import { fmtARS, fmtNum, fmtNumFino, fmtPct } from '@/lib/presupuesto/format'
import type { Snapshot } from '@/lib/presupuesto/local'
import { cn } from '@/lib/utils'
import { CampoTexto, num, td, tdEdit, th } from './campos'
import { buscarLugar, distanciaPorCamino, distanciaRecta, type RutaMapa } from './mapa-transporte'
import { usePresupuesto } from './presupuesto-context'
import { Campo, fmtKm, nuevoIdCorto, Numero, OpcionesMO, selectCls, TablaCostos, useTransporte } from './transporte-comun'

const MapaTransporte = dynamic(() => import('./mapa-transporte').then((m) => m.MapaTransporte), {
  ssr: false,
  loading: () => <div className="h-[min(460px,62vh)] w-full animate-pulse bg-muted" />,
})

type Modo = { k: 'obra' } | { k: 'ruta'; id: string } | null

const norm = (s: string | null | undefined) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()

/** What a trip carries, by the insumo's unit and the vehicle's capacity. */
function cargaSugerida(ins: { unidad: string | null; descripcion: string } | undefined, v: Vehiculo | undefined): number {
  if (!ins || !v) return 0
  const u = norm(ins.unidad).replace(/[^a-z0-9]/g, '')
  const kg = /(\d+(?:[.,]\d+)?)\s*kg/i.exec(ins.descripcion || '')
  if (u === 't' || u === 'tn' || u === 'ton') return Number(v.capT) || 0
  if (u === 'kg') return (Number(v.capT) || 0) * 1000
  if (u === 'm3') return Number(v.capM3) || 0
  if (kg && (u === 'bolsa' || u === 'u' || u === 'bol')) return Math.floor(((Number(v.capT) || 0) * 1000) / parseFloat(kg[1].replace(',', '.')))
  return 0
}

const fmtPunto = (p: Punto | null | undefined) =>
  p ? `${p.lat.toFixed(5).replace('.', ',')}; ${p.lng.toFixed(5).replace('.', ',')}` : 'sin marcar'

export function TransporteTab({ onEditParams }: { onEditParams: () => void }) {
  const { vista } = usePresupuesto()
  const { tr, calculo, guardar, actual } = useTransporte()
  const [modo, setModo] = useState<Modo>(null)
  const [calculando, setCalculando] = useState<Set<string>>(new Set())
  const [busqueda, setBusqueda] = useState({ q: '', res: [] as { d: string; lat: number; lng: number }[], err: '', cargando: false })
  const [centrar, setCentrar] = useState<Punto | null>(null)
  const [confirmar, setConfirmar] = useState<string | null>(null)

  const precioMO = useMemo(() => {
    if (!vista) return () => 0
    const p = calcularTransporte(vista.info, vista.insumos, vista.apu, vista.mediciones).precios
    return (id: string) => p.get(id)?.ajustado ?? 0
  }, [vista])

  const rutasMapa = useMemo<RutaMapa[]>(
    () => (tr?.rutas ?? []).map((r, k) => ({ id: r.id, n: k + 1, d: r.d ?? '', o: r.o ?? null, geo: r.geo ?? null, km: Number(r.km) || 0 })),
    [tr]
  )

  if (!vista || !tr || !calculo) return null
  const rutas = tr.rutas ?? []
  const vehs = tr.veh ?? []
  const links = tr.links ?? []
  const insPorCodigo = new Map(vista.insumos.map((i) => [i.codigo, i]))

  /** Straight line and road distance from a route's origin to the site. Hand-typed km are only replaced when forced. */
  async function recalcularRuta(id: string, forzar: boolean) {
    const t = actual()
    const r = t?.rutas?.find((x) => x.id === id)
    const obra = t?.obra
    if (!r?.o || !obra) return
    const o = r.o
    const kmRecta = +distanciaRecta(o, obra).toFixed(2)
    const pisar = forzar || r.fuente !== 'manual' || !Number(r.km)
    setCalculando((s) => new Set(s).add(id))
    let cambio: Partial<Ruta>
    try {
      const x = await distanciaPorCamino(o, obra)
      cambio = { kmRecta, kmRuta: +x.km.toFixed(2), geo: x.geo, ...(pisar ? { km: +x.km.toFixed(1), fuente: 'ruta' } : {}) }
    } catch (err) {
      cambio = { kmRecta, kmRuta: null, geo: null, ...(pisar ? { km: +(kmRecta * 1.3).toFixed(1), fuente: 'recta' } : {}) }
      toast.error(
        `No se pudo calcular el camino (${err instanceof Error ? err.message : 'sin conexión'}). Uso la línea recta × 1,3; podés corregir los km a mano.`
      )
    }
    setCalculando((s) => {
      const n = new Set(s)
      n.delete(id)
      return n
    })
    await guardar((t) => {
      const rr = t.rutas!.find((x) => x.id === id)
      // Only if the point didn't move meanwhile.
      if (rr?.o && rr.o.lat === o.lat && rr.o.lng === o.lng) Object.assign(rr, cambio)
    })
  }

  async function ponerPunto(k: 'obra' | 'ruta', id: string | null, p: Punto) {
    const q = { lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6) }
    if (k === 'obra') {
      await guardar((t) => {
        t.obra = q
      })
      for (const r of actual()?.rutas ?? []) if (r.o) void recalcularRuta(r.id, false)
      return
    }
    await guardar((t) => {
      const r = t.rutas!.find((x) => x.id === id)
      if (r) r.o = q
    })
    if (id) void recalcularRuta(id, false)
  }

  function clicMapa(p: Punto) {
    if (!modo) return
    const m = modo
    setModo(null)
    void ponerPunto(m.k, m.k === 'ruta' ? m.id : null, p)
  }

  async function buscar() {
    const q = busqueda.q.trim()
    if (!q) return
    setBusqueda({ q, res: [], err: '', cargando: true })
    try {
      const res = await buscarLugar(q)
      setBusqueda({ q, res, err: res.length ? '' : 'No encontré ese lugar.', cargando: false })
    } catch (err) {
      setBusqueda({ q, res: [], err: `No se pudo buscar (${err instanceof Error ? err.message : 'sin conexión'}).`, cargando: false })
    }
  }

  const setVeh = (id: string, cambio: (v: Vehiculo) => void) =>
    guardar((t) => {
      const v = t.veh!.find((x) => x.id === id)
      if (v) cambio(v)
    })
  const setLink = (id: string, cambio: (l: InsumoTransportado, t: NonNullable<ReturnType<typeof actual>>) => void) =>
    guardar((t) => {
      const l = t.links!.find((x) => x.id === id)
      if (l) cambio(l, t)
    })
  const setRuta = (id: string, cambio: (r: Ruta) => void) =>
    guardar((t) => {
      const r = t.rutas!.find((x) => x.id === id)
      if (r) cambio(r)
    })
  /** null clears the field (the default applies). */
  const setGeneral = (k: 'gasoil' | 'aceite' | 'hd' | 'vu' | 'int' | 'ha' | 'seg', v: number | null) =>
    guardar((t) => {
      if (v === null) delete t[k]
      else t[k] = v
    })

  const cfg = calculo.config
  const tc = vista.info.tipoCambio

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
      <div>
        <h1 className="text-2xl font-bold">Transporte</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Marcá la obra y los puntos de partida en el mapa, cargá los precios del gasoil y del aceite, y elegí qué insumos se transportan. El
          costo del transporte se suma al precio de esos insumos en todo el presupuesto.
        </p>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(300px,1fr)]">
        {/* Map */}
        <section className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex flex-wrap items-center gap-2 border-b border-border/60 p-3">
            <Button size="sm" variant={modo?.k === 'obra' ? 'default' : 'outline'} onClick={() => setModo(modo?.k === 'obra' ? null : { k: 'obra' })}>
              {tr.obra ? 'Mover la obra' : 'Marcar la obra'}
            </Button>
            <form
              className="flex min-w-56 flex-1 gap-1.5"
              onSubmit={(e) => {
                e.preventDefault()
                void buscar()
              }}
            >
              <input
                type="search"
                value={busqueda.q}
                onChange={(e) => setBusqueda({ ...busqueda, q: e.target.value })}
                placeholder="Buscar dirección o localidad"
                aria-label="Buscar lugar"
                className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-sm outline-none focus:border-primary"
              />
              <Button size="sm" variant="outline" type="submit" disabled={busqueda.cargando}>
                {busqueda.cargando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                <span className="sr-only sm:not-sr-only sm:ml-1">Buscar</span>
              </Button>
            </form>
            <span className="text-xs text-muted-foreground">Obra: {fmtPunto(tr.obra)}</span>
            {modo && (
              <div className="basis-full rounded-md bg-primary/10 px-3 py-2 text-sm">
                Hacé clic en el mapa para marcar{' '}
                {modo.k === 'obra' ? (
                  <b>la obra</b>
                ) : (
                  <>
                    el <b>origen</b> de «{rutas.find((r) => r.id === modo.id)?.d || 'recorrido sin nombre'}»
                  </>
                )}
                .{' '}
                <button type="button" className="underline" onClick={() => setModo(null)}>
                  Cancelar
                </button>
              </div>
            )}
          </div>
          {(busqueda.res.length > 0 || busqueda.err) && (
            <div className="relative flex flex-col items-start gap-1.5 border-b border-border/60 px-3 py-2 pr-9 text-xs">
              {busqueda.err && <span className="text-muted-foreground">{busqueda.err}</span>}
              {busqueda.res.map((x, k) => (
                <button
                  key={k}
                  type="button"
                  className="text-left text-primary underline underline-offset-2"
                  onClick={() => {
                    setCentrar({ lat: x.lat, lng: x.lng })
                    if (modo) clicMapa(x)
                    else toast('Ahora tocá «Marcar la obra» o «Marcar en el mapa» y hacé clic en el lugar exacto.')
                  }}
                >
                  {x.d}
                </button>
              ))}
              <button
                type="button"
                aria-label="Cerrar resultados"
                className="absolute right-2 top-1.5 rounded p-1 text-muted-foreground hover:bg-accent"
                onClick={() => setBusqueda({ ...busqueda, res: [], err: '' })}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          <MapaTransporte
            obra={tr.obra ?? null}
            rutas={rutasMapa}
            marcando={!!modo}
            sel={modo?.k === 'ruta' ? modo.id : null}
            centrar={centrar}
            onClic={clicMapa}
            onMover={(k, id, p) => void ponerPunto(k, id, p)}
          />
          <p className="px-3 py-2 text-xs text-muted-foreground">
            Arrastrá los puntos para moverlos. Las capas (calles, satélite, topográfico), el cálculo por camino y la búsqueda necesitan internet.
            Cambiá de capa con el botón de arriba a la derecha del mapa.
          </p>
        </section>

        {/* Prices and coefficients */}
        <section className="space-y-2 rounded-xl border border-border bg-card p-4 text-sm">
          {(
            [
              ['Gasoil ($/litro)', 'gasoil', false],
              ['Aceite ($/litro)', 'aceite', false],
            ] as const
          ).map(([t, k, pct]) => (
            <FilaKV key={k} label={t}>
              <Numero value={tr[k]} pct={pct} ariaLabel={t} onSave={(v) => setGeneral(k, v)} />
            </FilaKV>
          ))}
          <FilaKV label="Tipo de cambio (ARS/USD)">
            <span className="flex items-center justify-end gap-2 tabular-nums">
              {fmtNum(tc ?? 0)}
              <button type="button" className="text-xs text-primary underline" onClick={onEditParams}>
                cambiar
              </button>
            </span>
          </FilaKV>
          {(
            [
              ['Horas de trabajo por día', 'hd', false],
              ['Vida útil de los vehículos (h)', 'vu', false],
              ['Interés anual (%)', 'int', true],
              ['Horas de uso por año', 'ha', false],
              ['Seguro y patente (% anual del valor)', 'seg', true],
            ] as const
          ).map(([t, k, pct]) => (
            <FilaKV key={k} label={t}>
              <Numero value={tr[k] ?? cfg[k]} pct={pct} ariaLabel={t} onSave={(v) => setGeneral(k, v)} />
            </FilaKV>
          ))}
          <FilaKV label="Mano de obra de acopio y manipuleo">
            <select
              value={cfg.ac}
              aria-label="Mano de obra de acopio y manipuleo"
              className={selectCls}
              onChange={(e) =>
                guardar((t) => {
                  t.ac = e.target.value
                })
              }
            >
              <OpcionesMO vista={vista} precio={precioMO} />
            </select>
          </FilaKV>
          <p className="pt-1 text-xs text-muted-foreground">
            Valores de la planilla de Transporte: vida útil 10.000 h, 12 % de interés, 2.000 h/año y 2 % de seguro y patente. Los vehículos se
            valúan en USD × tipo de cambio. Los precios del gasoil y del aceite valen también para el costo horario de los equipos.
          </p>
        </section>
      </div>

      {/* Routes */}
      <section className="space-y-2">
        <Encabezado titulo="Recorridos hasta la obra">
          <Button
            size="sm"
            onClick={() => {
              const id = nuevoIdCorto()
              void guardar((t) => {
                t.rutas!.push({ id, d: '', o: null, km: 0, fuente: '' })
              })
              setModo({ k: 'ruta', id })
              if (!tr.obra) toast('Marcá también la obra para poder calcular la distancia.')
            }}
          >
            <Plus className="mr-1 h-4 w-4" />
            Recorrido
          </Button>
        </Encabezado>
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th className={cn(th, 'w-10')}>#</th>
                <th className={th}>Punto de partida</th>
                <th className={th}>Ubicación</th>
                <th className={cn(th, 'text-right')}>Recta km</th>
                <th className={cn(th, 'text-right')}>Por camino km</th>
                <th className={cn(th, 'w-32 text-right')}>Km usados (ida)</th>
                <th className={th} />
                <th className={th} />
              </tr>
            </thead>
            <tbody>
              {rutas.map((r, k) => {
                const usados = links.filter((l) => l.ruta === r.id).length
                return (
                  <tr key={r.id} className="border-t border-border/60">
                    <td className={td}>
                      <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#1d5ea6] text-[11px] font-bold text-white">{k + 1}</span>
                    </td>
                    <td className={cn(tdEdit, 'min-w-52')}>
                      <CampoTexto
                        value={r.d ?? ''}
                        placeholder="Ej. corralón, cantera, depósito"
                        ariaLabel="Nombre del origen"
                        onSave={(v) => setRuta(r.id, (x) => (x.d = v ?? ''))}
                      />
                    </td>
                    <td className={cn(td, 'whitespace-nowrap')}>
                      <Button
                        size="sm"
                        variant={modo?.k === 'ruta' && modo.id === r.id ? 'default' : 'outline'}
                        className="h-7"
                        onClick={() => setModo(modo?.k === 'ruta' && modo.id === r.id ? null : { k: 'ruta', id: r.id })}
                      >
                        {r.o ? 'Mover' : 'Marcar en el mapa'}
                      </Button>{' '}
                      <span className="text-xs text-muted-foreground">{fmtPunto(r.o)}</span>
                    </td>
                    <td className={cn(td, num, 'text-muted-foreground')}>{fmtKm(r.kmRecta)}</td>
                    <td className={cn(td, num, 'text-muted-foreground')}>{fmtKm(r.kmRuta)}</td>
                    <td className={tdEdit}>
                      <Numero
                        value={r.km}
                        ariaLabel="Km usados"
                        onSave={(v) =>
                          setRuta(r.id, (x) => {
                            x.km = v ?? 0
                            x.fuente = 'manual'
                          })
                        }
                      />
                    </td>
                    <td className={td}>
                      <FuenteKm calculando={calculando.has(r.id)} fuente={r.fuente} />
                    </td>
                    <td className={cn(td, 'whitespace-nowrap text-right')}>
                      {r.o && tr.obra && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7"
                          title="Vuelve a calcular el camino y reemplaza los km"
                          onClick={() => void recalcularRuta(r.id, true)}
                        >
                          Calcular por camino
                        </Button>
                      )}
                      <Borrar
                        usados={usados}
                        que="recorrido"
                        confirmando={confirmar === `r:${r.id}`}
                        onPedir={() => setConfirmar(`r:${r.id}`)}
                        onCancelar={() => setConfirmar(null)}
                        onBorrar={() => {
                          setConfirmar(null)
                          void guardar((t) => {
                            t.rutas = t.rutas!.filter((x) => x.id !== r.id)
                          })
                        }}
                      />
                    </td>
                  </tr>
                )
              })}
              {!rutas.length && (
                <tr>
                  <td colSpan={8} className="px-3 py-6 text-center text-sm text-muted-foreground">
                    Agregá un recorrido por cada lugar de donde sale material o un equipo (corralón, cantera, depósito del contratista…). Los km son
                    de ida; la vuelta se suma en cada insumo.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Vehicles */}
      <section className="space-y-2">
        <Encabezado titulo="Vehículos de transporte">
          <Button
            size="sm"
            onClick={() =>
              guardar((t) => {
                t.veh!.push({ id: nuevoIdCorto(), d: 'Vehículo nuevo', capT: 0, capM3: 0, hp: 0, usd: 0, kmd: 200, gas: 0, ace: 0, cub: 0, pcub: 0, vcub: 45000, rr: 0.5, ops: [] })
              })
            }
          >
            <Plus className="mr-1 h-4 w-4" />
            Vehículo
          </Button>
        </Encabezado>
        <p className="text-sm text-muted-foreground">
          Costo por día = amortización e intereses + reparaciones + gasoil + aceite + cubiertas + seguro + operarios. Costo por km = costo por
          día ÷ km por día. Los tres vehículos iniciales tienen los valores en USD de la planilla CyP (2020): revisalos.
        </p>
        <div className="grid gap-3">
          {vehs.map((v) => {
            const c = calculo.veh[v.id]
            const usados = links.filter((l) => l.veh === v.id).length
            const f = (t: string, k: keyof Vehiculo, o: { pct?: boolean; ph?: string } = {}) => (
              <Campo label={t}>
                <Numero value={v[k] as number | null | undefined} pct={o.pct} placeholder={o.ph} ariaLabel={t} onSave={(x) => setVeh(v.id, (vv) => ((vv[k] as unknown) = x))} />
              </Campo>
            )
            return (
              <div key={v.id} className="overflow-hidden rounded-xl border border-border bg-card">
                <div className="flex items-center gap-2 border-b border-border/60 px-2 py-1.5">
                  <CampoTexto
                    value={v.d ?? ''}
                    requerido
                    ariaLabel="Nombre del vehículo"
                    className="flex-1 text-base font-semibold"
                    onSave={(x) => setVeh(v.id, (vv) => (vv.d = x ?? ''))}
                  />
                  <Borrar
                    usados={usados}
                    que="vehículo"
                    confirmando={confirmar === `v:${v.id}`}
                    onPedir={() => setConfirmar(`v:${v.id}`)}
                    onCancelar={() => setConfirmar(null)}
                    onBorrar={() => {
                      setConfirmar(null)
                      void guardar((t) => {
                        t.veh = t.veh!.filter((x) => x.id !== v.id)
                      })
                    }}
                  />
                </div>
                <div className="grid md:grid-cols-[minmax(0,1fr)_300px]">
                  <div className="grid grid-cols-2 gap-3 p-3 sm:grid-cols-4">
                    {f('Capacidad (t)', 'capT')}
                    {f('Capacidad (m³)', 'capM3')}
                    {f('Potencia (HP)', 'hp')}
                    {f('Valor (USD)', 'usd')}
                    {f('Km recorridos por día', 'kmd')}
                    {f('Gasoil (lt/km)', 'gas', { ph: '≈ 0,001 × HP' })}
                    {f('Aceite (lt/km)', 'ace', { ph: '≈ 0,00002 × HP' })}
                    {f('Rep. y repuestos (% de amort.)', 'rr', { pct: true })}
                    {f('Cubiertas (cantidad)', 'cub')}
                    {f('Precio de cada cubierta ($)', 'pcub')}
                    {f('Vida de las cubiertas (km)', 'vcub')}
                    <Operarios
                      titulo={`Operarios (por ${fmtNum(cfg.hd)} h/día)`}
                      ops={v.ops ?? []}
                      vista={vista}
                      precio={precioMO}
                      onCambiar={(cambio) => setVeh(v.id, (vv) => cambio((vv.ops ??= [])))}
                    />
                  </div>
                  <div className="border-t border-border/60 py-2 md:border-l md:border-t-0">
                    <TablaCostos
                      filas={[
                        { t: 'Amortización e intereses', v: c?.aei ?? 0 },
                        { t: 'Reparaciones y repuestos', v: c?.rr ?? 0 },
                        { t: 'Gasoil', v: c?.gasoil ?? 0 },
                        { t: 'Aceite', v: c?.aceite ?? 0 },
                        { t: 'Cubiertas', v: c?.cub ?? 0 },
                        { t: 'Seguro y patente', v: c?.seg ?? 0 },
                        { t: 'Operarios', v: c?.mo ?? 0 },
                        { t: 'Costo por día', v: c?.dia ?? 0, total: true },
                        { t: 'Costo por km', v: c?.km ?? 0, total: true },
                        ...(Number(v.capT) ? [{ t: `Por t·km (${fmtNum(Number(v.capT))} t)`, v: (c?.km ?? 0) / Number(v.capT) }] : []),
                        { t: 'Valor del vehículo', v: c?.valor ?? 0, tenue: true },
                      ]}
                    />
                  </div>
                </div>
              </div>
            )
          })}
          {!vehs.length && <div className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">Sin vehículos.</div>}
        </div>
      </section>

      {/* Transported insumos */}
      <section className="space-y-2">
        <Encabezado titulo="Insumos transportados">
          <Button
            size="sm"
            disabled={!rutas.length || !vehs.length}
            title={!rutas.length || !vehs.length ? 'Primero cargá un recorrido y un vehículo' : undefined}
            onClick={() =>
              guardar((t) => {
                t.links!.push({
                  id: nuevoIdCorto(),
                  c: '',
                  ruta: t.rutas!.length === 1 ? t.rutas![0].id : '',
                  veh: t.veh![0]?.id ?? '',
                  modo: 'carga',
                  carga: 0,
                  iv: true,
                  acopio: 0,
                  perd: 0,
                })
              })
            }
          >
            <Plus className="mr-1 h-4 w-4" />
            Insumo
          </Button>
        </Encabezado>
        <p className="text-sm text-muted-foreground">
          <b>Por carga</b> (arena, piedra, cemento…): transporte por unidad = costo del viaje ÷ lo que lleva cada viaje. <b>Viajes fijos</b>{' '}
          (traslado de la retroexcavadora u otro equipo): costo de los viajes ÷ las horas (o unidades) de ese insumo en toda la obra, así se
          prorratea en su precio por hora. Costo del viaje = km × (2 si se cuenta la vuelta) × costo por km del vehículo. El recargo se suma
          al precio de cálculo del insumo en Insumos y en todos los análisis.
        </p>
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-[1250px] text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th className={th}>Insumo</th>
                <th className={th}>Recorrido</th>
                <th className={th}>Vehículo</th>
                <th className={th}>Cálculo</th>
                <th className={cn(th, 'text-right')}>Cantidad</th>
                <th className={th} title="Sumar la vuelta (vacío) al recorrido">
                  Vuelta
                </th>
                <th className={cn(th, 'text-right')}>Acopio</th>
                <th className={cn(th, 'text-right')}>Pérdida</th>
                <th className={cn(th, 'text-right')}>Precio base</th>
                <th className={cn(th, 'text-right')}>Transporte + acopio</th>
                <th className={cn(th, 'text-right')}>Puesto en obra</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody>
              {calculo.links.map((d) => {
                const l = d.link
                const ins = insPorCodigo.get(l.c)
                const u = ins?.unidad || 'u'
                const viajes = l.modo === 'viajes'
                const cv = l.veh ? calculo.veh[l.veh] : undefined
                const detalle =
                  `Viaje: ${fmtKm(d.kmViaje)} km × ${fmtARS(cv?.km ?? 0)}/km = ${fmtARS(d.costoViaje)}` +
                  (viajes ? ` · ${fmtNum(Number(l.viajes) || 0)} viajes = ${fmtARS(d.total)} ÷ ${fmtNum(d.cantidadObra)} ${u} en la obra` : '') +
                  ` · Transporte ${fmtARS(d.transp)} + acopio ${fmtARS(d.acopio)} + pérdida`
                return (
                  <FilaLink key={l.id} errores={d.errores}>
                    <td className={cn(tdEdit, 'min-w-52')}>
                      <select
                        value={l.c}
                        aria-label="Insumo"
                        className={selectCls}
                        onChange={(e) =>
                          setLink(l.id, (x, t) => {
                            x.c = e.target.value
                            sugerirCarga(x, t, vista)
                          })
                        }
                      >
                        <option value="">Elegí un insumo…</option>
                        {vista.insumos
                          .filter((i) => i.tipo !== 'MO')
                          .map((i) => (
                            <option key={i.id} value={i.codigo}>
                              {i.codigo} · {i.descripcion}
                            </option>
                          ))}
                      </select>
                    </td>
                    <td className={cn(tdEdit, 'min-w-40')}>
                      <select value={l.ruta ?? ''} aria-label="Recorrido" className={selectCls} onChange={(e) => setLink(l.id, (x) => (x.ruta = e.target.value))}>
                        <option value="">—</option>
                        {rutas.map((r, k) => (
                          <option key={r.id} value={r.id}>
                            {k + 1}. {r.d || 'Sin nombre'} ({fmtKm(Number(r.km) || 0)} km)
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className={cn(tdEdit, 'min-w-40')}>
                      <select
                        value={l.veh ?? ''}
                        aria-label="Vehículo"
                        className={selectCls}
                        onChange={(e) =>
                          setLink(l.id, (x, t) => {
                            x.veh = e.target.value
                            sugerirCarga(x, t, vista)
                          })
                        }
                      >
                        <option value="">—</option>
                        {vehs.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.d}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className={cn(tdEdit, 'min-w-44')}>
                      <select
                        value={viajes ? 'viajes' : 'carga'}
                        aria-label="Forma de cálculo"
                        className={selectCls}
                        onChange={(e) =>
                          setLink(l.id, (x) => {
                            x.modo = e.target.value as 'carga' | 'viajes'
                            if (x.modo === 'viajes' && !Number(x.viajes)) x.viajes = 2
                          })
                        }
                      >
                        <option value="carga">Por carga de cada viaje</option>
                        <option value="viajes">Viajes fijos, prorrateados en la obra</option>
                      </select>
                    </td>
                    <td className={cn(tdEdit, 'w-28')}>
                      {viajes ? (
                        <Numero value={l.viajes} ariaLabel="Viajes" onSave={(v) => setLink(l.id, (x) => (x.viajes = v ?? 0))} />
                      ) : (
                        <Numero
                          value={l.carga}
                          ariaLabel="Carga por viaje"
                          onSave={(v) =>
                            setLink(l.id, (x) => {
                              x.carga = v ?? 0
                              x.auto = false
                            })
                          }
                        />
                      )}
                      <div className="pr-2 text-right text-[11px] text-muted-foreground">{viajes ? 'viajes' : `${u} por viaje`}</div>
                    </td>
                    <td className={cn(tdEdit, 'text-center')}>
                      <input
                        type="checkbox"
                        checked={l.iv !== false}
                        aria-label="Contar la vuelta"
                        onChange={(e) => setLink(l.id, (x) => (x.iv = e.target.checked))}
                      />
                    </td>
                    <td className={cn(tdEdit, 'w-24')}>
                      <Numero value={l.acopio} ariaLabel="Horas de acopio por unidad" onSave={(v) => setLink(l.id, (x) => (x.acopio = v ?? 0))} />
                      <div className="pr-2 text-right text-[11px] text-muted-foreground">h/{u}</div>
                    </td>
                    <td className={cn(tdEdit, 'w-20')}>
                      <Numero value={l.perd} pct ariaLabel="Pérdida %" onSave={(v) => setLink(l.id, (x) => (x.perd = v ?? 0))} />
                      <div className="pr-2 text-right text-[11px] text-muted-foreground">%</div>
                    </td>
                    <td className={cn(td, num)}>{fmtARS(d.base)}</td>
                    <td className={cn(td, num)} title={detalle}>
                      {fmtARS(d.recargo)}
                    </td>
                    <td className={cn(td, num)}>
                      <b>{fmtARS(d.puesto)}</b>/{u}
                    </td>
                    <td className="pr-1 text-right">
                      <button
                        type="button"
                        aria-label="Quitar"
                        title="Quitar"
                        className="rounded p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        onClick={() =>
                          guardar((t) => {
                            t.links = t.links!.filter((x) => x.id !== l.id)
                          })
                        }
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </FilaLink>
                )
              })}
              {!links.length && (
                <tr>
                  <td colSpan={12} className="px-3 py-6 text-center text-sm text-muted-foreground">
                    Todavía no hay insumos transportados.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {links.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Pérdida en %, acopio en horas de {cfg.ac} por unidad ({fmtARS(precioMO(insPorCodigo.get(cfg.ac)?.id ?? ''))}/h). Pasá el mouse sobre el
            recargo para ver la cuenta. Coeficientes: interés {fmtPct(cfg.int)}, seguro {fmtPct(cfg.seg)}, vida útil {fmtNumFino(cfg.vu)} h.
          </p>
        )}
      </section>
    </div>
  )
}

/** When the insumo or vehicle changes, suggest the load per trip (until it's typed by hand). */
function sugerirCarga(l: InsumoTransportado, t: { veh?: Vehiculo[] }, vista: Snapshot) {
  if (!(l.auto || !Number(l.carga))) return
  const ins = vista.insumos.find((i) => i.codigo === l.c)
  const s = cargaSugerida(ins, t.veh?.find((v) => v.id === l.veh))
  if (s) {
    l.carga = s
    l.auto = true
  }
}

function FilaLink({ errores, children }: { errores: string[]; children: React.ReactNode }) {
  return (
    <>
      <tr className="border-t border-border/60 align-top">{children}</tr>
      {errores.length > 0 && (
        <tr>
          <td colSpan={12} className="px-3 pb-2 text-xs text-amber-700 dark:text-amber-400">
            Revisar: {errores.join('; ')}.
          </td>
        </tr>
      )}
    </>
  )
}

function FilaKV({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[1fr_minmax(120px,180px)] items-center gap-2">
      <span className="text-muted-foreground">{label}</span>
      {children}
    </div>
  )
}

function Encabezado({ titulo, children }: { titulo: string; children?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-lg font-semibold">{titulo}</h2>
      {children}
    </div>
  )
}

function FuenteKm({ calculando, fuente }: { calculando: boolean; fuente?: string }) {
  const base = 'whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-medium'
  if (calculando) return <span className={cn(base, 'bg-amber-500/15 text-amber-700 dark:text-amber-300')}>calculando…</span>
  if (fuente === 'ruta') return <span className={cn(base, 'bg-green-500/15 text-green-700 dark:text-green-300')}>por camino</span>
  if (fuente === 'recta')
    return (
      <span className={cn(base, 'bg-amber-500/15 text-amber-700 dark:text-amber-300')} title="No se pudo calcular el camino: línea recta × 1,3">
        recta × 1,3
      </span>
    )
  if (fuente === 'manual') return <span className={cn(base, 'bg-muted text-muted-foreground')}>a mano</span>
  return null
}

function Borrar({
  usados,
  que,
  confirmando,
  onPedir,
  onCancelar,
  onBorrar,
}: {
  usados: number
  que: string
  confirmando: boolean
  onPedir: () => void
  onCancelar: () => void
  onBorrar: () => void
}) {
  if (usados) {
    return (
      <span className="px-2 text-xs text-muted-foreground" title={`Lo usan ${usados} insumos transportados`}>
        en uso
      </span>
    )
  }
  if (confirmando) {
    return (
      <span className="inline-flex gap-1">
        <Button size="sm" variant="destructive" className="h-7" onClick={onBorrar}>
          Eliminar
        </Button>
        <Button size="sm" variant="ghost" className="h-7" onClick={onCancelar}>
          No
        </Button>
      </span>
    )
  }
  return (
    <button
      type="button"
      aria-label={`Eliminar ${que}`}
      title={`Eliminar ${que}`}
      className="rounded p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
      onClick={onPedir}
    >
      <X className="h-3.5 w-3.5" />
    </button>
  )
}

/** Operators (labour insumo + how many), for vehicles and equipment. */
export function Operarios({
  titulo,
  ops,
  vista,
  precio,
  onCambiar,
}: {
  titulo: string
  ops: { c: string; n?: number | null }[]
  vista: Snapshot
  precio: (id: string) => number
  onCambiar: (cambio: (ops: { c: string; n?: number | null }[]) => void) => unknown
}) {
  const of = vista.insumos.find((i) => i.tipo === 'MO' && /^OF/i.test(i.codigo))
  return (
    <div className="col-span-full flex flex-wrap items-center gap-2 text-xs">
      <span className="text-muted-foreground">{titulo}</span>
      {ops.map((o, j) => (
        <span key={j} className="flex items-center gap-1">
          <select value={o.c} aria-label="Operario" className={cn(selectCls, 'max-w-64')} onChange={(e) => onCambiar((x) => (x[j].c = e.target.value))}>
            <OpcionesMO vista={vista} precio={precio} />
          </select>
          <span className="w-16">
            <Numero value={o.n} ariaLabel="Cantidad de operarios" onSave={(v) => onCambiar((x) => (x[j].n = v ?? 0))} />
          </span>
          <button
            type="button"
            aria-label="Quitar operario"
            className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            onClick={() => onCambiar((x) => x.splice(j, 1))}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </span>
      ))}
      <Button size="sm" variant="outline" className="h-7" onClick={() => onCambiar((x) => x.push({ c: of?.codigo ?? '', n: 1 }))}>
        <Plus className="mr-1 h-3.5 w-3.5" />
        Operario
      </Button>
    </div>
  )
}
