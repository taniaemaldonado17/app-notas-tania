/**
 * The page the AI assistant proposes ("¿En qué puedo ayudarte hoy?"): a
 * databases page with its bases, properties, views, example rows and the
 * dashboard (quick actions, indicators and view sections).
 *
 * Claude answers in this exact shape (structured outputs), the person sees
 * it as a preview, and the same plan comes back to be created. Names are
 * plain words ("Estado", "En curso"): page-plan.ts turns them into ids.
 */
import { z } from 'zod/v4'

const COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'] as const

const PROPERTY_TYPES = [
  'texto', 'numero', 'seleccion', 'estado', 'seleccion_multiple', 'fecha', 'persona',
  'casilla', 'url', 'email', 'telefono', 'relacion', 'formula', 'fecha_de_creacion', 'ultima_edicion',
] as const

const VIEW_TYPES = ['tabla', 'tablero', 'galeria', 'calendario', 'cronograma', 'lista'] as const

const valor = z.object({
  propiedad: z.string(),
  valor: z.string().describe('Opciones por nombre; varias separadas por coma. Fechas: AAAA-MM-DD, "hoy", "hoy+7" o "hoy-3". Casillas: "si"/"no". Relaciones: el título de la fila relacionada.'),
})

const filtro = z.object({
  propiedad: z.string(),
  op: z.string().describe('es, no_es, contiene, no_contiene, vacio, no_vacio, =, !=, >, <, >=, <=, antes, despues, hasta, desde, marcada, sin_marcar'),
  valor: z.string().nullable(),
})

export const pagePlanSchema = z.object({
  resumen: z.string().describe('Dos o tres oraciones para la persona: qué armaste y cómo usarlo.'),
  titulo: z.string(),
  icono: z.string().describe('Un emoji'),
  subtitulo: z.string(),
  bases: z.array(
    z.object({
      titulo: z.string(),
      icono: z.string(),
      nombre_columna_titulo: z.string().describe('Nombre de la columna principal, por ejemplo "Tarea" o "Proyecto"'),
      propiedades: z.array(
        z.object({
          nombre: z.string(),
          tipo: z.enum(PROPERTY_TYPES),
          opciones: z.array(z.object({ nombre: z.string(), color: z.enum(COLORS) })).describe('Solo para seleccion, estado y seleccion_multiple; si no, []'),
          relacion_con: z.string().nullable().describe('Solo relacion: título de otra base de esta página'),
          formato: z.enum(['numero', 'porcentaje', 'pesos', 'dolares', 'euros']).nullable(),
          formula: z.string().nullable().describe('Solo formula, por ejemplo prop("Estimado") - prop("Real")'),
        })
      ),
      vistas: z.array(
        z.object({
          nombre: z.string(),
          tipo: z.enum(VIEW_TYPES),
          icono: z.string().nullable(),
          agrupar_por: z.string().nullable().describe('Obligatorio en tablero: una propiedad de seleccion, estado, persona o casilla'),
          fecha: z.string().nullable().describe('Obligatorio en calendario y cronograma: una propiedad de fecha'),
          fecha_fin: z.string().nullable(),
          filtros: z.array(filtro),
          orden: z.array(z.object({ propiedad: z.string(), direccion: z.enum(['asc', 'desc']) })),
        })
      ),
      filas: z.array(
        z.object({
          titulo: z.string(),
          icono: z.string().nullable(),
          valores: z.array(valor),
          contenido_markdown: z.string().nullable().describe('Contenido de la página de la fila, en Markdown'),
        })
      ),
    })
  ),
  acciones_rapidas: z.array(
    z.object({
      etiqueta: z.string().describe('Por ejemplo "Nueva tarea"'),
      base: z.string(),
      valores: z.array(valor),
      plantilla_markdown: z.string().nullable().describe('Contenido inicial de cada fila nueva, en Markdown'),
    })
  ),
  indicadores: z.array(
    z.object({
      etiqueta: z.string(),
      icono: z.string(),
      color: z.enum(COLORS),
      base: z.string(),
      calculo: z.enum(['cantidad', 'suma']),
      propiedad: z.string().nullable().describe('Solo suma: una propiedad de número o fórmula'),
      filtros: z.array(filtro),
    })
  ),
  secciones: z.array(
    z.object({
      tipo: z.enum(['vista', 'titulo']),
      titulo: z.string(),
      icono: z.string().nullable(),
      base: z.string().nullable(),
      vista: z.string().nullable().describe('Nombre de una vista de esa base'),
    })
  ),
})

export type PagePlan = z.infer<typeof pagePlanSchema>
