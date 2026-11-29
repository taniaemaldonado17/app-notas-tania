import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { accessiblePageWhere, getAuthUserId } from '@/lib/auth-helpers'
import { serializeDoc } from '@/lib/blocks'
import { createSubPage, writeContent } from '@/lib/subpages-server'
import { linkSubPages, notionMarkdownToBlocks } from '@/lib/notion-blocks'
import type { DocRef } from '@/lib/subpages'

export const maxDuration = 60

const MAX_COLUMNS = 50
const MAX_CARDS = 40
const MAX_DOCS = 600
const MAX_DEPTH = 10
const MAX_MARKDOWN = 2 * 1024 * 1024

type IncomingDoc = { title: string; markdown: string; children: IncomingDoc[] }

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')
const color = (v: unknown) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : null)

/** Checks a document tree from the browser; null when it isn't one. */
function readDoc(v: unknown, depth: number, count: { n: number }): IncomingDoc | null {
  if (!v || typeof v !== 'object' || depth > MAX_DEPTH || ++count.n > MAX_DOCS) return null
  const o = v as Record<string, unknown>
  if (typeof o.markdown !== 'string' || o.markdown.length > MAX_MARKDOWN) return null
  const kids = Array.isArray(o.children) ? o.children : []
  const children: IncomingDoc[] = []
  for (const k of kids) {
    const d = readDoc(k, depth + 1, count)
    if (!d) return null
    children.push(d)
  }
  return { title: str(o.title, 2000).trim() || 'Sin título', markdown: o.markdown, children }
}

/** Creates the sub-pages of a document (depth first) and writes its content. */
async function fillDoc(userId: string, pageId: string, ref: DocRef, doc: IncomingDoc) {
  const subs: { id: string; title: string; icon: string | null }[] = []
  for (const child of doc.children) {
    const sub = await createSubPage(userId, pageId, ref, { title: child.title, icon: null, content: null })
    await fillDoc(userId, pageId, { kind: 'subpage', id: sub.id }, child)
    subs.push(sub)
  }
  const blocks = linkSubPages(notionMarkdownToBlocks(doc.markdown), subs)
  const content = serializeDoc(blocks)
  if (content) await writeContent(ref, content)
}

/**
 * "Importar de Notion" (the browser reads the export, see notion-import.ts):
 * - { step: 'page', title, icon?, columns: [{ title, accentColor }] }
 *   creates the board with its columns → { page, columnIds }
 * - { step: 'cards', pageId, cards: [{ columnId, title, markdown, children }] }
 *   adds cards (in batches) with their content and inner pages.
 */
export async function POST(req: Request) {
  const userId = await getAuthUserId()
  if (!userId) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

  try {
    const body = await req.json()

    if (body?.step === 'page') {
      const columns = Array.isArray(body.columns) ? body.columns.slice(0, MAX_COLUMNS) : []
      const page = await db.page.create({
        data: {
          title: str(body.title, 500).trim() || 'Importado de Notion',
          icon: str(body.icon, 16).trim() || '📋',
          userId,
          columns: {
            create: (columns.length ? columns : [{ title: 'Tarjetas' }]).map((c: Record<string, unknown>, i: number) => ({
              title: str(c?.title, 500).trim() || 'Sin título',
              accentColor: color(c?.accentColor),
              position: i,
            })),
          },
        },
        select: {
          id: true, kind: true, title: true, subtitle: true, icon: true, coverUrl: true, createdAt: true, updatedAt: true,
          user: { select: { name: true, email: true } },
          columns: { orderBy: { position: 'asc' }, select: { id: true } },
        },
      })
      const { user, columns: created, ...rest } = page
      return NextResponse.json({
        page: { ...rest, favorite: false, role: 'owner', ownerName: user.name || user.email, memberCount: 0 },
        columnIds: created.map((c) => c.id),
      })
    }

    if (body?.step === 'cards') {
      const pageId = str(body.pageId, 100)
      const page = await db.page.findFirst({
        where: { id: pageId, kind: 'board', ...accessiblePageWhere(userId) },
        select: { id: true, columns: { select: { id: true } } },
      })
      if (!page) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })
      const columnIds = new Set(page.columns.map((c) => c.id))

      const incoming = Array.isArray(body.cards) ? body.cards : []
      if (incoming.length > MAX_CARDS) return NextResponse.json({ error: 'Demasiadas tarjetas en un envío' }, { status: 400 })
      const count = { n: 0 }
      const cards: (IncomingDoc & { columnId: string })[] = []
      for (const c of incoming) {
        const doc = readDoc(c, 0, count)
        const columnId = str(c?.columnId, 100)
        if (!doc || !columnIds.has(columnId)) return NextResponse.json({ error: 'Hay una tarjeta con datos inválidos' }, { status: 400 })
        cards.push({ ...doc, columnId })
      }

      const next = new Map<string, number>()
      for (const card of cards) {
        if (!next.has(card.columnId)) {
          const max = await db.card.aggregate({ where: { columnId: card.columnId }, _max: { position: true } })
          next.set(card.columnId, (max._max.position ?? -1) + 1)
        }
        const position = next.get(card.columnId)!
        next.set(card.columnId, position + 1)
        const created = await db.card.create({ data: { title: card.title, columnId: card.columnId, position }, select: { id: true } })
        await fillDoc(userId, pageId, { kind: 'card', id: created.id }, card)
      }
      return NextResponse.json({ created: cards.length })
    }

    return NextResponse.json({ error: 'Pedido inválido' }, { status: 400 })
  } catch (err) {
    console.error('[import notion]', err)
    return NextResponse.json({ error: 'No se pudo importar' }, { status: 500 })
  }
}
