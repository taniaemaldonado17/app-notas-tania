/**
 * "Reuniones": a database of meetings whose rows are the minutes (minutas).
 * Every project page can have one (the sidebar creates it on demand), and the
 * templates include it.
 */
import { newId, TITLE_PROPERTY_ID, type OptionColor, type PropertyDef, type SelectOption, type ViewDef } from '@/lib/db-types'
import { markdownToBlocks } from '@/lib/md-blocks'
import { serializeDoc } from '@/lib/blocks'

/** Titles that count as "the meetings database" of a page. */
export const REUNIONES_TITLE_RE = /reuni|minuta/i

/** Initial content of a new minute. */
export const MINUTA_MARKDOWN = `## Temario

- Tema 1

## Notas



## Decisiones

- Qué se decidió

## Próximos pasos

- [ ] Tarea — responsable — fecha
`

export function minutaContent(): string | null {
  return serializeDoc(markdownToBlocks(MINUTA_MARKDOWN))
}

const opt = (name: string, color: OptionColor): SelectOption => ({ id: newId('opt'), name, color })

export type ReunionesDatabase = {
  id: string
  title: string
  icon: string
  properties: PropertyDef[]
  views: ViewDef[]
  /** Ids the templates use for quick actions and dashboard sections. */
  ids: { fecha: string; tipo: string; recientes: string; calendario: string; todas: string }
  tipos: Record<string, SelectOption>
}

/**
 * @param kinds  Meeting types (first one is the default for quick actions).
 * @param relation  Optional relation to another database of the page (e.g. Proyectos, Sprints).
 */
export function buildReunionesDatabase(opts: {
  id?: string
  kinds?: [string, OptionColor][]
  relation?: { databaseId: string; name: string; propertyId?: string }
} = {}): ReunionesDatabase {
  const P = {
    fecha: newId('prop'),
    tipo: newId('prop'),
    participantes: newId('prop'),
    otros: newId('prop'),
    proxima: newId('prop'),
    relacion: opts.relation?.propertyId ?? newId('prop'),
  }
  const kinds = opts.kinds ?? [
    ['Reunión interna', 'blue'],
    ['Con cliente', 'green'],
    ['Seguimiento', 'yellow'],
    ['Otra', 'gray'],
  ]
  const tipos = Object.fromEntries(kinds.map(([name, color]) => [name, opt(name, color)]))

  const properties: PropertyDef[] = [
    { id: TITLE_PROPERTY_ID, name: 'Reunión', type: 'title' },
    { id: P.fecha, name: 'Fecha', type: 'date' },
    { id: P.tipo, name: 'Tipo', type: 'select', options: Object.values(tipos) },
    ...(opts.relation
      ? [{ id: P.relacion, name: opts.relation.name, type: 'relation' as const, relationDatabaseId: opts.relation.databaseId }]
      : []),
    { id: P.participantes, name: 'Participantes', type: 'person' },
    { id: P.otros, name: 'Otros asistentes', type: 'text' },
    { id: P.proxima, name: 'Próxima reunión', type: 'date' },
  ]
  const visible = properties.filter((p) => p.type !== 'title').map((p) => p.id)

  const V = { recientes: newId('view'), calendario: newId('view'), todas: newId('view') }
  const views: ViewDef[] = [
    {
      id: V.recientes,
      name: 'Recientes',
      type: 'list',
      icon: '🕑',
      filters: [],
      sorts: [{ propertyId: P.fecha, direction: 'desc' }],
      visibleProperties: [P.fecha, P.tipo, ...(opts.relation ? [P.relacion] : [])],
    },
    { id: V.calendario, name: 'Calendario', type: 'calendar', icon: '📅', filters: [], sorts: [], dateProperty: P.fecha, visibleProperties: [P.tipo] },
    { id: V.todas, name: 'Todas', type: 'table', icon: '📝', filters: [], sorts: [{ propertyId: P.fecha, direction: 'desc' }], visibleProperties: visible },
  ]

  return {
    id: opts.id ?? newId('db'),
    title: 'Reuniones',
    icon: '📝',
    properties,
    views,
    ids: { fecha: P.fecha, tipo: P.tipo, recientes: V.recientes, calendario: V.calendario, todas: V.todas },
    tipos,
  }
}
