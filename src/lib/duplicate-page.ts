/**
 * Copy a whole page (board or databases) for the same user: "Duplicar".
 * With `withContent` false only the structure is copied (columns, databases,
 * properties, views and the dashboard), so a page can be reused as a template.
 *
 * Not copied: comments, sharing, version history, budgets and pages inside
 * documents (subpage blocks are dropped from the copied content).
 */
import type { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { newId, type LayoutSection, type PageLayout, type PropertyDef } from '@/lib/db-types'

/** Removes "Página" blocks (they point to the original's subpages). */
function stripSubpages(raw: string | null): string | null {
  if (!raw || !raw.includes('"subpage"')) return raw
  try {
    const doc = JSON.parse(raw) as { v?: number; blocks?: unknown[] }
    if (!doc || !Array.isArray(doc.blocks)) return raw
    const clean = (list: unknown[]): unknown[] =>
      list
        .filter((b) => !(b && typeof b === 'object' && (b as { type?: string }).type === 'subpage'))
        .map((b) => {
          const block = b as { children?: unknown[] }
          return Array.isArray(block.children) ? { ...block, children: clean(block.children) } : block
        })
    return JSON.stringify({ ...doc, blocks: clean(doc.blocks) })
  } catch {
    return raw
  }
}

function remapLayout(layout: PageLayout | null, dbMap: Map<string, string>): PageLayout | null {
  if (!layout || !Array.isArray(layout.sections)) return layout
  const id = (x: string) => dbMap.get(x) ?? x
  const sections = layout.sections.map((s): LayoutSection => {
    if (s.type === 'view') return { ...s, id: newId('sec'), databaseId: id(s.databaseId) }
    if (s.type === 'actions') return { ...s, id: newId('sec'), items: s.items.map((a) => ({ ...a, databaseId: id(a.databaseId) })) }
    if (s.type === 'stats') return { ...s, id: newId('sec'), items: s.items.map((a) => ({ ...a, databaseId: id(a.databaseId) })) }
    return { ...s, id: newId('sec') }
  })
  return { ...layout, sections }
}

export async function duplicatePage(userId: string, pageId: string, withContent: boolean): Promise<string> {
  const page = await db.page.findUniqueOrThrow({
    where: { id: pageId },
    include: {
      columns: {
        orderBy: { position: 'asc' },
        include: {
          cards: {
            orderBy: { position: 'asc' },
            include: { checklist: true, attachments: true },
          },
        },
      },
      databases: {
        orderBy: { position: 'asc' },
        include: { rows: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] } },
      },
    },
  })

  const title = withContent ? `${page.title} (copia)` : `${page.title} (plantilla)`

  if (page.kind !== 'databases') {
    const created = await db.page.create({
      data: {
        title,
        subtitle: page.subtitle,
        icon: page.icon,
        coverUrl: page.coverUrl,
        userId,
        columns: {
          create: page.columns.map((c) => ({
            title: c.title,
            position: c.position,
            accentColor: c.accentColor,
            ...(withContent
              ? {
                  cards: {
                    create: c.cards.map((card) => ({
                      title: card.title,
                      description: stripSubpages(card.description),
                      coverUrl: card.coverUrl,
                      accentColor: card.accentColor,
                      icon: card.icon,
                      logoUrl: card.logoUrl,
                      position: card.position,
                      checklist: { create: card.checklist.map((i) => ({ text: i.text, checked: i.checked, position: i.position })) },
                      attachments: {
                        create: card.attachments.map((a) => ({ type: a.type, title: a.title, url: a.url, previewUrl: a.previewUrl, position: a.position })),
                      },
                    })),
                  },
                }
              : {}),
          })),
        },
      },
      select: { id: true },
    })
    return created.id
  }

  // Databases page: new ids for databases and rows, then fix every reference.
  const dbMap = new Map(page.databases.map((d) => [d.id, newId('db')]))
  const rowMap = new Map<string, string>()
  if (withContent) for (const d of page.databases) for (const r of d.rows) rowMap.set(r.id, newId('row'))

  const newPageId = newId('page').replace('page_', 'pg')
  const layout = remapLayout(page.layout as unknown as PageLayout | null, dbMap)

  const databases = page.databases.map((d) => {
    const properties = (Array.isArray(d.properties) ? (d.properties as unknown as PropertyDef[]) : []).map((p) => ({
      ...p,
      ...(p.relationDatabaseId ? { relationDatabaseId: dbMap.get(p.relationDatabaseId) ?? p.relationDatabaseId } : {}),
      ...(p.backlinkDatabaseId ? { backlinkDatabaseId: dbMap.get(p.backlinkDatabaseId) ?? p.backlinkDatabaseId } : {}),
    }))
    const relationProps = new Set(properties.filter((p) => p.type === 'relation').map((p) => p.id))
    const rows = withContent
      ? d.rows.map((r) => {
          const values = { ...((r.values ?? {}) as Record<string, unknown>) }
          for (const k of relationProps) {
            const v = values[k]
            // Links to rows outside this page are kept as they were.
            if (Array.isArray(v)) values[k] = v.map((x) => (typeof x === 'string' ? (rowMap.get(x) ?? x) : x))
          }
          return {
            id: rowMap.get(r.id)!,
            databaseId: dbMap.get(d.id)!,
            title: r.title,
            icon: r.icon,
            logoUrl: r.logoUrl,
            position: r.position,
            values: values as Prisma.InputJsonValue,
            content: stripSubpages(r.content),
            createdById: userId,
          }
        })
      : []
    return { d, properties, rows }
  })

  await db.$transaction([
    db.page.create({
      data: {
        id: newPageId,
        kind: 'databases',
        title,
        subtitle: page.subtitle,
        icon: page.icon,
        coverUrl: page.coverUrl,
        layout: (layout ?? undefined) as unknown as Prisma.InputJsonValue | undefined,
        userId,
      },
    }),
    ...databases.map(({ d, properties }) =>
      db.database.create({
        data: {
          id: dbMap.get(d.id)!,
          pageId: newPageId,
          title: d.title,
          icon: d.icon,
          position: d.position,
          inline: d.inline,
          properties: properties as unknown as Prisma.InputJsonValue,
          views: d.views as Prisma.InputJsonValue,
        },
      })
    ),
    ...databases.flatMap(({ rows }) => (rows.length ? [db.dbRow.createMany({ data: rows })] : [])),
  ])
  return newPageId
}
