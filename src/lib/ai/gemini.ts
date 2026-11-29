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

/** Total time for one answer, under the function's 300 s limit. */
const BUDGET_MS = 200_000
const MAX_MODELS = 8

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Google's explanation from an error body. */
function googleMessage(detail: string): string {
  let why = detail
  try {
    why = String((JSON.parse(detail) as { error?: { message?: string } }).error?.message ?? detail)
  } catch {
    // not JSON
  }
  return why.replace(/\s+/g, ' ').trim().slice(0, 200)
}

/**
 * Which models to try, in order: the best two, then the best of each other
 * kind (a "lite", the previous generation's flash…) so a busy generation
 * doesn't take every try, then the rest. Exported for tests.
 */
export function pickCandidates(ranked: string[]): string[] {
  const ids = [...new Set(ranked)]
  const out = ids.slice(0, 2)
  const kind = (id: string) => `${Math.floor(versionOf(id))}:${/lite/.test(id) ? 'lite' : /flash/.test(id) ? 'flash' : 'other'}`
  const seen = new Set(out.map(kind))
  for (const id of ids) {
    if (!out.includes(id) && !seen.has(kind(id))) {
      out.push(id)
      seen.add(kind(id))
    }
  }
  for (const id of ids) if (!out.includes(id)) out.push(id)
  return out.slice(0, MAX_MODELS)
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

  // GEMINI_MODEL first if set, then a varied list of free models. A model
  // that's busy (503) gets one more try after a short wait; then, or when
  // it doesn't exist (404), has no free quota left (429) or rejects the
  // request (400), the next model is tried. All within a time budget so the
  // function doesn't time out.
  const candidates = pickCandidates([...(forced ? [forced] : []), ...(await availableModels(key))])
  const deadline = Date.now() + BUDGET_MS
  const tried: { model: string; status: number; why: string }[] = []
  let res: Response | null = null
  models: for (const m of candidates) {
    if (Date.now() > deadline) break
    for (let busyRetries = 0; ; ) {
      let last: Response | null = null
      let detail = ''
      for (const config of configs) {
        last = await send(m, config)
        if (last.ok) {
          res = last
          break models
        }
        detail = await last.text().catch(() => '')
        console.error(`[gemini] ${m}`, last.status, detail.slice(0, 2000))
        if (last.status === 400 && !/API key/i.test(detail)) continue
        break
      }
      const status = last!.status
      if (status === 401 || status === 403 || /API key/i.test(detail)) {
        throw new GeminiError('La clave de Gemini (GEMINI_API_KEY) no es válida o no tiene permiso.', 503)
      }
      if (status >= 500 && status !== 599 && busyRetries < 1 && Date.now() + 3000 < deadline) {
        busyRetries++
        await sleep(2500)
        continue
      }
      tried.push({ model: m, status, why: googleMessage(detail) })
      break
    }
  }

  if (!res) {
    console.error('[gemini] todos los modelos fallaron', tried)
    const statuses = tried.map((t) => t.status)
    if (statuses.length && statuses.every((s) => s === 429)) {
      throw new GeminiError('Se llegó al límite gratis de Gemini por ahora. Probá de nuevo en un rato.', 429)
    }
    if (statuses.length && statuses.every((s) => s === 429 || s >= 500)) {
      throw new GeminiError(`Los modelos gratis de Gemini están saturados ahora (probé ${tried.map((t) => t.model).join(', ')}). Probá de nuevo en unos minutos.`, 503)
    }
    const last = tried[tried.length - 1]
    throw new GeminiError(
      last ? `Gemini no respondió (${last.model}, error ${last.status}${last.why ? `: ${last.why}` : ''}). Probá de nuevo.` : 'Gemini no respondió. Probá de nuevo.',
      502
    )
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
