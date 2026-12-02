'use client'

import { useMemo } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { calcularTransporte, EQ_ACE, EQ_GAS, EQ_RR, type Equipo } from '@/lib/presupuesto/calculo'
import { EQUIPOS_PLANILLA } from '@/lib/presupuesto/equipos-planilla'
import { fmtARS, fmtNum, fmtPct } from '@/lib/presupuesto/format'
import type { Snapshot } from '@/lib/presupuesto/local'
import type { InsumoFila } from '@/lib/presupuesto/types'
import { usePresupuesto } from './presupuesto-context'
import { Operarios } from './transporte-tab'
import { Campo, Numero, selectCls, TablaCostos } from './transporte-comun'

const palabras = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 || /\d/.test(w))

/** Equipment of the spreadsheet's list whose name looks most like the insumo's description. */
function equipoParecido(d: string) {
  const q = palabras(d)
  let mejor: (typeof EQUIPOS_PLANILLA)[number] | null = null
  let ms = 0
  for (const e of EQUIPOS_PLANILLA) {
    const t = palabras(e[0])
    if (!q.length || !t.length) continue
    const comun = q.filter((a) => t.some((b) => a === b || (Math.min(a.length, b.length) >= 4 && !/\d/.test(a + b) && (a.startsWith(b) || b.startsWith(a))))).length
    const sc = (2 * comun) / (q.length + t.length) + (q[0] === t[0] ? 0.3 : 0)
    if (sc > ms) {
      ms = sc
      mejor = e
    }
  }
  return ms >= 0.25 ? mejor : null
}

/** Suggested fuel and oil follow the power until they're typed by hand. */
function consumosAuto(eq: Equipo): Equipo {
  if (eq.auto === false) return eq
  const hp = Number(eq.hp) || 0
  return { ...eq, gas: +(EQ_GAS * hp).toFixed(2), ace: +(EQ_ACE * hp).toFixed(3) }
}

function operariosIniciales(vista: Snapshot, descripcion: string) {
  const of = vista.insumos.find((i) => i.tipo === 'MO' && /^OF/i.test(i.codigo))
  return of && /operador|chofer|operario/i.test(descripcion) ? [{ c: of.codigo, n: 1 }] : []
}

/** Computes an equipment's hourly price instead of the hand-typed one ("Coef Fijos" method). */
export function EquipoPanel({ insumo, onCerrar, onIrATransporte }: { insumo: InsumoFila; onCerrar: () => void; onIrATransporte: () => void }) {
  const { vista, editar } = usePresupuesto()
  const T = useMemo(() => (vista ? calcularTransporte(vista.info, vista.insumos, vista.apu, vista.mediciones) : null), [vista])
  if (!vista || !T) return null
  const guardar = (equipo: Equipo | null) => editar({ op: 'insumo.editar', id: insumo.id, data: { equipo } })
  const precioMO = (id: string) => T.precios.get(id)?.ajustado ?? 0
  const eq = insumo.equipo

  if (!eq) {
    return (
      <div className="space-y-3 rounded-lg border border-border bg-card p-3 text-sm">
        <p className="text-muted-foreground">
          Calcula el precio por hora a partir del valor de mercado del equipo, su desgaste (amortización, intereses, reparaciones y repuestos),
          el gasoil y el aceite que consume y los operarios, con el método de la planilla (hoja «Coef Fijos»). Reemplaza el precio cargado a
          mano, que queda guardado por si querés volver a él.
        </p>
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={onCerrar}>
            Cerrar
          </Button>
          <Button
            size="sm"
            onClick={async () => {
              const e = equipoParecido(insumo.descripcion)
              const nuevo = consumosAuto({
                usd: e ? e[2] : 0,
                hp: e ? e[1] : 0,
                rr: EQ_RR,
                otros: 0,
                seg: false,
                auto: true,
                ops: operariosIniciales(vista, insumo.descripcion),
                ...(e ? { ref: e[0] } : {}),
              })
              if (await guardar(nuevo)) {
                toast(e ? `Tomé los valores de «${e[0]}» de la planilla (USD 2020): revisalos.` : 'Cargá el valor en USD y la potencia del equipo.')
              }
            }}
          >
            Calcular el costo horario de {insumo.codigo}
          </Button>
        </div>
      </div>
    )
  }

  const c = T.equipos[insumo.id]
  const cfg = T.config
  const set = (cambio: Partial<Equipo>) => guardar({ ...eq, ...cambio })
  const f = (t: string, k: 'usd' | 'hp' | 'vu' | 'rr' | 'gas' | 'ace' | 'otros', o: { pct?: boolean; ph?: string } = {}) => (
    <Campo label={t}>
      <Numero
        value={eq[k]}
        pct={o.pct}
        placeholder={o.ph}
        ariaLabel={t}
        onSave={(v) => {
          const n: Equipo = { ...eq }
          if (v === null) delete n[k]
          else n[k] = v
          if (k === 'gas' || k === 'ace') n.auto = false
          return guardar(k === 'hp' ? consumosAuto(n) : n)
        }}
      />
    </Campo>
  )
  const faltan = [!cfg.gasoil ? 'gasoil' : '', !cfg.aceite ? 'aceite' : ''].filter(Boolean)

  return (
    <div className="space-y-3 rounded-lg border border-border bg-card p-3 text-sm">
      {faltan.length > 0 && (
        <div className="rounded-md bg-amber-500/10 px-3 py-2 text-amber-800 dark:text-amber-300">
          Falta el precio del litro de {faltan.join(' y del ')}. Se carga en la pestaña{' '}
          <button type="button" className="underline" onClick={onIrATransporte}>
            Transporte
          </button>{' '}
          y vale para equipos y vehículos.
        </div>
      )}
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_300px]">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Campo label="Tomar valores de la planilla CyP (USD feb. 2020)" className="col-span-full">
            <select
              value=""
              className={selectCls}
              onChange={(e) => {
                const x = EQUIPOS_PLANILLA[Number(e.target.value)]
                if (x) void guardar(consumosAuto({ ...eq, ref: x[0], hp: x[1], usd: x[2] }))
              }}
            >
              <option value="">{eq.ref ? `Tomado de: ${eq.ref}` : 'Elegí un equipo de la lista…'}</option>
              {EQUIPOS_PLANILLA.map((x, k) => (
                <option key={k} value={k}>
                  {x[0]} · {fmtNum(x[1])} HP · U$S {fmtNum(x[2])}
                </option>
              ))}
            </select>
          </Campo>
          {f('Valor de mercado (USD)', 'usd')}
          {f('Potencia (HP)', 'hp')}
          {f('Vida útil (h)', 'vu', { ph: `${fmtNum(cfg.vu)} (general)` })}
          {f('Rep. y repuestos (% de amort.)', 'rr', { pct: true, ph: '75' })}
          {f('Gasoil (lt/h)', 'gas', { ph: '0,15 × HP' })}
          {f('Aceite (lt/h)', 'ace', { ph: '0,003 × HP' })}
          {f('Otros ($/h)', 'otros', { ph: 'cubiertas, cuchillas…' })}
          <label className="flex items-center gap-2 self-end pb-1.5 text-xs text-muted-foreground">
            <input type="checkbox" checked={!!eq.seg} onChange={(e) => void set({ seg: e.target.checked })} />
            Seguro y patente ({fmtPct(cfg.seg)} anual)
          </label>
          <Operarios
            titulo="Operarios (por hora de equipo)"
            ops={eq.ops ?? []}
            vista={vista}
            precio={precioMO}
            onCambiar={(cambio) => {
              const ops = structuredClone(eq.ops ?? [])
              cambio(ops)
              return set({ ops })
            }}
          />
          <p className="col-span-full text-xs text-muted-foreground">
            Gasoil a {fmtARS(cfg.gasoil)}/lt y aceite a {fmtARS(cfg.aceite)}/lt (pestaña Transporte). Consumos sugeridos: 0,15 lt de gasoil por
            HP y por hora (planilla) y 0,003 lt de aceite por HP y por hora; se recalculan al cambiar la potencia hasta que los edites. El
            coeficiente de ajuste no se aplica: el costo ya sale de precios actuales.
          </p>
        </div>
        <div className="border-t border-border/60 pt-2 md:border-l md:border-t-0 md:pt-0">
          <TablaCostos
            filas={[
              { t: 'Amortización e intereses', v: c?.aei ?? 0 },
              { t: 'Reparaciones y repuestos', v: c?.rr ?? 0 },
              { t: 'Gasoil', v: c?.gasoil ?? 0 },
              { t: 'Aceite', v: c?.aceite ?? 0 },
              ...(c?.otros ? [{ t: 'Otros', v: c.otros }] : []),
              ...(eq.seg ? [{ t: 'Seguro y patente', v: c?.seg ?? 0 }] : []),
              { t: 'Operarios', v: c?.mo ?? 0 },
              { t: 'Costo por hora', v: c?.hora ?? 0, total: true },
              ...(insumo.transporte
                ? [
                    { t: '+ Transporte / traslado', v: insumo.transporte },
                    { t: 'Precio de cálculo', v: insumo.precioCalculo, total: true },
                  ]
                : []),
              { t: 'Valor del equipo', v: c?.valor ?? 0, tenue: true },
              { t: 'Precio manual anterior', v: insumo.precioBase, tenue: true },
            ]}
          />
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={async () => {
            if (await guardar(null)) toast('El equipo vuelve a usar el precio cargado a mano.')
          }}
        >
          Volver al precio manual
        </Button>
        <Button size="sm" variant="ghost" onClick={onCerrar}>
          Cerrar
        </Button>
      </div>
    </div>
  )
}
