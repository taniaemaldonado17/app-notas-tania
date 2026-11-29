/**
 * Asks Gemini (Google AI Studio API, free tier) for a page plan in JSON.
 * The JSON shape goes in the prompt and the answer is checked with the Zod
 * schema; if it doesn't fit, Gemini gets one more try with the errors.
 *
 * Needs GEMINI_API_KEY. GEMINI_MODEL picks another model (default
 * gemini-2.5-flash, which is in the free tier).
 */
import { z } from 'zod'
import { pagePlanSchema, type PagePlan } from './page-plan-schema'

export class GeminiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models'

const JSON_SHAPE = JSON.stringify(z.toJSONSchema(pagePlanSchema))

type GeminiContent = { role: 'user' | 'model'; parts: { text: string }[] }

async function callGemini(system: string, contents: GeminiContent[]): Promise<string> {
  const key = process.env.GEMINI_API_KEY
  if (!key) throw new GeminiError('Falta configurar la IA: agregá GEMINI_API_KEY en las variables de entorno de Vercel y hacé Redeploy.', 503)
  const model = process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash'

  const res = await fetch(`${ENDPOINT}/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents,
      generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 32000 },
    }),
  })

  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    console.error('[gemini]', res.status, detail.slice(0, 2000))
    if (res.status === 429) throw new GeminiError('Se llegó al límite gratis de Gemini por ahora. Probá de nuevo en un rato.', 429)
    if (res.status === 400 && /API key/i.test(detail)) throw new GeminiError('La clave de Gemini (GEMINI_API_KEY) no es válida.', 503)
    if (res.status === 401 || res.status === 403) throw new GeminiError('La clave de Gemini (GEMINI_API_KEY) no es válida o no tiene permiso.', 503)
    if (res.status === 404) throw new GeminiError(`Gemini no reconoce el modelo "${model}". Revisá GEMINI_MODEL.`, 503)
    throw new GeminiError('Gemini no respondió. Probá de nuevo.', 502)
  }

  const data = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[]
    promptFeedback?: { blockReason?: string }
  }
  const cand = data.candidates?.[0]
  if (data.promptFeedback?.blockReason || cand?.finishReason === 'SAFETY') {
    throw new GeminiError('La IA no pudo armar esa página. Probá describirla de otra forma.', 422)
  }
  if (cand?.finishReason === 'MAX_TOKENS') throw new GeminiError('La página quedó demasiado grande. Probá pedir algo más acotado.', 422)
  return (cand?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('')
}

/** JSON from the answer, tolerating a ```json fence around it. */
function parseJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  return JSON.parse(t)
}

export async function planWithGemini(system: string, request: string): Promise<PagePlan> {
  const fullSystem = `${system}\n\nRespondé solamente con un objeto JSON que cumpla exactamente este JSON Schema (todos los campos son obligatorios; usá null o [] cuando no corresponda):\n${JSON_SHAPE}`
  const contents: GeminiContent[] = [{ role: 'user', parts: [{ text: request }] }]

  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await callGemini(fullSystem, contents)
    let problem: string
    try {
      const parsed = pagePlanSchema.safeParse(parseJson(text))
      if (parsed.success) return parsed.data
      problem = parsed.error.issues.slice(0, 15).map((i) => `${i.path.join('.')}: ${i.message}`).join('\n')
    } catch {
      problem = 'La respuesta no es JSON válido.'
    }
    contents.push(
      { role: 'model', parts: [{ text }] },
      { role: 'user', parts: [{ text: `La respuesta no cumple el formato:\n${problem}\nDevolvé el JSON completo corregido.` }] }
    )
  }
  throw new GeminiError('La IA devolvió una página con un formato que no se pudo leer. Probá de nuevo.', 502)
}
