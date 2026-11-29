/** Creates the page the assistant proposed (see ../route.ts). */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getAuthUserId } from '@/lib/auth-helpers'
import { createDatabasesPage } from '@/lib/db-server'
import { serializeDoc } from '@/lib/blocks'
import { markdownToBlocks } from '@/lib/md-blocks'
import { pagePlanSchema } from '@/lib/ai/page-plan-schema'
import { buildTemplateFromPlan } from '@/lib/ai/page-plan'

export async function POST(req: Request) {
  const userId = await getAuthUserId()
  if (!userId) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

  let body: { plan?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Pedido inválido' }, { status: 400 })
  }
  const parsed = pagePlanSchema.safeParse(body?.plan)
  if (!parsed.success) return NextResponse.json({ error: 'El plan de la página no es válido' }, { status: 400 })

  try {
    const { template, warnings } = buildTemplateFromPlan(parsed.data, (md) => serializeDoc(markdownToBlocks(md)))
    const id = await createDatabasesPage(userId, { title: template.title, icon: template.icon, subtitle: template.subtitle, template })
    const created = await db.page.findUniqueOrThrow({
      where: { id },
      select: { id: true, kind: true, title: true, subtitle: true, icon: true, coverUrl: true, createdAt: true, updatedAt: true, user: { select: { name: true, email: true } } },
    })
    const { user, ...rest } = created
    if (warnings.length) console.warn('[ai/pagina/crear] avisos:', warnings)
    return NextResponse.json({
      page: { ...rest, favorite: false, role: 'owner', ownerName: user.name || user.email, memberCount: 0 },
      warnings,
    })
  } catch (err) {
    console.error('[ai/pagina/crear POST]', err)
    return NextResponse.json({ error: 'No se pudo crear la página' }, { status: 500 })
  }
}
