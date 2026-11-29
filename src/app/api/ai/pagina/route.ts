/**
 * Page assistant ("¿En qué puedo ayudarte hoy?"): Claude designs a whole
 * page from what the person asks for, or changes the plan it proposed.
 * Nothing is saved here; /api/ai/pagina/crear creates the page.
 *
 * Needs ANTHROPIC_API_KEY (Vercel: Settings › Environment Variables).
 */
import { NextResponse } from 'next/server'
import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { getAuthUserId } from '@/lib/auth-helpers'
import { pagePlanSchema } from '@/lib/ai/page-plan-schema'
import { PAGE_PLAN_SYSTEM } from '@/lib/ai/page-plan-prompt'

// Designing a page takes Claude from a few seconds to a minute or two.
export const maxDuration = 300

const MAX_PEDIDO = 4000

export async function POST(req: Request) {
  const userId = await getAuthUserId()
  if (!userId) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json(
      { error: 'Falta configurar la IA: agregá ANTHROPIC_API_KEY en las variables de entorno de Vercel y hacé Redeploy.' },
      { status: 503 }
    )
  }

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

  const content = previous?.success
    ? `Este es el plan que propusiste:\n\n${JSON.stringify(previous.data)}\n\nCambios que pido: ${pedido}`
    : pedido

  try {
    const client = new Anthropic()
    const response = await client.beta.messages.parse({
      model: 'claude-opus-5-5',
      max_tokens: 32000,
      // If a safety check declines the request, the API retries on another model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: PAGE_PLAN_SYSTEM,
      messages: [{ role: 'user', content }],
      output_config: { format: betaZodOutputFormat(pagePlanSchema) },
    })

    if (response.stop_reason === 'refusal') {
      return NextResponse.json({ error: 'La IA no pudo armar esa página. Probá describirla de otra forma.' }, { status: 422 })
    }
    if (response.stop_reason === 'max_tokens' || !response.parsed_output) {
      return NextResponse.json({ error: 'La página quedó demasiado grande. Probá pedir algo más acotado.' }, { status: 422 })
    }
    return NextResponse.json({ plan: response.parsed_output })
  } catch (err) {
    console.error('[ai/pagina POST]', err)
    if (err instanceof Anthropic.AuthenticationError) {
      return NextResponse.json({ error: 'La clave de la IA (ANTHROPIC_API_KEY) no es válida.' }, { status: 503 })
    }
    if (err instanceof Anthropic.RateLimitError) {
      return NextResponse.json({ error: 'La IA está ocupada. Probá de nuevo en un minuto.' }, { status: 429 })
    }
    if (err instanceof Anthropic.APIError && err.status === 402) {
      return NextResponse.json({ error: 'La cuenta de la IA no tiene crédito disponible.' }, { status: 503 })
    }
    return NextResponse.json({ error: 'No se pudo armar la página con IA. Probá de nuevo.' }, { status: 500 })
  }
}
