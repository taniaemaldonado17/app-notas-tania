'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { createReactBlockSpec } from '@blocknote/react'
import { Database, Loader2 } from 'lucide-react'
import { DatabaseBlock } from '@/components/db/database-block'
import { DbProvider, type DbContextValue, type Person } from '@/components/db/db-context'
import { RowPanel } from '@/components/db/row-panel'
import { useDatabasesPage } from '@/hooks/use-databases-page'
import * as api from '@/lib/api'
import type { ResolveCtx } from '@/lib/db-resolve'

type Props = { databaseId: string; pageId: string; title: string }

/** Keeps the block's copy of the title (used in Markdown and exports) up to date. */
type OnTitle = (title: string) => void

/**
 * A full database (views, filters, rows that open as pages) shown inside a
 * document, like Notion's inline databases. The database is stored on the
 * document's page (marked inline) and loaded with that page's databases.
 */
function InlineDatabase({ databaseId, pageId, title, onTitle }: Props & { onTitle: OnTitle }) {
  const ws = useDatabasesPage(pageId || null)
  const [people, setPeople] = useState<Person[]>([])
  const [openRowId, setOpenRowId] = useState<string | null>(null)
  const { refresh } = ws

  useEffect(() => {
    if (!pageId) return
    let cancelled = false
    api
      .fetchShare(pageId)
      .then((s) => {
        if (!cancelled) setPeople([s.owner, ...s.members])
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [pageId])

  // Pick up collaborators' changes (and edits made from Claude).
  useEffect(() => {
    function onFocus() {
      if (document.visibilityState === 'visible') refresh()
    }
    const timer = window.setInterval(onFocus, 15_000)
    window.addEventListener('focus', onFocus)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [refresh])

  const databases = useMemo(() => ws.page?.databases ?? [], [ws.page?.databases])
  const value: DbContextValue = useMemo(
    () => ({
      ws,
      ctx: { databases } as ResolveCtx,
      people,
      openRow: setOpenRowId,
      getDatabase: (id: string) => databases.find((d) => d.id === id),
    }),
    [ws, databases, people]
  )

  // Clicks inside the database must not select the whole block in the
  // editor, and copying text from a cell must copy that text. (Keys typed in
  // inputs are already ignored by the editor.) Only native events that React
  // handlers inside don't need are stopped: React listens at the app root.
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const stop = (e: Event) => e.stopPropagation()
    const events = ['mousedown', 'copy', 'cut']
    for (const ev of events) el.addEventListener(ev, stop)
    return () => {
      for (const ev of events) el.removeEventListener(ev, stop)
    }
  }, [])

  const db = databases.find((d) => d.id === databaseId)
  const dbTitle = db?.title
  useEffect(() => {
    if (dbTitle && dbTitle !== title) onTitle(dbTitle)
  }, [dbTitle, title, onTitle])

  let body: React.ReactNode
  if (!databaseId || !pageId) {
    body = <Placeholder text="Base de datos sin configurar" />
  } else if (ws.error) {
    body = <Placeholder text={`Base de datos «${title || 'Sin título'}» (abrí la app para verla)`} />
  } else if (ws.loading && !ws.page) {
    body = (
      <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Cargando base de datos…
      </div>
    )
  } else if (!db) {
    body = <Placeholder text="Esta base de datos se eliminó. Podés borrar este bloque." />
  } else {
    body = <DatabaseBlock db={db} />
  }

  return (
    <DbProvider value={value}>
      <div ref={rootRef} className="inline-db w-full min-w-0 py-1" contentEditable={false}>
        {body}
      </div>
      {typeof document !== 'undefined' &&
        createPortal(<RowPanel rowId={openRowId} onClose={() => setOpenRowId(null)} />, document.body)}
    </DbProvider>
  )
}

function Placeholder({ text }: { text: string }) {
  return (
    <div className="flex items-center gap-2 rounded-md border border-dashed border-border px-3 py-4 text-sm text-muted-foreground">
      <Database className="h-4 w-4" /> {text}
    </div>
  )
}

/** "Base de datos" block: `databaseId` on the page `pageId`. */
export const DatabaseInlineBlock = createReactBlockSpec(
  {
    type: 'database',
    propSchema: {
      databaseId: { default: '' },
      pageId: { default: '' },
      title: { default: '' },
    },
    content: 'none',
  },
  {
    render: (p) => (
      <InlineDatabase
        {...(p.block.props as Props)}
        onTitle={(t) => {
          if (p.editor.isEditable) p.editor.updateBlock(p.block, { props: { title: t } } as never)
        }}
      />
    ),
    toExternalHTML: (p) => <p>🗃️ {(p.block.props as Props).title || 'Base de datos'}</p>,
  }
)
