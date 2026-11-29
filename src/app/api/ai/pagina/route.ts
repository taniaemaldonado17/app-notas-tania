/**
 * Page assistant ("¿En qué puedo ayudarte hoy?"): Gemini designs a whole
 * page from what the person asks for, or changes the plan it proposed.
 * Nothing is saved here; /api/ai/pagina/crear creates the page.
 *
 * Needs GEMINI_API_KEY (free at aistudio.google.com; Vercel: Settings ›
 * Environment Variables).
 */
import { NextResponse } from 'next/server'
import { getAuthUserId } from '@/lib/auth-helpers'
import { pagePlanSchema } from '@/lib/ai/page-plan-schema'
import { PAGE_PLAN_SYSTEM } from '@/lib/ai/page-plan-prompt'
import { GeminiError, planWithGemini } from '@/lib/ai/gemini'

// Designing a page can take up to a minute or two.
export const maxDuration = 300

const MAX_PEDIDO = 4000

export async function POST(req: Request) {
  const userId = await getAuthUserId()
  if (!userId) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

  let body: { pedido?: unknown; plan?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Pedido inválido' }, { status: 400 })
  }
  const pedido = String(body?.pedido ?? '').trim()
  if (!pedido) return NextResponse.json({ error: 'Contame qué querés armar' }, { status: 400 })
  if (pedido.length > MAX_PEDIDO) return NextResponse.json({ error: 'El pedido es demasiado largo' }, { status: 400 })

  // A previous plan to change ("agregale una base de bugs").
  const previous = body?.plan ? pagePlanSchema.safeParse(body.plan) : null
  if (previous && !previous.success) return NextResponse.json({ error: 'El plan anterior no es válido' }, { status: 400 })

  const request = previous?.success
    ? `Este es el plan que propusiste:\n\n${JSON.stringify(previous.data)}\n\nCambios que pido: ${pedido}`
    : pedido

  try {
    return NextResponse.json({ plan: await planWithGemini(PAGE_PLAN_SYSTEM, request) })
  } catch (err) {
    if (err instanceof GeminiError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[ai/pagina POST]', err)
    return NextResponse.json({ error: 'No se pudo armar la página con IA. Probá de nuevo.' }, { status: 500 })
  }
}
