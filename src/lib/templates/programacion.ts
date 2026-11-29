/**
 * "Desarrollo de software": a generic page to follow one app or system being
 * built. Linked databases (Tareas, Sprints / versiones, Reuniones,
 * Documentación), their views, a dashboard and a few example rows. Meant as a
 * starting point the user then customises.
 */
import {
  newId,
  TITLE_PROPERTY_ID,
  type Filter,
  type OptionColor,
  type PageLayout,
  type PropertyDef,
  type RowValue,
  type SelectOption,
  type ViewDef,
} from '@/lib/db-types'
import { markdownToBlocks } from '@/lib/md-blocks'
import { serializeDoc } from '@/lib/blocks'
import type { BuiltTemplate, TemplateDatabase } from '@/lib/templates/arquitectura'
import { buildReunionesDatabase, MINUTA_MARKDOWN, minutaContent } from '@/lib/templates/reuniones'

const opt = (name: string, color: OptionColor): SelectOption => ({ id: newId('opt'), name, color })

function day(offset: number): string {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

const doc = (md: string) => serializeDoc(markdownToBlocks(md))

const BUG_MARKDOWN = `## Qué pasa

## Pasos para reproducirlo

1. Entrar a…

## Qué debería pasar

## Entorno

- Navegador / dispositivo:
- Versión:
`

const TAREA_MARKDOWN = `## Objetivo

## Criterios de aceptación

- [ ] Qué tiene que pasar para darla por terminada

## Notas técnicas

`

export function buildProgramacionTemplate(withExamples = true): BuiltTemplate {
  const tareasId = newId('db')
  const sprintsId = newId('db')
  const docsId = newId('db')

  /* --------------------------------- Sprints --------------------------------- */
  const S = { estado: newId('prop'), inicio: newId('prop'), fin: newId('prop'), objetivo: newId('prop'), tareas: newId('prop') }
  const estadoS = {
    planificado: opt('🗓️ Planificado', 'gray'),
    curso: opt('🏃 En curso', 'blue'),
    terminado: opt('✅ Terminado', 'green'),
  }

  /* --------------------------------- Tareas ---------------------------------- */
  const T = {
    tipo: newId('prop'),
    estado: newId('prop'),
    prioridad: newId('prop'),
    area: newId('prop'),
    responsable: newId('prop'),
    sprint: newId('prop'),
    estimacion: newId('prop'),
    fecha: newId('prop'),
    rama: newId('prop'),
    enlace: newId('prop'),
  }
  const tipo = {
    funcionalidad: opt('✨ Funcionalidad', 'blue'),
    bug: opt('🐞 Bug', 'red'),
    mejora: opt('🔧 Mejora', 'purple'),
    tecnica: opt('⚙️ Técnica', 'gray'),
    docs: opt('📄 Documentación', 'brown'),
  }
  const estado = {
    backlog: opt('📥 Backlog', 'gray'),
    porHacer: opt('🔲 Por hacer', 'default'),
    curso: opt('🔄 En curso', 'blue'),
    revision: opt('👀 En revisión', 'yellow'),
    pruebas: opt('🧪 En pruebas', 'orange'),
    hecho: opt('✅ Hecho', 'green'),
  }
  const prioridad = { alta: opt('🔴 Alta', 'red'), media: opt('🟠 Media', 'orange'), baja: opt('🟢 Baja', 'green') }
  const area = {
    frontend: opt('Frontend', 'blue'),
    backend: opt('Backend', 'purple'),
    db: opt('Base de datos', 'brown'),
    ux: opt('Diseño / UX', 'pink'),
    infra: opt('Infra / Deploy', 'gray'),
    tests: opt('Tests', 'yellow'),
  }

  /* ------------------------------ Documentación ------------------------------ */
  const D = { tipo: newId('prop'), area: newId('prop'), enlace: newId('prop'), actualizado: newId('prop') }
  const tipoD = {
    requisito: opt('📋 Requisito', 'blue'),
    decision: opt('🧭 Decisión técnica', 'purple'),
    api: opt('🔌 API', 'green'),
    diseno: opt('🎨 Diseño', 'pink'),
    guia: opt('📘 Guía / How-to', 'yellow'),
    recurso: opt('🔗 Recurso', 'gray'),
  }
  const areaD = Object.fromEntries(Object.entries(area).map(([k, o]) => [k, { ...o, id: newId('opt') }])) as typeof area

  /* --------------------------------- Reuniones ------------------------------- */
  const reuniones = buildReunionesDatabase({
    kinds: [
      ['Daily', 'blue'],
      ['Planificación', 'purple'],
      ['Revisión / demo', 'green'],
      ['Retrospectiva', 'yellow'],
      ['Con cliente', 'orange'],
      ['Técnica', 'gray'],
    ],
    relation: { databaseId: sprintsId, name: 'Sprint' },
  })

  const tareasProps: PropertyDef[] = [
    { id: TITLE_PROPERTY_ID, name: 'Tarea', type: 'title' },
    { id: T.tipo, name: 'Tipo', type: 'select', options: Object.values(tipo) },
    { id: T.estado, name: 'Estado', type: 'status', options: Object.values(estado) },
    { id: T.prioridad, name: 'Prioridad', type: 'select', options: Object.values(prioridad) },
    { id: T.area, name: 'Área', type: 'multi_select', options: Object.values(area) },
    { id: T.responsable, name: 'Responsable', type: 'person' },
    { id: T.sprint, name: 'Sprint', type: 'relation', relationDatabaseId: sprintsId },
    { id: T.estimacion, name: 'Estimación (puntos)', type: 'number' },
    { id: T.fecha, name: 'Fecha límite', type: 'date' },
    { id: T.rama, name: 'Rama / PR', type: 'text' },
    { id: T.enlace, name: 'Enlace (issue, PR, diseño)', type: 'url' },
  ]

  const sprintsProps: PropertyDef[] = [
    { id: TITLE_PROPERTY_ID, name: 'Sprint / versión', type: 'title' },
    { id: S.estado, name: 'Estado', type: 'status', options: Object.values(estadoS) },
    { id: S.inicio, name: 'Inicio', type: 'date' },
    { id: S.fin, name: 'Fin', type: 'date' },
    { id: S.objetivo, name: 'Objetivo', type: 'text' },
    { id: S.tareas, name: 'Tareas', type: 'backlink', backlinkDatabaseId: tareasId, backlinkPropertyId: T.sprint },
  ]

  const docsProps: PropertyDef[] = [
    { id: TITLE_PROPERTY_ID, name: 'Documento', type: 'title' },
    { id: D.tipo, name: 'Tipo', type: 'select', options: Object.values(tipoD) },
    { id: D.area, name: 'Área', type: 'multi_select', options: Object.values(areaD) },
    { id: D.enlace, name: 'Enlace', type: 'url' },
    { id: D.actualizado, name: 'Última edición', type: 'updated_time' },
  ]

  /* ---------------------------------- Views ---------------------------------- */
  /** Filter: not done yet (new filter id each time). */
  const open = (): Filter[] => [{ id: newId('f'), propertyId: T.estado, op: 'is_not', value: estado.hecho.id }]
  const tv = { tablero: newId('view'), backlog: newId('view'), bugs: newId('view'), resp: newId('view'), cal: newId('view'), todas: newId('view'), semana: newId('view') }
  const tareasViews: ViewDef[] = [
    {
      id: tv.tablero,
      name: 'Tablero',
      type: 'board',
      icon: '📌',
      filters: [{ id: newId('f'), propertyId: T.estado, op: 'is_not', value: estado.backlog.id }],
      sorts: [{ propertyId: T.prioridad, direction: 'asc' }],
      groupBy: T.estado,
      visibleProperties: [T.tipo, T.prioridad, T.responsable, T.fecha],
    },
    {
      id: tv.backlog,
      name: 'Backlog',
      type: 'table',
      icon: '📥',
      filters: [{ id: newId('f'), propertyId: T.estado, op: 'is', value: estado.backlog.id }],
      sorts: [{ propertyId: T.prioridad, direction: 'asc' }],
      visibleProperties: [T.tipo, T.prioridad, T.area, T.estimacion],
    },
    {
      id: tv.bugs,
      name: 'Bugs abiertos',
      type: 'table',
      icon: '🐞',
      filters: [{ id: newId('f'), propertyId: T.tipo, op: 'is', value: tipo.bug.id }, ...open()],
      sorts: [{ propertyId: T.prioridad, direction: 'asc' }],
      visibleProperties: [T.estado, T.prioridad, T.area, T.responsable, T.fecha],
    },
    {
      id: tv.semana,
      name: 'Próximos 7 días',
      type: 'list',
      icon: '⏰',
      filters: [
        { id: newId('f'), propertyId: T.fecha, op: 'on_or_before', value: 'today+7' },
        ...open(),
      ],
      sorts: [{ propertyId: T.fecha, direction: 'asc' }],
      visibleProperties: [T.tipo, T.fecha, T.responsable],
    },
    {
      id: tv.resp,
      name: 'Por responsable',
      type: 'board',
      icon: '👥',
      filters: open(),
      sorts: [],
      groupBy: T.responsable,
      visibleProperties: [T.estado, T.tipo, T.fecha],
    },
    { id: tv.cal, name: 'Entregas', type: 'calendar', icon: '📅', filters: [], sorts: [], dateProperty: T.fecha, visibleProperties: [T.estado] },
    {
      id: tv.todas,
      name: 'Todas',
      type: 'table',
      icon: '🗂️',
      filters: [],
      sorts: [],
      visibleProperties: tareasProps.filter((p) => p.type !== 'title').map((p) => p.id),
    },
  ]

  const sv = { lista: newId('view'), crono: newId('view') }
  const sprintsViews: ViewDef[] = [
    {
      id: sv.lista,
      name: 'Sprints',
      type: 'table',
      icon: '🏃',
      filters: [],
      sorts: [{ propertyId: S.inicio, direction: 'desc' }],
      visibleProperties: [S.estado, S.inicio, S.fin, S.objetivo, S.tareas],
    },
    {
      id: sv.crono,
      name: 'Cronograma',
      type: 'timeline',
      icon: '📆',
      filters: [],
      sorts: [],
      dateProperty: S.inicio,
      endDateProperty: S.fin,
      visibleProperties: [S.estado],
    },
  ]

  const dv = { galeria: newId('view'), tabla: newId('view') }
  const docsViews: ViewDef[] = [
    { id: dv.tabla, name: 'Documentos', type: 'table', icon: '📚', filters: [], sorts: [], visibleProperties: [D.tipo, D.area, D.enlace, D.actualizado] },
    { id: dv.galeria, name: 'Por tipo', type: 'board', icon: '🗃️', filters: [], sorts: [], groupBy: D.tipo, visibleProperties: [D.area] },
  ]

  /* -------------------------------- Examples --------------------------------- */
  const sp = { s1: newId('row'), s2: newId('row') }
  const sprintsRows: TemplateDatabase['rows'] = withExamples
    ? [
        {
          id: sp.s1,
          title: 'Sprint 1 · MVP',
          icon: '🚀',
          position: 0,
          values: { [S.estado]: estadoS.curso.id, [S.inicio]: day(-7), [S.fin]: day(7), [S.objetivo]: 'Login, alta de usuarios y pantalla principal' },
        },
        {
          id: sp.s2,
          title: 'Sprint 2',
          icon: null,
          position: 1,
          values: { [S.estado]: estadoS.planificado.id, [S.inicio]: day(8), [S.fin]: day(21), [S.objetivo]: 'Reportes y notificaciones' },
        },
      ]
    : []

  const t = (
    title: string,
    ti: SelectOption,
    st: SelectOption,
    pr: SelectOption,
    areas: SelectOption[],
    sprint: string | null,
    fecha: number | null,
    extra: Record<string, RowValue> = {},
    content: string | null = null
  ) => ({
    id: newId('row'),
    title,
    icon: null,
    position: 0,
    content,
    values: {
      [T.tipo]: ti.id,
      [T.estado]: st.id,
      [T.prioridad]: pr.id,
      [T.area]: areas.map((a) => a.id),
      [T.sprint]: sprint ? [sprint] : [],
      ...(fecha !== null ? { [T.fecha]: day(fecha) } : {}),
      ...extra,
    } as Record<string, RowValue>,
  })

  const tareasRows: TemplateDatabase['rows'] = withExamples
    ? [
        t('Pantalla de inicio de sesión', tipo.funcionalidad, estado.curso, prioridad.alta, [area.frontend, area.backend], sp.s1, 3, { [T.estimacion]: 5, [T.rama]: 'feature/login' }, doc(TAREA_MARKDOWN)),
        t('Modelo de datos de usuarios', tipo.tecnica, estado.revision, prioridad.alta, [area.db, area.backend], sp.s1, 1, { [T.estimacion]: 3 }),
        t('El botón Guardar no responde en Safari', tipo.bug, estado.porHacer, prioridad.alta, [area.frontend], sp.s1, 2, {}, doc(BUG_MARKDOWN)),
        t('Configurar deploy automático', tipo.tecnica, estado.hecho, prioridad.media, [area.infra], sp.s1, -2, { [T.estimacion]: 2 }),
        t('Diseño de la pantalla principal', tipo.funcionalidad, estado.pruebas, prioridad.media, [area.ux, area.frontend], sp.s1, 5, { [T.estimacion]: 3 }),
        t('Exportar reportes a PDF', tipo.funcionalidad, estado.backlog, prioridad.media, [area.backend], sp.s2, null, { [T.estimacion]: 8 }),
        t('Notificaciones por email', tipo.funcionalidad, estado.backlog, prioridad.baja, [area.backend], sp.s2, null),
        t('Documentar la API de usuarios', tipo.docs, estado.backlog, prioridad.baja, [area.backend], null, null),
      ].map((row, i) => ({ ...row, position: i }))
    : []

  const reunionesRows: TemplateDatabase['rows'] = withExamples
    ? [
        {
          id: newId('row'),
          title: 'Planificación del Sprint 1',
          icon: null,
          position: 0,
          values: {
            [reuniones.ids.fecha]: day(-7),
            [reuniones.ids.tipo]: reuniones.tipos['Planificación'].id,
            [reuniones.properties.find((p) => p.type === 'relation')!.id]: [sp.s1],
          },
          content: doc(MINUTA_MARKDOWN.replace('- Tema 1', '- Alcance del MVP\n- Reparto de tareas')),
        },
      ]
    : []

  const docsRows: TemplateDatabase['rows'] = withExamples
    ? [
        { id: newId('row'), title: 'Requisitos del MVP', icon: '📋', position: 0, values: { [D.tipo]: tipoD.requisito.id } },
        { id: newId('row'), title: 'Stack y arquitectura', icon: '🧭', position: 1, values: { [D.tipo]: tipoD.decision.id, [D.area]: [areaD.backend.id, areaD.infra.id] } },
        { id: newId('row'), title: 'Accesos y entornos (sin contraseñas)', icon: '🔗', position: 2, values: { [D.tipo]: tipoD.recurso.id, [D.area]: [areaD.infra.id] } },
      ]
    : []

  /* -------------------------------- Dashboard -------------------------------- */
  const abiertas = (extra: Filter[] = []): Filter[] => [...open(), ...extra]
  const layout: PageLayout = {
    showSources: true,
    sections: [
      {
        id: newId('sec'),
        type: 'actions',
        items: [
          { id: newId('qa'), label: 'Nueva tarea', databaseId: tareasId, values: { [T.tipo]: tipo.funcionalidad.id, [T.estado]: estado.porHacer.id }, content: doc(TAREA_MARKDOWN) },
          { id: newId('qa'), label: 'Reportar bug', databaseId: tareasId, values: { [T.tipo]: tipo.bug.id, [T.estado]: estado.porHacer.id, [T.prioridad]: prioridad.alta.id }, content: doc(BUG_MARKDOWN) },
          { id: newId('qa'), label: 'Nueva minuta', databaseId: reuniones.id, values: { [reuniones.ids.fecha]: 'today' }, content: minutaContent() },
          { id: newId('qa'), label: 'Nuevo documento', databaseId: docsId, values: {} },
        ],
      },
      {
        id: newId('sec'),
        type: 'stats',
        items: [
          { id: newId('stat'), label: 'Tareas abiertas', icon: '📌', color: 'blue', databaseId: tareasId, aggregate: 'count', filters: abiertas() },
          { id: newId('stat'), label: 'Bugs abiertos', icon: '🐞', color: 'red', databaseId: tareasId, aggregate: 'count', filters: abiertas([{ id: newId('f'), propertyId: T.tipo, op: 'is', value: tipo.bug.id }]) },
          { id: newId('stat'), label: 'En revisión', icon: '👀', color: 'yellow', databaseId: tareasId, aggregate: 'count', filters: [{ id: newId('f'), propertyId: T.estado, op: 'is', value: estado.revision.id }] },
          { id: newId('stat'), label: 'Vencidas', icon: '⏰', color: 'orange', databaseId: tareasId, aggregate: 'count', filters: abiertas([{ id: newId('f'), propertyId: T.fecha, op: 'before', value: 'today' }]) },
        ],
      },
      {
        id: newId('sec'),
        type: 'text',
        width: 'half',
        blocks: markdownToBlocks(
          `### 🎯 Sobre la app\n\nQué problema resuelve, para quién y qué tiene que hacer la primera versión.\n\n- **Repositorio:** \n- **Producción:** \n- **Stack:** `
        ),
      },
      {
        id: newId('sec'),
        type: 'text',
        width: 'half',
        blocks: markdownToBlocks(`### 📝 Notas rápidas\n\nEscribí acá o usá **/** para agregar listas, código, imágenes, tablas…\n\n- [ ] Algo para no olvidarme`),
      },
      { id: newId('sec'), type: 'view', title: 'Tablero de tareas', icon: '📌', databaseId: tareasId, viewId: tv.tablero },
      { id: newId('sec'), type: 'view', title: 'Bugs abiertos', icon: '🐞', databaseId: tareasId, viewId: tv.bugs, width: 'half' },
      { id: newId('sec'), type: 'view', title: 'Próximos 7 días', icon: '⏰', databaseId: tareasId, viewId: tv.semana, width: 'half' },
      { id: newId('sec'), type: 'view', title: 'Sprints', icon: '🏃', databaseId: sprintsId, viewId: sv.lista },
      { id: newId('sec'), type: 'view', title: 'Últimas reuniones', icon: '📝', databaseId: reuniones.id, viewId: reuniones.ids.recientes, width: 'half' },
      { id: newId('sec'), type: 'view', title: 'Documentación', icon: '📚', databaseId: docsId, viewId: dv.tabla, width: 'half' },
      { id: newId('sec'), type: 'view', title: 'Backlog', icon: '📥', databaseId: tareasId, viewId: tv.backlog },
    ],
  }

  return {
    title: 'Desarrollo de la app',
    icon: '💻',
    subtitle: 'Tareas, bugs, sprints, reuniones y documentación del proyecto.',
    layout,
    databases: [
      { id: tareasId, title: 'Tareas', icon: '📌', position: 0, properties: tareasProps, views: tareasViews, rows: tareasRows },
      { id: sprintsId, title: 'Sprints / versiones', icon: '🏃', position: 1, properties: sprintsProps, views: sprintsViews, rows: sprintsRows },
      { id: reuniones.id, title: reuniones.title, icon: reuniones.icon, position: 2, properties: reuniones.properties, views: reuniones.views, rows: reunionesRows },
      { id: docsId, title: 'Documentación', icon: '📚', position: 3, properties: docsProps, views: docsViews, rows: docsRows },
    ],
  }
}
