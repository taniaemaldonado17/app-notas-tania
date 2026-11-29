/** Run with: npm run test:mcp */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildTemplateFromPlan } from './page-plan.ts'
import { pagePlanSchema, type PagePlan } from './page-plan-schema.ts'

const plan: PagePlan = {
  resumen: 'Armé el seguimiento del desarrollo.',
  titulo: 'Desarrollo de la app',
  icono: '💻',
  subtitulo: 'Backlog, sprints y reuniones',
  bases: [
    {
      titulo: 'Sprints',
      icono: '🏃',
      nombre_columna_titulo: 'Sprint',
      propiedades: [{ nombre: 'Inicio', tipo: 'fecha', opciones: [], relacion_con: null, formato: null, formula: null }],
      vistas: [],
      filas: [{ titulo: 'Sprint 1', icono: null, valores: [{ propiedad: 'Inicio', valor: 'hoy' }], contenido_markdown: null }],
    },
    {
      titulo: 'Backlog',
      icono: '📋',
      nombre_columna_titulo: 'Tarea',
      propiedades: [
        { nombre: 'Estado', tipo: 'estado', opciones: [{ nombre: 'Pendiente', color: 'gray' }, { nombre: 'Hecho', color: 'green' }], relacion_con: null, formato: null, formula: null },
        { nombre: 'Etiquetas', tipo: 'seleccion_multiple', opciones: [{ nombre: 'Front', color: 'blue' }, { nombre: 'Back', color: 'purple' }], relacion_con: null, formato: null, formula: null },
        { nombre: 'Puntos', tipo: 'numero', opciones: [], relacion_con: null, formato: 'numero', formula: null },
        { nombre: 'Entrega', tipo: 'fecha', opciones: [], relacion_con: null, formato: null, formula: null },
        { nombre: 'Sprint', tipo: 'relacion', opciones: [], relacion_con: 'Sprints', formato: null, formula: null },
      ],
      vistas: [
        { nombre: 'Por estado', tipo: 'tablero', icono: null, agrupar_por: 'Estado', fecha: null, fecha_fin: null, filtros: [], orden: [] },
        { nombre: 'Pendientes', tipo: 'tabla', icono: null, agrupar_por: null, fecha: null, fecha_fin: null, filtros: [{ propiedad: 'Estado', op: 'es', valor: 'Pendiente' }], orden: [{ propiedad: 'Entrega', direccion: 'asc' }] },
        { nombre: 'Mal armada', tipo: 'tablero', icono: null, agrupar_por: 'Puntos', fecha: null, fecha_fin: null, filtros: [], orden: [] },
      ],
      filas: [
        {
          titulo: 'Login con Google',
          icono: null,
          valores: [
            { propiedad: 'Estado', valor: 'Pendiente' },
            { propiedad: 'Etiquetas', valor: 'Front, Back' },
            { propiedad: 'Puntos', valor: '3' },
            { propiedad: 'Entrega', valor: 'hoy+5' },
            { propiedad: 'Sprint', valor: 'Sprint 1' },
            { propiedad: 'No existe', valor: 'x' },
          ],
          contenido_markdown: '## Criterios\n- [ ] Botón',
        },
      ],
    },
  ],
  acciones_rapidas: [{ etiqueta: 'Nueva tarea', base: 'Backlog', valores: [{ propiedad: 'Entrega', valor: 'hoy+7' }], plantilla_markdown: '## Detalle' }],
  indicadores: [
    { etiqueta: 'Pendientes', icono: '⏳', color: 'yellow', base: 'Backlog', calculo: 'cantidad', propiedad: null, filtros: [{ propiedad: 'Estado', op: 'es', valor: 'Pendiente' }] },
    { etiqueta: 'Puntos', icono: '🎯', color: 'blue', base: 'Backlog', calculo: 'suma', propiedad: 'Puntos', filtros: [] },
  ],
  secciones: [
    { tipo: 'titulo', titulo: 'Trabajo', icono: null, base: null, vista: null },
    { tipo: 'vista', titulo: 'Tablero', icono: '📋', base: 'Backlog', vista: 'Por estado' },
    { tipo: 'vista', titulo: 'Fantasma', icono: null, base: 'Nada', vista: null },
  ],
}

test('the schema accepts a plan', () => {
  assert.ok(pagePlanSchema.safeParse(plan).success)
})

test('builds databases, relations, rows, views and dashboard', () => {
  const { template, warnings } = buildTemplateFromPlan(plan, (md) => `MD:${md}`)
  assert.equal(template.title, 'Desarrollo de la app')
  const [sprints, backlog] = template.databases
  assert.equal(backlog.properties[0].name, 'Tarea')
  // Relation adds the inverse list to Sprints.
  const rel = backlog.properties.find((p) => p.name === 'Sprint')!
  assert.equal(rel.relationDatabaseId, sprints.id)
  assert.ok(sprints.properties.some((p) => p.type === 'backlink'))

  const row = backlog.rows[0]
  const estado = backlog.properties.find((p) => p.name === 'Estado')!
  assert.equal(row.values[estado.id], estado.options![0].id)
  assert.equal((row.values[backlog.properties.find((p) => p.name === 'Etiquetas')!.id] as string[]).length, 2)
  assert.equal(row.values[backlog.properties.find((p) => p.name === 'Puntos')!.id], 3)
  assert.match(String(row.values[backlog.properties.find((p) => p.name === 'Entrega')!.id]), /^\d{4}-\d{2}-\d{2}$/)
  assert.deepEqual(row.values[rel.id], [sprints.rows[0].id])
  assert.equal(row.content, 'MD:## Criterios\n- [ ] Botón')

  // Wrong view is skipped with a warning; Sprints gets a default table.
  assert.deepEqual(backlog.views.map((v) => v.name), ['Por estado', 'Pendientes'])
  assert.equal(backlog.views[1].filters.length, 1)
  assert.equal(sprints.views.length, 1)
  assert.ok(warnings.some((w) => w.includes('Mal armada')))
  assert.ok(warnings.some((w) => w.includes('No existe')))

  const types = template.layout.sections.map((s) => s.type)
  assert.deepEqual(types, ['actions', 'stats', 'heading', 'view'])
  const actions = template.layout.sections[0] as { items: { values: Record<string, unknown>; content?: string | null }[] }
  assert.equal(Object.values(actions.items[0].values)[0], 'today+7')
  assert.equal(actions.items[0].content, 'MD:## Detalle')
  const stats = template.layout.sections[1] as { items: { aggregate: string }[] }
  assert.deepEqual(stats.items.map((s) => s.aggregate), ['count', 'sum'])
})
