import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { canAccessPage, getAuthUserId } from '@/lib/auth-helpers'
import { duplicatePage } from '@/lib/duplicate-page'

/**
 * Duplicate a page the user can open. Body: { withContent?: boolean }
 * (false = only the structure, to use the page as a template). The copy
 * belongs to the user and isn't shared with anyone.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getAuthUserId()
  if (!userId) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const { id } = await params
  if (!(await canAccessPage(userId, id))) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })

  try {
    const body = await req.json().catch(() => ({}))
    const newId = await duplicatePage(userId, id, body?.withContent !== false)
    const created = await db.page.findUniqueOrThrow({
      where: { id: newId },
      select: { id: true, kind: true, title: true, subtitle: true, icon: true, coverUrl: true, createdAt: true, updatedAt: true, user: { select: { name: true, email: true } } },
    })
    const { user, ...rest } = created
    return NextResponse.json({
      page: { ...rest, favorite: false, role: 'owner', ownerName: user.name || user.email, memberCount: 0 },
    })
  } catch (err) {
    console.error('[pages duplicate]', err)
    return NextResponse.json({ error: 'No se pudo duplicar la página' }, { status: 500 })
  }
}
