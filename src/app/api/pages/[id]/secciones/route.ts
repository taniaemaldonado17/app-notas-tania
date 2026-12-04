import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { canAccessPage, getAuthUserId } from '@/lib/auth-helpers'
import type { ViewDef } from '@/lib/db-types'

/**
 * The parts of a page, for the sidebar shortcuts: databases with their views
 * (databases pages) or columns (boards). Small on purpose: no rows or cards.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getAuthUserId()
  if (!userId) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const { id } = await params
  if (!(await canAccessPage(userId, id))) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })

  const page = await db.page.findUnique({
    where: { id },
    select: {
      kind: true,
      databases: { where: { inline: false }, orderBy: { position: 'asc' }, select: { id: true, title: true, icon: true, views: true } },
      columns: { orderBy: { position: 'asc' }, select: { id: true, title: true } },
    },
  })
  if (!page) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })

  return NextResponse.json({
    kind: page.kind,
    databases: page.databases.map((d) => ({
      id: d.id,
      title: d.title,
      icon: d.icon,
      views: (Array.isArray(d.views) ? (d.views as unknown as ViewDef[]) : []).map((v) => ({ id: v.id, name: v.name, icon: v.icon ?? null })),
    })),
    columns: page.columns,
  })
}
