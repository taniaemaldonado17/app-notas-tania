/** Run with: npm run test:mcp */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { forgetModels, planWithGemini, rankModels } from './gemini.ts'

const m = (name: string, methods = ['generateContent']) => ({ name: `models/${name}`, supportedGenerationMethods: methods })

test('picks the newest stable flash model, previews and paid ones last', () => {
  const ids = rankModels([
    m('gemini-2.5-flash'),
    m('gemini-2.5-pro'),
    m('gemini-4-pro'),
    m('gemini-4-flash-preview'),
    m('gemini-3.5-flash'),
    m('gemini-3.5-flash-lite'),
    m('gemini-4-flash-image'),
    m('gemini-embedding-001', ['embedContent']),
    m('gemini-flash-latest'),
  ])
  assert.equal(ids[0], 'gemini-3.5-flash')
  assert.ok(ids.indexOf('gemini-3.5-flash-lite') > ids.indexOf('gemini-3.5-flash'))
  assert.ok(ids.indexOf('gemini-2.5-flash') < ids.indexOf('gemini-2.5-pro'))
  assert.ok(!ids.includes('gemini-4-flash-image'))
  assert.ok(!ids.includes('gemini-embedding-001'))
})

test('a new generation with another name wins over an older flash', () => {
  assert.deepEqual(rankModels([m('gemini-3.5-flash'), m('gemini-4-neon'), m('gemini-4-pro')]).slice(0, 2), ['gemini-4-neon', 'gemini-3.5-flash'])
})

test('skips models that no longer exist or are not in the free plan', async () => {
  const plan = { resumen: 'r', titulo: 'T', icono: 'x', subtitulo: 's', bases: [{ titulo: 'B', icono: 'b', nombre_columna_titulo: 'N', propiedades: [], vistas: [], filas: [] }], acciones_rapidas: [], indicadores: [], secciones: [] }
  const tried: string[] = []
  const realFetch = globalThis.fetch
  const realWarn = console.warn
  console.warn = () => {}
  globalThis.fetch = (async (url: string) => {
    if (url.includes('?pageSize')) return Response.json({ models: [m('gemini-4-neon'), m('gemini-4-flash'), m('gemini-3.5-flash')] })
    const model = /models\/([^:]+):/.exec(url)![1]
    tried.push(model)
    if (model === 'gemini-2.5-flash') return new Response('not found', { status: 404 })
    if (model === 'gemini-4-flash') return new Response('Quota exceeded, limit: 0', { status: 429 })
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(plan) }] }, finishReason: 'STOP' }] })
  }) as typeof fetch
  process.env.GEMINI_API_KEY = 'k'
  process.env.GEMINI_MODEL = 'gemini-2.5-flash'
  forgetModels()
  try {
    assert.equal((await planWithGemini('sys', 'hola')).titulo, 'T')
    assert.deepEqual(tried, ['gemini-2.5-flash', 'gemini-4-flash', 'gemini-4-neon'])
  } finally {
    globalThis.fetch = realFetch
    console.warn = realWarn
    delete process.env.GEMINI_MODEL
  }
})

test('a rejected field is left out, an overloaded model is skipped, and errors say why', async () => {
  const plan = { resumen: 'r', titulo: 'T', icono: 'x', subtitulo: 's', bases: [{ titulo: 'B', icono: 'b', nombre_columna_titulo: 'N', propiedades: [], vistas: [], filas: [] }], acciones_rapidas: [], indicadores: [], secciones: [] }
  const calls: string[] = []
  const realFetch = globalThis.fetch
  const realLog = console.error
  console.error = () => {}
  let mode: 'recover' | 'fail' = 'recover'
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (url.includes('?pageSize')) return Response.json({ models: [m('gemini-9-flash'), m('gemini-8-flash')] })
    const model = /models\/([^:]+):/.exec(url)![1]
    const body = JSON.parse(String(init?.body))
    calls.push(`${model}:${body.generationConfig ? Object.keys(body.generationConfig).length : 0}`)
    if (mode === 'fail') return Response.json({ error: { message: 'Invalid argument xyz' } }, { status: 400 })
    if (model === 'gemini-9-flash') return Response.json({ error: { message: 'overloaded' } }, { status: 503 })
    if (body.generationConfig?.maxOutputTokens) return Response.json({ error: { message: 'maxOutputTokens too big' } }, { status: 400 })
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(plan) }] }, finishReason: 'STOP' }] })
  }) as typeof fetch
  process.env.GEMINI_API_KEY = 'k'
  forgetModels()
  try {
    assert.equal((await planWithGemini('sys', 'hola')).titulo, 'T')
    assert.deepEqual(calls, ['gemini-9-flash:2', 'gemini-8-flash:2', 'gemini-8-flash:1'])
    mode = 'fail'
    await assert.rejects(planWithGemini('sys', 'hola'), /error 400: Invalid argument xyz/)
  } finally {
    globalThis.fetch = realFetch
    console.error = realLog
  }
})
