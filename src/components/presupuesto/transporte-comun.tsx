'use client'

/**
 * Shared pieces of the Transporte tab and the equipment hourly cost panel:
 * reading and saving the transport config, and small form fields.
 */
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { calcularTransporte, TR_DEF, type Transporte, type Vehiculo } from '@/lib/presupuesto/calculo'
import type { Snapshot } from '@/lib/presupuesto/local'
import { fmtARS } from '@/lib/presupuesto/format'
import { cn } from '@/lib/utils'
import { CampoNumero } from './campos'
import { usePresupuesto } from './presupuesto-context'

const MO = (s: Snapshot, re: RegExp) => s.insumos.find((i) => i.tipo === 'MO' && re.test(i.codigo))

/**
 * What the tab shows before anything is saved (as the app): the spreadsheet's
 * defaults and its three vehicles (values in USD of 2020) as a starting point.
 * It's saved with the first change.
 */
export function transporteInicial(s: Snapshot): Transporte {
  const of = MO(s, /^OF/i)
  const ay = MO(s, /^AY/i)
  const ops = of ? [{ c: of.codigo, n: 1 }] : []
  const v = (id: string, d: string, capT: number, capM3: number, hp: number, usd: number, kmd: number, cub: number): Vehiculo => ({
    id, d, capT, capM3, hp, usd, kmd, gas: +(hp * 0.001).toFixed(3), ace: +(hp * 0.00002).toFixed(4), cub, pcub: 0, vcub: 45000, rr: 0.5, ops: ops.map((o) => ({ ...o })),
  })
  return {
    ...TR_DEF,
    ac: ay ? ay.codigo : TR_DEF.ac,
    obra: null,
    rutas: [],
    links: [],
    veh: [
      v('v1', 'Camión con acoplado 30 t', 30, 24, 300, 168000, 320, 18),
      v('v2', 'Camión volcador 10 t / 6 m³', 10, 6, 145, 21875, 200, 6),
      v('v3', 'Carretón para traslado de equipos', 25, 0, 260, 148000, 200, 14),
    ],
  }
}

/** The transport config (saved, or the initial one) and a way to change it. */
export function useTransporte() {
  const { vista, editar } = usePresupuesto()
  const guardado = vista?.info.transporte ?? null
  const tr = useMemo(() => guardado ?? (vista ? transporteInicial(vista) : null), [guardado, vista])
  // Latest value, also right after a change that hasn't re-rendered yet (two changes in a row).
  const ultimo = useRef<Transporte | null>(tr)
  useEffect(() => {
    ultimo.current = tr
  }, [tr])
  const calculo = useMemo(
    () => (vista && tr ? calcularTransporte({ ...vista.info, transporte: tr }, vista.insumos, vista.apu, vista.mediciones) : null),
    [vista, tr]
  )

  const guardar = useCallback(
    (cambio: (t: Transporte) => void) => {
      if (!ultimo.current) return
      const t = structuredClone(ultimo.current)
      t.veh ??= []
      t.rutas ??= []
      t.links ??= []
      cambio(t)
      ultimo.current = t
      return editar({ op: 'transporte', data: t })
    },
    [editar]
  )
  const actual = useCallback(() => ultimo.current, [])
  return { tr, guardado: !!guardado, calculo, guardar, actual }
}

export function nuevoIdCorto() {
  return Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4)
}

export const fmtKm = (v: number | null | undefined) =>
  v === null || v === undefined ? '—' : new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 }).format(v)

/** Number field; pct shows a fraction as a percentage. */
export function Numero({
  value,
  onSave,
  pct,
  placeholder,
  ariaLabel,
  className,
}: {
  value: number | null | undefined
  onSave: (v: number | null) => unknown
  pct?: boolean
  placeholder?: string
  ariaLabel: string
  className?: string
}) {
  const v = value === null || value === undefined ? null : pct ? +(value * 100).toFixed(6) : value
  return (
    <CampoNumero
      value={v}
      placeholder={placeholder}
      ariaLabel={ariaLabel}
      className={cn('border-border/60 bg-background', className)}
      onSave={(n) => onSave(n === null ? null : pct ? n / 100 : n)}
    />
  )
}

/** Label above a field. */
export function Campo({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cn('flex min-w-0 flex-col gap-1 text-xs text-muted-foreground', className)}>
      <span className="truncate" title={label}>{label}</span>
      {children}
    </label>
  )
}

/** Cost breakdown (label, amount) with total rows in bold. */
export function TablaCostos({ filas }: { filas: { t: React.ReactNode; v: number | null; total?: boolean; tenue?: boolean }[] }) {
  return (
    <table className="w-full text-sm">
      <tbody>
        {filas.map((f, k) => (
          <tr key={k} className={cn(f.total && 'border-t border-border font-semibold', f.tenue && 'text-muted-foreground')}>
            <td className="px-3 py-1">{f.t}</td>
            <td className="px-3 py-1 text-right tabular-nums">{fmtARS(f.v)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export const selectCls = 'h-8 w-full min-w-0 rounded-md border border-border/60 bg-background px-2 text-sm outline-none focus:border-primary'

/** Labour insumos to choose an operator from. */
export function OpcionesMO({ vista, precio }: { vista: Snapshot; precio: (id: string) => number }) {
  return (
    <>
      <option value="">—</option>
      {vista.insumos
        .filter((i) => i.tipo === 'MO')
        .map((i) => (
          <option key={i.id} value={i.codigo}>
            {i.codigo} · {i.descripcion} ({fmtARS(precio(i.id))}/{i.unidad ?? 'h'})
          </option>
        ))}
    </>
  )
}
