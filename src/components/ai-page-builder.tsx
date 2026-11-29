'use client'

import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ArrowUp, Loader2, RotateCcw, Sparkles } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { PAGE_SUGGESTIONS } from '@/lib/ai/page-plan-prompt'
import type { PagePlan } from '@/lib/ai/page-plan-schema'
import type { PageSummary } from '@/lib/types'
import * as api from '@/lib/api'

const TYPE_LABELS: Record<string, string> = {
  texto: 'Texto', numero: 'Número', seleccion: 'Selección', estado: 'Estado', seleccion_multiple: 'Etiquetas',
  fecha: 'Fecha', persona: 'Persona', casilla: 'Casilla', url: 'URL', email: 'Email', telefono: 'Teléfono',
  relacion: 'Relación', formula: 'Fórmula', fecha_de_creacion: 'Creado', ultima_edicion: 'Editado',
}
const VIEW_LABELS: Record<string, string> = {
  tabla: 'Tabla', tablero: 'Tablero', galeria: 'Galería', calendario: 'Calendario', cronograma: 'Cronograma', lista: 'Lista',
}

/**
 * "¿En qué puedo ayudarte hoy?": the person says what they want to
 * organize, Gemini proposes a whole page (bases, views, dashboard and
 * examples), they ask for changes until it fits, and then it's created.
 */
export function AiPageBuilder({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  onCreated: (page: PageSummary) => void
}) {
  const [input, setInput] = useState('')
  const [plan, setPlan] = useState<PagePlan | null>(null)
  const [asked, setAsked] = useState<string[]>([])
  const [thinking, setThinking] = useState(false)
  const [creating, setCreating] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 50)
  }, [open, plan])

  function reset() {
    setPlan(null)
    setAsked([])
    setInput('')
  }

  async function ask(text: string) {
    const pedido = text.trim()
    if (!pedido || thinking) return
    setThinking(true)
    setAsked((a) => [...a, pedido])
    setInput('')
    try {
      setPlan(await api.planPageWithAI(pedido, plan))
    } catch (e) {
      setAsked((a) => a.slice(0, -1))
      setInput(pedido)
      toast.error(e instanceof Error ? e.message : 'No se pudo armar la página')
    } finally {
      setThinking(false)
    }
  }

  async function create() {
    if (!plan) return
    setCreating(true)
    try {
      const { page, warnings } = await api.createPageFromPlan(plan)
      onCreated(page)
      onOpenChange(false)
      reset()
      toast.success(warnings.length ? `Página creada (${warnings.length} detalle${warnings.length > 1 ? 's' : ''} no se pudo armar)` : 'Página creada')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo crear la página')
    } finally {
      setCreating(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !creating && onOpenChange(v)}>
      <DialogContent className="flex max-h-[90dvh] w-[calc(100vw-2rem)] max-w-2xl flex-col gap-0 overflow-hidden p-0">
        <DialogTitle className="sr-only">Crear página con IA</DialogTitle>
        <DialogDescription className="sr-only">Contale a la IA qué querés organizar y te arma la página desde cero.</DialogDescription>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4 pt-6 sm:px-6">
          {!plan && !thinking && (
            <div className="flex flex-col gap-4 pt-6">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-muted">
                <Sparkles className="h-7 w-7" />
              </div>
              <h2 className="text-xl font-semibold">¿En qué puedo ayudarte hoy?</h2>
              <p className="-mt-2 text-sm text-muted-foreground">
                Contame qué querés organizar y te armo la página desde cero: bases de datos, vistas, botones e indicadores. Después la podés cambiar como quieras.
              </p>
              <div className="flex flex-col gap-1">
                {PAGE_SUGGESTIONS.map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    onClick={() => ask(s.prompt)}
                    className="flex items-center gap-3 rounded-md px-2 py-2 text-left text-sm hover:bg-muted"
                  >
                    <span className="text-base">{s.icon}</span>
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {asked.length > 0 && (
            <div className="mb-4 flex flex-col items-end gap-2">
              {asked.map((a, i) => (
                <div key={i} className="max-w-[85%] whitespace-pre-wrap rounded-2xl bg-muted px-3 py-2 text-sm">
                  {a}
                </div>
              ))}
            </div>
          )}

          {thinking && (
            <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              {plan ? 'Aplicando los cambios…' : 'Armando tu página… puede tardar un minuto.'}
            </div>
          )}

          {plan && !thinking && <PlanPreview plan={plan} />}
        </div>

        <div className="border-t bg-background px-4 py-3 sm:px-5">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              ask(input)
            }}
            className="rounded-xl border bg-muted/30 focus-within:ring-1 focus-within:ring-ring"
          >
            <textarea
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  ask(input)
                }
              }}
              rows={2}
              disabled={thinking || creating}
              placeholder={plan ? 'Pedile cambios: "agregá una base de bugs", "sacá los ejemplos"…' : 'Describí la página que querés armar…'}
              className="block w-full resize-none bg-transparent px-3 pt-2.5 text-sm outline-none placeholder:text-muted-foreground"
            />
            <div className="flex items-center justify-between gap-2 px-2 pb-2">
              <div>
                {plan && (
                  <Button type="button" variant="ghost" size="sm" onClick={reset} disabled={thinking || creating} className="h-8 gap-1.5 text-muted-foreground">
                    <RotateCcw className="h-3.5 w-3.5" />
                    Empezar de nuevo
                  </Button>
                )}
              </div>
              <div className="flex items-center gap-2">
                {plan && (
                  <Button type="button" size="sm" onClick={create} disabled={thinking || creating} className="h-8">
                    {creating && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                    Crear página
                  </Button>
                )}
                <Button
                  type="submit"
                  size="icon"
                  variant={plan ? 'outline' : 'default'}
                  disabled={!input.trim() || thinking || creating}
                  className="h-8 w-8 rounded-full"
                  aria-label="Enviar"
                >
                  <ArrowUp className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function PlanPreview({ plan }: { plan: PagePlan }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex gap-2 text-sm">
        <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <p className="whitespace-pre-wrap">{plan.resumen}</p>
      </div>

      <div className="rounded-lg border p-4">
        <div className="flex items-center gap-2 text-lg font-semibold">
          <span>{plan.icono}</span>
          <span>{plan.titulo}</span>
        </div>
        {plan.subtitulo && <p className="mt-0.5 text-sm text-muted-foreground">{plan.subtitulo}</p>}

        {(plan.acciones_rapidas.length > 0 || plan.indicadores.length > 0) && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {plan.acciones_rapidas.map((a, i) => (
              <span key={`a${i}`} className="rounded-md border px-2 py-0.5 text-xs">+ {a.etiqueta}</span>
            ))}
            {plan.indicadores.map((s, i) => (
              <span key={`s${i}`} className="rounded-md bg-muted px-2 py-0.5 text-xs">{s.icono} {s.etiqueta}</span>
            ))}
          </div>
        )}

        <div className="mt-4 flex flex-col gap-3">
          {plan.bases.map((b, i) => (
            <div key={i} className="rounded-md bg-muted/40 p-3">
              <div className="flex items-center justify-between gap-2 text-sm font-medium">
                <span>{b.icono} {b.titulo}</span>
                {b.filas.length > 0 && <span className="text-xs font-normal text-muted-foreground">{b.filas.length} ejemplo{b.filas.length > 1 ? 's' : ''}</span>}
              </div>
              <div className="mt-2 flex flex-wrap gap-1">
                <span className="rounded bg-background px-1.5 py-0.5 text-xs font-medium">{b.nombre_columna_titulo}</span>
                {b.propiedades.map((p, k) => (
                  <span key={k} className="rounded bg-background px-1.5 py-0.5 text-xs" title={TYPE_LABELS[p.tipo] ?? p.tipo}>
                    {p.nombre}
                    <span className="ml-1 text-muted-foreground">· {TYPE_LABELS[p.tipo] ?? p.tipo}</span>
                  </span>
                ))}
              </div>
              {b.vistas.length > 0 && (
                <p className="mt-2 text-xs text-muted-foreground">
                  Vistas: {b.vistas.map((v) => `${v.nombre} (${VIEW_LABELS[v.tipo] ?? v.tipo})`).join(' · ')}
                </p>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
