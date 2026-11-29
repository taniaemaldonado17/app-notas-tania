/**
 * Turns the AI's page plan (page-plan-schema.ts) into the same template the
 * "Seguimiento de proyectos" page is built from, so createDatabasesPage can
 * save it. Pure: no database, no network.
 *
 * Lenient on purpose: a view, filter or value the plan got wrong is left
 * out with a warning instead of failing the whole page.
 */
import { isRelativeDate, makeView, newId, resolveDateToken, type DatabaseDef, type DbRow, type Filter, type LayoutSection, type PageLayout, type QuickAction, type RowValue, type StatItem } from '../db-types.ts'
import { actionValues, buildFilter, buildProperty, buildView, colorOf, StructureError, titleProperty, type ViewSpec } from '../mcp/structure.ts'
import type { BuiltTemplate } from '../templates/arquitectura.ts'
import type { PagePlan } from './page-plan-schema.ts'

const loose = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase()

const clip = (s: string | null | undefined, n: number) => String(s ?? '').trim().slice(0, n)

const reason = (e: unknown) => (e instanceof StructureError ? e.message : e instanceof Error ? e.message : String(e))

type Valor = { propiedad: string; valor: string }

/** Plan values (all text) → the input actionValues expects. */
function rawValues(db: DatabaseDef, valores: Valor[], warn: (m: string) => void): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const { propiedad, valor } of valores) {
    const prop = db.properties.find((p) => loose(p.name) === loose(propiedad))
    if (!prop) {
      warn(`"${db.title}" no tiene la propiedad "${propiedad}"`)
      continue
    }
    if (valor === '' || prop.type === 'title') continue
    out[prop.name] = prop.type === 'multi_select' || prop.type === 'relation' || prop.type === 'person'
      ? valor.split(',').map((v) => v.trim()).filter(Boolean)
      : valor
  }
  return out
}

/** Values one at a time, so a wrong one doesn't take the rest with it. */
function rowValues(
  db: DatabaseDef,
  valores: Valor[],
  databases: DatabaseDef[],
  warn: (m: string) => void,
  /** Rows store real dates; quick actions keep 'today+7' so it moves with the day. */
  resolveDates: boolean
): Record<string, RowValue> {
  const out: Record<string, RowValue> = {}
  for (const [k, v] of Object.entries(rawValues(db, valores, warn))) {
    try {
      Object.assign(out, actionValues(db, { [k]: v }, [], databases))
    } catch (e) {
      warn(reason(e))
    }
  }
  if (resolveDates) {
    for (const [k, v] of Object.entries(out)) {
      if (db.properties.find((p) => p.id === k)?.type === 'date' && isRelativeDate(v)) out[k] = resolveDateToken(v)
    }
  }
  return out
}

function filters(db: DatabaseDef, specs: PagePlan['indicadores'][number]['filtros'], databases: DatabaseDef[], warn: (m: string) => void): Filter[] {
  const out: Filter[] = []
  for (const f of specs) {
    try {
      out.push(buildFilter(db, { propiedad: f.propiedad, op: f.op, valor: f.valor ?? undefined }, databases, []))
    } catch (e) {
      warn(reason(e))
    }
  }
  return out
}

export function buildTemplateFromPlan(
  plan: PagePlan,
  /** Markdown → stored page content (blocks), injected so this stays pure. */
  toContent: (markdown: string) => string | null
): { template: BuiltTemplate; warnings: string[] } {
  const warnings: string[] = []
  const warn = (m: string) => {
    if (!warnings.includes(m)) warnings.push(m)
  }

  const specs = plan.bases.slice(0, 8)
  if (!specs.length) throw new StructureError('El plan no tiene ninguna base de datos')

  /* Databases with their title column. */
  const databases: DatabaseDef[] = specs.map((b, i) => ({
    id: newId('db'),
    pageId: '',
    title: clip(b.titulo, 200) || `Base ${i + 1}`,
    icon: clip(b.icono, 16) || null,
    position: i,
    properties: [titleProperty(b.nombre_columna_titulo)],
    views: [],
    rows: [],
  }))
  const byName = (name: string | null | undefined) => {
    const n = loose(String(name ?? ''))
    return databases.find((d) => loose(d.title) === n) ?? databases.find((d) => loose(d.title).includes(n) && n)
  }

  /* Properties: plain ones first, then relations (they need the other bases). */
  for (const pass of ['plain', 'relation'] as const) {
    specs.forEach((b, i) => {
      const db = databases[i]
      for (const p of b.propiedades.slice(0, 40)) {
        if ((p.tipo === 'relacion') !== (pass === 'relation')) continue
        try {
          const { property, backlink } = buildProperty(
            db,
            {
              nombre: p.nombre,
              tipo: p.tipo,
              opciones: p.opciones,
              relacion_con: p.relacion_con ?? undefined,
              formato: p.formato ?? undefined,
              formula: p.formula ?? undefined,
            },
            databases
          )
          db.properties.push(property)
          if (backlink) databases.find((d) => d.id === backlink.databaseId)?.properties.push(backlink.property)
        } catch (e) {
          warn(reason(e))
        }
      }
    })
  }

  /* Rows: titles first so relations between them can be found, then values. */
  const now = new Date().toISOString()
  specs.forEach((b, i) => {
    databases[i].rows = b.filas.slice(0, 30).map((r, k): DbRow => ({
      id: newId('row'),
      databaseId: databases[i].id,
      title: clip(r.titulo, 500) || 'Sin título',
      icon: clip(r.icono, 16) || null,
      values: {},
      position: k,
      createdById: null,
      createdAt: now,
      updatedAt: now,
    }))
  })
  const contents = new Map<string, string | null>()
  specs.forEach((b, i) => {
    b.filas.slice(0, 30).forEach((r, k) => {
      const row = databases[i].rows[k]
      row.values = rowValues(databases[i], r.valores, databases, warn, true)
      if (r.contenido_markdown?.trim()) contents.set(row.id, toContent(r.contenido_markdown))
    })
  })

  /* Views; every base keeps at least a table. */
  specs.forEach((b, i) => {
    const db = databases[i]
    for (const v of b.vistas.slice(0, 12)) {
      const spec: ViewSpec = {
        nombre: v.nombre,
        tipo: v.tipo,
        icono: v.icono ?? undefined,
        agrupar_por: v.agrupar_por ?? undefined,
        fecha: v.fecha ?? undefined,
        fecha_fin: v.fecha_fin ?? undefined,
        orden: v.orden,
      }
      try {
        const view = buildView(db, spec, databases, [])
        view.filters = filters(db, v.filtros, databases, warn)
        db.views.push(view)
      } catch (e) {
        warn(`Vista "${v.nombre}" de "${db.title}": ${reason(e)}`)
      }
    }
    if (!db.views.length) db.views.push(makeView('table', db, 'Tabla'))
  })

  /* Dashboard: quick actions, indicators, then the chosen views. */
  const sections: LayoutSection[] = []

  const actions: QuickAction[] = []
  for (const a of plan.acciones_rapidas.slice(0, 8)) {
    const db = byName(a.base)
    if (!db) {
      warn(`La acción "${a.etiqueta}" apunta a una base que no existe ("${a.base}")`)
      continue
    }
    actions.push({
      id: newId('qa'),
      label: clip(a.etiqueta, 80) || 'Nuevo',
      databaseId: db.id,
      values: rowValues(db, a.valores, databases, warn, false),
      ...(a.plantilla_markdown?.trim() ? { content: toContent(a.plantilla_markdown) } : {}),
    })
  }
  if (actions.length) sections.push({ id: newId('sec'), type: 'actions', items: actions })

  const stats: StatItem[] = []
  for (const s of plan.indicadores.slice(0, 8)) {
    const db = byName(s.base)
    if (!db) {
      warn(`El indicador "${s.etiqueta}" apunta a una base que no existe ("${s.base}")`)
      continue
    }
    const stat: StatItem = {
      id: newId('stat'),
      label: clip(s.etiqueta, 80) || 'Indicador',
      icon: clip(s.icono, 16) || undefined,
      color: colorOf(s.color),
      databaseId: db.id,
      aggregate: 'count',
      filters: filters(db, s.filtros, databases, warn),
    }
    if (s.calculo === 'suma') {
      const prop = db.properties.find((p) => loose(p.name) === loose(String(s.propiedad ?? '')))
      if (prop && (prop.type === 'number' || prop.type === 'formula')) {
        stat.aggregate = 'sum'
        stat.propertyId = prop.id
      } else {
        warn(`El indicador "${s.etiqueta}" suma "${s.propiedad}", que no es un número: queda como cantidad`)
      }
    }
    stats.push(stat)
  }
  if (stats.length) sections.push({ id: newId('sec'), type: 'stats', items: stats })

  for (const s of plan.secciones.slice(0, 16)) {
    if (s.tipo === 'titulo') {
      if (clip(s.titulo, 200)) sections.push({ id: newId('sec'), type: 'heading', text: clip(s.titulo, 200) })
      continue
    }
    const db = byName(s.base)
    const view = db?.views.find((v) => loose(v.name) === loose(String(s.vista ?? ''))) ?? db?.views[0]
    if (!db || !view) {
      warn(`La sección "${s.titulo}" apunta a una base que no existe ("${s.base}")`)
      continue
    }
    sections.push({ id: newId('sec'), type: 'view', title: clip(s.titulo, 200) || view.name, icon: clip(s.icono, 16) || undefined, databaseId: db.id, viewId: view.id })
  }
  // A dashboard with nothing to look at: show each base's first view.
  if (!sections.some((s) => s.type === 'view')) {
    for (const db of databases) sections.push({ id: newId('sec'), type: 'view', title: db.title, icon: db.icon ?? undefined, databaseId: db.id, viewId: db.views[0].id })
  }

  const layout: PageLayout = { showSources: true, sections }

  return {
    warnings,
    template: {
      title: clip(plan.titulo, 200) || 'Nueva página',
      icon: clip(plan.icono, 16) || '✨',
      subtitle: clip(plan.subtitulo, 500),
      layout,
      databases: databases.map((d) => ({
        id: d.id,
        title: d.title,
        icon: d.icon,
        position: d.position,
        properties: d.properties,
        views: d.views,
        rows: d.rows.map((r) => ({ id: r.id, title: r.title, icon: r.icon, values: r.values, position: r.position, content: contents.get(r.id) ?? null })),
      })),
    },
  }
}
