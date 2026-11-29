/**
 * Asks Gemini (Google AI Studio API, free tier) for a page plan in JSON.
 * The JSON shape goes in the prompt and the answer is checked with the Zod
 * schema; if it doesn't fit, Gemini gets one more try with the errors.
 *
 * Needs GEMINI_API_KEY. The model is picked from the ones the key can use
 * (the newest stable "flash", which is in the free tier); GEMINI_MODEL
 * forces one, and if Google doesn't know it the automatic one is used.
 */
import { z } from 'zod'
import { pagePlanSchema, type PagePlan } from './page-plan-schema.ts'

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

type ModelInfo = { name?: string; supportedGenerationMethods?: string[] }

/** Version number in a model id ("gemini-4-flash" → 4, "gemini-2.5-flash" → 2.5). */
const versionOf = (id: string) => Number(/gemini-(\d+(?:\.\d+)?)/.exec(id)?.[1] ?? 0)

/**
 * Models to try, best first: stable before previews, newest generation
 * first, and within one generation "flash" (fast, in the free tier) before
 * other names and "lite"; "pro"/"ultra" (usually paid) go last of all. Image, audio,
 * live and embedding models are left out. Exported for tests.
 */
export function rankModels(models: ModelInfo[]): string[] {
  const ids = models
    .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
    .map((m) => String(m.name ?? '').replace(/^models\//, ''))
    .filter((id) => /^gemini-/.test(id))
    .filter((id) => !/image|tts|audio|live|embed|vision|computer|robotics|nano|banana/.test(id))
  const tier = (id: string) => (/flash/.test(id) && !/lite/.test(id) ? 3 : /pro|ultra/.test(id) ? 0 : /lite/.test(id) ? 1 : 2)
  const stable = (id: string) => (/preview|exp|latest|-\d{3,}$/.test(id) ? 0 : 1)
  const free = (id: string) => (/pro|ultra/.test(id) ? 0 : 1)
  return ids.sort((a, b) => free(b) - free(a) || stable(b) - stable(a) || Math.floor(versionOf(b)) - Math.floor(versionOf(a)) || tier(b) - tier(a) || versionOf(b) - versionOf(a) || a.length - b.length)
}

let cachedModels: { ids: string[]; at: number } | null = null

/** For tests: forget the cached model list. */
export function forgetModels() {
  cachedModels = null
}

/** Asks Google which models this key can use (cached for 6 hours). */
async function availableModels(key: string): Promise<string[]> {
  if (cachedModels && Date.now() - cachedModels.at < 6 * 3600_000) return cachedModels.ids
  const res = await fetch(`${ENDPOINT}?pageSize=1000`, { headers: { 'x-goog-api-key': key } })
  if (!res.ok) {
    console.error('[gemini models]', res.status, (await res.text().catch(() => '')).slice(0, 1000))
    if (res.status === 400 || res.status === 401 || res.status === 403) throw new GeminiError('La clave de Gemini (GEMINI_API_KEY) no es válida o no tiene permiso.', 503)
    return ['gemini-flash-latest']
  }
  const data = (await res.json()) as { models?: ModelInfo[] }
  const ids = rankModels(data.models ?? [])
  if (!ids.length) ids.push('gemini-flash-latest')
  cachedModels = { ids, at: Date.now() }
  return ids
}

async function callGemini(system: string, contents: GeminiContent[]): Promise<string> {
  const key = process.env.GEMINI_API_KEY?.trim()
  if (!key) throw new GeminiError('Falta configurar la IA: agregá GEMINI_API_KEY en las variables de entorno de Vercel y hacé Redeploy.', 503)
  const forced = process.env.GEMINI_MODEL?.trim()

  // Request shapes, fullest first: if a model rejects a field (400), the
  // next one leaves it out. The JSON shape is in the prompt anyway.
  const configs: (Record<string, unknown> | null)[] = [
    { responseMimeType: 'application/json', maxOutputTokens: 32000 },
    { responseMimeType: 'application/json' },
    null,
  ]
  const send = (m: string, config: Record<string, unknown> | null) =>
    fetch(`${ENDPOINT}/${encodeURIComponent(m)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents,
        ...(config ? { generationConfig: config } : {}),
      }),
    }).catch((e) => {
      console.error('[gemini] sin respuesta', e)
      return new Response(JSON.stringify({ error: { message: 'sin conexión con Google' } }), { status: 599 })
    })

  // GEMINI_MODEL first if set, then the automatic list. Move on to the next
  // model when one doesn't exist (404), isn't in the free plan (quota
  // "limit: 0"), rejects the request (400) or is overloaded (5xx).
  const candidates = [...new Set([...(forced ? [forced] : []), ...(await availableModels(key))])].slice(0, 4)
  let model = candidates[0]
  let res!: Response
  let detail = ''
  models: for (const m of candidates) {
    model = m
    for (const config of configs) {
      res = await send(m, config)
      if (res.ok) break models
      detail = await res.text().catch(() => '')
      console.error(`[gemini] ${m}`, res.status, detail.slice(0, 2000))
      if (res.status === 400 && !/API key/i.test(detail)) continue
      break
    }
    const keyProblem = res.status === 401 || res.status === 403 || /API key/i.test(detail)
    const quota = res.status === 429 && !/limit:\s*0\b/.test(detail)
    if (keyProblem || quota) break
  }

  if (!res.ok) {
    if (res.status === 429) throw new GeminiError('Se llegó al límite gratis de Gemini por ahora. Probá de nuevo en un rato.', 429)
    if (/API key/i.test(detail) || res.status === 401 || res.status === 403) throw new GeminiError('La clave de Gemini (GEMINI_API_KEY) no es válida o no tiene permiso.', 503)
    if (res.status === 404) throw new GeminiError(`Gemini no reconoce el modelo "${model}".`, 503)
    // Google's own explanation, so the problem can be told apart.
    let why = ''
    try {
      why = String((JSON.parse(detail) as { error?: { message?: string } }).error?.message ?? '')
    } catch {
      why = detail
    }
    why = why.replace(/\s+/g, ' ').trim().slice(0, 300)
    throw new GeminiError(`Gemini no respondió (${model}, error ${res.status}${why ? `: ${why}` : ''}). Probá de nuevo.`, 502)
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
