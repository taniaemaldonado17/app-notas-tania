import { NextResponse } from 'next/server'
import { saveVersionBeforeChange } from '@/lib/versions'
import type { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { canAccessPage, getAuthUserId } from '@/lib/auth-helpers'
import { blankDatabase, databaseInclude, serializeDatabase } from '@/lib/db-server'
import { findAccessibleDoc } from '@/lib/subpages-server'
import type { DocKind } from '@/lib/subpages'

const DOC_KINDS: DocKind[] = ['row', 'card', 'subpage']

/**
 * Add a new, empty database. Body: { pageId, title? } for a 'databases'
 * page, or { doc: { kind, id }, title? } for one inside a document (it is
 * stored on the document's page, marked inline).
 */
export async function POST(req: Request) {
  const userId = await getAuthUserId()
  if (!userId) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  }

  try {
    const body = await req.json()
    const title = (body?.title ?? '').toString().trim() || 'Base de datos'
    const docRef = body?.doc
    const inline = !!docRef
    let pageId = ''
    if (inline) {
      if (typeof docRef !== 'object' || !DOC_KINDS.includes(docRef.kind) || typeof docRef.id !== 'string') {
        return NextResponse.json({ error: 'Documento inválido' }, { status: 400 })
      }
      const doc = await findAccessibleDoc(userId, { kind: docRef.kind, id: docRef.id })
      if (!doc) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })
      pageId = doc.pageId
    } else {
      pageId = (body?.pageId ?? '').toString()
      if (!pageId || !(await canAccessPage(userId, pageId))) {
        return NextResponse.json({ error: 'No encontrado' }, { status: 404 })
      }
    }
    await saveVersionBeforeChange(pageId, userId)

    const last = await db.database.aggregate({ where: { pageId }, _max: { position: true } })
    const blank = blankDatabase(title)
    const created = await db.database.create({
      data: {
        pageId,
        title: blank.title,
        icon: blank.icon,
        position: (last._max.position ?? -1) + 1,
        inline,
        properties: blank.properties as unknown as Prisma.InputJsonValue,
        views: blank.views as unknown as Prisma.InputJsonValue,
      },
      include: databaseInclude,
    })
    return NextResponse.json({ database: serializeDatabase(created) })
  } catch (err) {
    console.error('[databases POST]', err)
    return NextResponse.json({ error: 'No se pudo crear la base de datos' }, { status: 500 })
  }
}
