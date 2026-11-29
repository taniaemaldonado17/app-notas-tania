'use client'

import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { ArrowDown, ArrowUp, FolderOpen, Loader2, Upload } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { parseTable } from '@/lib/db-import'
import {
  buildColumns,
  buildDoc,
  docSize,
  findDatabases,
  guessGroupBy,
  indexFiles,
  mimeFor,
  propertiesMarkdown,
  readBoard,
  replaceAssets,
  type BoardColumn,
  type NotionBoard,
  type NotionDatabase,
  type NotionDoc,
  type NotionFile,
} from '@/lib/notion-import'
import type { PageSummary } from '@/lib/types'
import * as api from '@/lib/api'
import { cn } from '@/lib/utils'

type Loaded = {
  files: Map<string, NotionFile>
  databases: NotionDatabase[]
  db: NotionDatabase
  board: NotionBoard
}

const BATCH_CARDS = 20
const BATCH_CHARS = 2_500_000

/** A .zip (Notion's may hold more .zip files inside) as a list of files. */
async function filesFromZip(file: Blob, prefix = ''): Promise<NotionFile[]> {
  const { default: JSZip } = await import('jszip')
  const zip = await JSZip.loadAsync(file)
  const out: NotionFile[] = []
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue
    if (/\.zip$/i.test(entry.name)) {
      out.push(...(await filesFromZip(await entry.async('blob'), prefix)))
      continue
    }
    out.push({ path: prefix + entry.name, size: 0, bytes: () => entry.async('uint8array') })
  }
  return out
}

/** Files picked with "Elegir carpeta" (an unzipped export). */
function filesFromFolder(list: FileList): NotionFile[] {
  return Array.from(list).map((f) => ({
    path: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name,
    size: f.size,
    bytes: async () => new Uint8Array(await f.arrayBuffer()),
  }))
}

const parseCsv = (text: string) => parseTable(text)

/**
 * "Importar de Notion": the person picks the export (.zip or folder) of a
 * Notion board and gets the same board here: one column per status, every
 * card with its content, images and inner pages.
 */
export function NotionImportDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  onCreated: (page: PageSummary) => void
}) {
  const zipRef = useRef<HTMLInputElement>(null)
  const folderRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [reading, setReading] = useState(false)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [title, setTitle] = useState('')
  const [groupBy, setGroupBy] = useState<string | null>(null)
  const [columns, setColumns] = useState<BoardColumn[]>([])
  const [progress, setProgress] = useState<string | null>(null)

  function reset() {
    setLoaded(null)
    setColumns([])
    setProgress(null)
  }

  function close(v: boolean) {
    if (progress) return // importing: don't leave half way
    onOpenChange(v)
    if (!v) reset()
  }

  async function chooseDatabase(files: Map<string, NotionFile>, databases: NotionDatabase[], db: NotionDatabase) {
    const board = await readBoard(files, db, parseCsv)
    const g = guessGroupBy(board)
    setLoaded({ files, databases, db, board })
    setTitle(board.title)
    setGroupBy(g)
    setColumns(buildColumns(board, g))
  }

  async function load(list: NotionFile[]) {
    setReading(true)
    try {
      const files = indexFiles(list)
      const databases = findDatabases(files)
      if (!databases.length) {
        toast.error('No encontré un tablero o base de datos en ese archivo. En Notion, exportá la página del tablero como «Markdown y CSV».')
        return
      }
      await chooseDatabase(files, databases, databases[0])
    } catch (e) {
      console.error('[notion import]', e)
      toast.error('No se pudo leer la exportación. ¿Es el .zip que descargaste de Notion?')
    } finally {
      setReading(false)
    }
  }

  async function loadZip(f: File) {
    if (!/\.zip$/i.test(f.name)) {
      toast.error('Elegí el archivo .zip que descargaste de Notion (o la carpeta descomprimida).')
      return
    }
    setReading(true)
    try {
      await load(await filesFromZip(f))
    } catch {
      setReading(false)
      toast.error('No se pudo abrir el .zip')
    }
  }

  function changeGroup(g: string | null) {
    if (!loaded) return
    setGroupBy(g)
    setColumns(buildColumns(loaded.board, g))
  }

  function move(i: number, d: -1 | 1) {
    setColumns((cs) => {
      const j = i + d
      if (j < 0 || j >= cs.length) return cs
      const next = [...cs]
      ;[next[i], next[j]] = [next[j], next[i]]
      return next
    })
  }

  async function runImport() {
    if (!loaded) return
    const { files, board } = loaded
    try {
      // 1. Read every card's page (and the pages inside it).
      setProgress('Leyendo las tarjetas…')
      const ctx = {
        files,
        parseCsv,
        assets: [] as string[],
        placed: new Set<string>(),
        cardPages: new Set(board.cards.map((c) => c.mdPath).filter((p): p is string => !!p)),
      }
      const skip = [board.titleHeader, ...(groupBy ? [groupBy] : [])]
      const docs: NotionDoc[][] = []
      for (const col of columns) {
        const list: NotionDoc[] = []
        for (const card of col.cards) {
          const doc = card.mdPath ? await buildDoc(ctx, card.mdPath, card.title, board.headers) : { title: card.title, markdown: '', children: [] }
          const props = propertiesMarkdown(card, skip)
          list.push(props ? { ...doc, markdown: `${props}\n\n${doc.markdown}` } : doc)
        }
        docs.push(list)
      }

      // 2. Upload images and attached files.
      const urls: (string | null)[] = []
      let failed = 0
      for (let n = 0; n < ctx.assets.length; n++) {
        setProgress(`Subiendo imágenes y archivos (${n + 1} de ${ctx.assets.length})…`)
        const path = ctx.assets[n]
        try {
          const bytes = await files.get(path)!.bytes()
          const name = path.slice(path.lastIndexOf('/') + 1)
          const up = await api.uploadFile(new File([bytes as BlobPart], name, { type: mimeFor(path) }))
          urls.push(up.url)
        } catch {
          urls.push(null)
          failed++
        }
      }

      // 3. The board and its columns.
      setProgress('Creando el tablero…')
      const { page, columnIds } = await api.importNotionBoard({
        title: title.trim() || board.title,
        icon: '📋',
        columns: columns.map((c) => ({ title: c.title, accentColor: c.accentColor })),
      })

      // 4. Cards, in batches (Vercel takes ~4.5 MB per request).
      const all = docs.flatMap((list, i) => list.map((d) => ({ ...replaceAssets(d, urls), columnId: columnIds[i] })))
      let sent = 0
      let batch: typeof all = []
      let size = 0
      const flush = async () => {
        if (!batch.length) return
        setProgress(`Creando tarjetas (${Math.min(sent + batch.length, all.length)} de ${all.length})…`)
        await api.importNotionCards(page.id, batch)
        sent += batch.length
        batch = []
        size = 0
      }
      for (const card of all) {
        const s = docSize(card)
        if (batch.length && (batch.length >= BATCH_CARDS || size + s > BATCH_CHARS)) await flush()
        batch.push(card)
        size += s
      }
      await flush()

      onCreated(page)
      setProgress(null)
      onOpenChange(false)
      reset()
      toast.success(
        failed
          ? `Tablero importado (${failed} archivo${failed > 1 ? 's' : ''} no se pudo subir)`
          : `Tablero importado: ${all.length} tarjetas`
      )
    } catch (e) {
      setProgress(null)
      toast.error(e instanceof Error ? e.message : 'No se pudo importar')
    }
  }

  const props = loaded ? loaded.board.headers.filter((h) => h !== loaded.board.titleHeader) : []
  const field = 'h-8 rounded-md bg-muted/60 px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring'

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="flex max-h-[90vh] min-w-0 flex-col sm:max-w-xl [&>*]:min-w-0">
        <DialogHeader>
          <DialogTitle>Importar de Notion</DialogTitle>
          <DialogDescription>
            {loaded
              ? `${loaded.board.cards.length} tarjetas en ${columns.length} columnas. Revisá el orden de las columnas y tocá Importar.`
              : 'En Notion, abrí el tablero → ··· → Exportar → «Markdown y CSV» (con subpáginas). Después subí acá el .zip que se descargó.'}
          </DialogDescription>
        </DialogHeader>

        {!loaded ? (
          <div className="space-y-3">
            <button
              type="button"
              disabled={reading}
              onClick={() => zipRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragging(false)
                const f = e.dataTransfer.files[0]
                if (f) loadZip(f)
              }}
              className={cn(
                'flex w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border px-4 py-10 text-sm text-muted-foreground transition hover:bg-accent/40 hover:text-foreground',
                dragging && 'border-primary bg-primary/5 text-foreground'
              )}
            >
              {reading ? <Loader2 className="h-6 w-6 animate-spin" /> : <Upload className="h-6 w-6" />}
              <span className="font-medium text-foreground">{reading ? 'Leyendo la exportación…' : 'Elegí el .zip de Notion o arrastralo acá'}</span>
              <span className="text-xs">Se arma igual: columnas, tarjetas, su contenido, imágenes y páginas internas</span>
            </button>
            <div className="flex justify-center">
              <Button variant="ghost" size="sm" disabled={reading} onClick={() => folderRef.current?.click()}>
                <FolderOpen className="mr-1.5 h-4 w-4" />
                Ya lo descomprimí: elegir la carpeta
              </Button>
            </div>
            <input
              ref={zipRef}
              type="file"
              accept=".zip,application/zip"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) loadZip(f)
              }}
            />
            <input
              ref={folderRef}
              type="file"
              className="hidden"
              {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
              multiple
              onChange={(e) => {
                const list = e.target.files
                if (list?.length) load(filesFromFolder(list))
                e.target.value = ''
              }}
            />
          </div>
        ) : (
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
            {loaded.databases.length > 1 && (
              <label className="block space-y-1">
                <span className="text-xs font-medium text-muted-foreground">Tablero a importar</span>
                <select
                  value={loaded.db.csvPath}
                  disabled={!!progress}
                  onChange={(e) => {
                    const db = loaded.databases.find((d) => d.csvPath === e.target.value)
                    if (db) chooseDatabase(loaded.files, loaded.databases, db)
                  }}
                  className={cn(field, 'w-full')}
                >
                  {loaded.databases.map((d) => (
                    <option key={d.csvPath} value={d.csvPath}>
                      {d.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="block space-y-1">
              <span className="text-xs font-medium text-muted-foreground">Nombre de la página</span>
              <input value={title} disabled={!!progress} onChange={(e) => setTitle(e.target.value)} className={cn(field, 'w-full')} />
            </label>
            {props.length > 0 && (
              <label className="block space-y-1">
                <span className="text-xs font-medium text-muted-foreground">Columnas según</span>
                <select
                  value={groupBy ?? ''}
                  disabled={!!progress}
                  onChange={(e) => changeGroup(e.target.value || null)}
                  className={cn(field, 'w-full')}
                >
                  {props.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                  <option value="">Todas en una sola columna</option>
                </select>
              </label>
            )}
            <div className="space-y-1">
              <span className="text-xs font-medium text-muted-foreground">Columnas</span>
              <ul className="space-y-1">
                {columns.map((c, i) => (
                  <li key={c.title} className="flex items-center gap-2 rounded-md border border-border px-2 py-1.5 text-sm">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: c.accentColor ?? 'var(--muted-foreground)' }} />
                    <span className="min-w-0 flex-1 truncate">{c.title}</span>
                    <span className="text-xs text-muted-foreground">{c.cards.length}</span>
                    <button
                      type="button"
                      disabled={i === 0 || !!progress}
                      onClick={() => move(i, -1)}
                      className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30"
                      aria-label={`Subir ${c.title}`}
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={i === columns.length - 1 || !!progress}
                      onClick={() => move(i, 1)}
                      className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30"
                      aria-label={`Bajar ${c.title}`}
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">La primera va a la izquierda. Después las podés mover arrastrándolas en el tablero.</p>
            </div>
          </div>
        )}

        {loaded && (
          <DialogFooter className="gap-2 sm:justify-between">
            <Button variant="ghost" disabled={!!progress} onClick={reset}>
              Elegir otro archivo
            </Button>
            <Button onClick={runImport} disabled={!!progress}>
              {progress ? (
                <>
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                  {progress}
                </>
              ) : (
                'Importar'
              )}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}
