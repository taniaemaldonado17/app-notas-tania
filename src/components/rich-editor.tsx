'use client'

import { useContext, useEffect, useState } from 'react'
import { useTheme } from 'next-themes'
import { filterSuggestionItems, insertOrUpdateBlockForSlashMenu, type BlockNoteEditor } from '@blocknote/core'
import { es } from '@blocknote/core/locales'
import {
  BasicTextStyleButton,
  FormattingToolbar,
  FormattingToolbarController,
  getDefaultReactSlashMenuItems,
  getFormattingToolbarItems,
  SideMenu,
  SideMenuController,
  SuggestionMenuController,
  useCreateBlockNote,
} from '@blocknote/react'
import { BlockNoteView } from '@blocknote/mantine'
import { insertColumnList, locales as columnLocales, multiColumnDropCursor } from '@blocknote/xl-multi-column'
import '@blocknote/mantine/style.css'
import { CalendarRange, Code2, Columns2, Columns3, Columns4, Database, FileText, FileUp, GalleryHorizontal, Lightbulb, Sheet } from 'lucide-react'
import { toast } from 'sonner'
import { decodeText, parseTable } from '@/lib/db-import'
import { importDocumentWithToast } from '@/lib/import-doc'
import type { DocBlock } from '@/lib/blocks'
import { paragraphAsListItem } from '@/lib/list-glyphs'
import { cleanWordHtml, isWordHtml, rtfImages } from '@/lib/word-paste'
import { createInlineDatabase, createSubPage, fetchShare, uploadFile } from '@/lib/api'
import { docSchema } from '@/components/editor-schema'
import { DocRefContext, SubPageRootContext } from '@/components/subpage-block'
import { useSubPages } from '@/lib/subpage-store'
import type { DocRef } from '@/lib/subpages'
import { EditorPeopleContext } from '@/components/editor-people'
import { UseAsLogoContext } from '@/components/doc-logo'
import { BlockHandleMenu, blockTypeItems } from '@/components/block-handle-menu'
import { sideDropBesideMedia } from '@/components/column-drop'

export type MentionPerson = { id: string; name: string | null; email: string }

const schema = docSchema

type Editor = BlockNoteEditor<typeof schema.blockSchema, typeof schema.inlineContentSchema, typeof schema.styleSchema>

// Spanish UI, with the toggle block named as in Notion ("Lista desplegable").
const dictionary = {
  ...es,
  multi_column: columnLocales.es,
  slash_menu: {
    ...es.slash_menu,
    toggle_list: {
      ...es.slash_menu.toggle_list,
      title: 'Lista desplegable',
      aliases: [
        ...es.slash_menu.toggle_list.aliases,
        'desplegable',
        'lista desplegable',
        'toggle',
      ],
    },
  },
}

type Props = {
  /** Blocks to load when the editor mounts. Later changes are ignored. */
  initialBlocks: DocBlock[]
  onChange: (blocks: DocBlock[]) => void
  /** Gives the parent access to the editor (e.g. for Markdown export). */
  onReady?: (editor: BlockNoteEditor | null) => void
  /** People who can be @mentioned (they get an email). */
  people?: MentionPerson[]
  /** Alternative to `people`: load the page's owner and members. */
  pageId?: string
  /** The document being edited: enables "Página" (pages inside the document). */
  docRef?: DocRef
  /** Enables "Usar como logo" on images (moves one above the title). */
  onUseAsLogo?: (url: string) => void
}

const shareCache = new Map<string, Promise<MentionPerson[]>>()
function pagePeople(pageId: string) {
  let p = shareCache.get(pageId)
  if (!p) {
    p = fetchShare(pageId)
      .then((s) => [s.owner, ...s.members].map((m) => ({ id: m.id, name: m.name, email: m.email })))
      .catch(() => {
        shareCache.delete(pageId)
        return []
      })
    shareCache.set(pageId, p)
  }
  return p
}

/** "@" menu: people of the page. */
function mentionItems(editor: Editor, people: MentionPerson[]) {
  if (!people.length) {
    return [
      {
        title: 'No hay personas para mencionar',
        subtext: 'Compartí la página para poder mencionar a alguien',
        onItemClick: () => {},
      },
    ]
  }
  return people.map((p) => {
    const name = p.name?.trim() || p.email.split('@')[0]
    return {
      title: name,
      subtext: p.email,
      aliases: [p.email, p.email.split('@')[0]],
      icon: <span className="mention-avatar">{name.slice(0, 1).toUpperCase()}</span>,
      onItemClick: () => {
        editor.insertInlineContent([{ type: 'mention', props: { userId: p.id, name } }, ' '] as never)
      },
    }
  })
}

/** Ids of every block in the document (nested ones too). */
function blockIds(blocks: DocBlock[], out = new Set<string>()): Set<string> {
  for (const b of blocks) {
    out.add(b.id)
    if (Array.isArray(b.children)) blockIds(b.children, out)
  }
  return out
}

type AnyEditor = BlockNoteEditor<any, any, any>

/** Blocks that are there now: a paste is what appears after this. */
function snapshotBefore(editor: AnyEditor): Set<string> {
  const before = blockIds(editor.document as unknown as DocBlock[])
  // The line where the paste starts gets the first pasted line.
  try {
    before.delete(editor.getTextCursorPosition().block.id)
  } catch {
    // No cursor (e.g. a whole block selected).
  }
  return before
}

/** Pasted lines that kept their bullet as a character ("• texto") become real list items. */
function fixPastedBullets(editor: AnyEditor, before: Set<string>) {
  try {
    const fixes: [string, DocBlock][] = []
    const walk = (list: DocBlock[]) => {
      for (const b of list) {
        if (!before.has(b.id)) {
          const item = paragraphAsListItem(b)
          if (item) fixes.push([b.id, item])
        }
        if (Array.isArray(b.children)) walk(b.children)
      }
    }
    walk(editor.document as unknown as DocBlock[])
    if (fixes.length) {
      editor.transact(() => {
        for (const [id, item] of fixes) editor.updateBlock(id, { type: item.type, content: item.content } as never)
      })
    }
  } catch {
    // Keep the paste as it came.
  }
}

/**
 * Paste from Word keeping its look: lists, colours, alignment, titles, blank
 * lines and pictures (taken from the RTF copy and uploaded like any image).
 */
async function pasteFromWord(editor: AnyEditor, html: string, rtf: string) {
  const pictures = rtf ? rtfImages(rtf) : []
  let urls: string[] = []
  if (pictures.length) {
    const toastId = toast.loading(pictures.length === 1 ? 'Subiendo la imagen…' : `Subiendo ${pictures.length} imágenes…`)
    urls = await Promise.all(
      pictures.map((pic, i) =>
        uploadFile(new File([pic.bytes as BlobPart], `word-${i + 1}.${pic.type === 'image/png' ? 'png' : 'jpg'}`, { type: pic.type }))
          .then((r) => r.url)
          .catch(() => '')
      )
    )
    toast.dismiss(toastId)
  }
  const { html: clean, missingImages } = cleanWordHtml(html, urls)
  const before = snapshotBefore(editor)
  editor.pasteHTML(clean)
  fixPastedBullets(editor, before)
  if (missingImages) toast.info('Algunas imágenes de Word no se pudieron pegar: copialas de a una o usá Importar documento')
}

/**
 * Normal paste, then lines that came with their bullet as a character
 * ("• texto", typical of Outlook or PDFs) become real list items. Word gets
 * its own cleanup (pasteFromWord).
 */
function pasteWithLists({ event, editor, defaultPasteHandler }: { event: ClipboardEvent; editor: AnyEditor; defaultPasteHandler: () => boolean | undefined }) {
  const html = event.clipboardData?.getData('text/html') ?? ''
  let inCode = false
  try {
    inCode = editor.getTextCursorPosition().block.type === 'codeBlock'
  } catch {
    // No cursor.
  }
  if (html && !inCode && isWordHtml(html)) {
    event.preventDefault()
    const rtf = event.clipboardData?.getData('text/rtf') ?? ''
    void pasteFromWord(editor, html, rtf).catch(() => {
      editor.pasteHTML(html)
    })
    return true
  }
  const before = snapshotBefore(editor)
  const handled = defaultPasteHandler()
  fixPastedBullets(editor, before)
  return handled
}

const CSV_MAX_ROWS = 500
const CSV_MAX_COLS = 40

/** Asks for a CSV file and inserts it as a table where the "/" was typed. */
function insertCsvTable(editor: Editor) {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.csv,.tsv,.txt,text/csv'
  input.onchange = async () => {
    const file = input.files?.[0]
    if (!file) return
    if (/\.xlsx?$/i.test(file.name)) {
      toast.error('Ese es un archivo de Excel: en Excel usá Guardar como → CSV y subí ese archivo')
      return
    }
    const table = parseTable(decodeText(await file.arrayBuffer()))
    if (!table || !table.headers.length) {
      toast.error('No se encontraron datos en el archivo')
      return
    }
    const cols = Math.min(table.headers.length, CSV_MAX_COLS)
    const rows = [table.headers, ...table.rows.slice(0, CSV_MAX_ROWS)].map((r) => ({
      cells: Array.from({ length: cols }, (_, i) => r[i] ?? ''),
    }))
    insertOrUpdateBlockForSlashMenu(editor, {
      type: 'table',
      content: { type: 'tableContent', headerRows: 1, rows },
    } as never)
    if (table.rows.length > CSV_MAX_ROWS || table.headers.length > CSV_MAX_COLS) {
      toast.info(`Se cargaron las primeras ${CSV_MAX_ROWS} filas y ${CSV_MAX_COLS} columnas. Para tablas grandes conviene una base de datos.`)
    }
  }
  input.click()
}

/** "/Página": creates a page inside this document and opens it. */
async function insertSubPage(editor: Editor, docRef: DocRef, root: string | null) {
  try {
    const sub = await createSubPage({ parent: docRef, title: '' })
    insertOrUpdateBlockForSlashMenu(editor, { type: 'subpage', props: { subpageId: sub.id, title: '', icon: '' } } as never)
    if (root) useSubPages.getState().open(root, { id: sub.id, title: '', icon: null })
  } catch {
    toast.error('No se pudo crear la página')
  }
}

/** "/Base de datos": a database (table with views) inside this document. */
async function insertDatabase(editor: Editor, docRef: DocRef) {
  const toastId = toast.loading('Creando la base de datos…')
  try {
    const db = await createInlineDatabase(docRef)
    insertOrUpdateBlockForSlashMenu(editor, { type: 'database', props: { databaseId: db.id, pageId: db.pageId, title: db.title } } as never)
    toast.dismiss(toastId)
  } catch {
    toast.error('No se pudo crear la base de datos', { id: toastId })
  }
}

/** Default "/" menu plus our blocks; "Imágenes en fila" goes right after "Imagen". */
function slashItems(editor: Editor, docRef?: DocRef, root: string | null = null) {
  const items = getDefaultReactSlashMenuItems(editor)
  if (docRef) {
    const page = {
      title: 'Página',
      subtext: 'Una página dentro de este documento, con su propio contenido',
      aliases: ['pagina', 'página', 'subpagina', 'subpágina', 'page', 'documento', 'hoja'],
      group: es.slash_menu.paragraph.group,
      icon: <FileText size={18} />,
      onItemClick: () => void insertSubPage(editor, docRef, root),
    }
    const pi = items.findIndex((i) => (i as { key?: string }).key === 'paragraph')
    items.splice(pi >= 0 ? pi + 1 : 0, 0, page)
  }
  const database = docRef
    ? [
        {
          title: 'Base de datos',
          subtext: 'Una tabla con columnas, vistas y filtros; cada fila se abre como página',
          aliases: ['base de datos', 'base', 'database', 'db', 'tabla', 'bitacora', 'registro', 'notion', 'vista'],
          group: 'Insertar',
          icon: <Database size={18} />,
          onItemClick: () => void insertDatabase(editor, docRef),
        },
      ]
    : []
  const imageRow = {
    title: 'Imágenes en fila',
    subtext: 'Varias imágenes una al lado de la otra; arrastralas para ordenarlas',
    aliases: ['imagenes', 'fila', 'columnas', 'galeria', 'fotos', 'lado', 'grilla', 'gallery'],
    group: es.slash_menu.image.group,
    icon: <GalleryHorizontal size={18} />,
    onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'imageRow' } as never),
  }
  const at = items.findIndex((i) => (i as { key?: string }).key === 'image')
  items.splice(at >= 0 ? at + 1 : items.length, 0, imageRow)
  const callout = {
    title: 'Destacado',
    subtext: 'Un recuadro con ícono para resaltar una nota, como en Notion',
    aliases: ['destacado', 'callout', 'nota', 'aviso', 'recuadro', 'caja', 'tip'],
    group: es.slash_menu.quote.group,
    icon: <Lightbulb size={18} />,
    onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'callout' } as never),
  }
  const q = items.findIndex((i) => (i as { key?: string }).key === 'quote')
  items.splice(q >= 0 ? q + 1 : items.length, 0, callout)
  // Columns: any blocks side by side (like Notion). Also by dragging a block
  // to the left or right edge of another one.
  const columnItem = (n: 2 | 3 | 4, title: string, Icon: typeof Columns2) => ({
    title,
    subtext: n === 2 ? 'Bloques uno al lado del otro: textos, listas, tareas, imágenes…' : `${n} columnas lado a lado, cada una con el contenido que quieras`,
    aliases: ['columnas', 'columna', 'lado a lado', 'dividir', 'fila', 'semana', 'columns', `${n} columnas`],
    group: es.slash_menu.paragraph.group,
    icon: <Icon size={18} />,
    onItemClick: () => insertColumnList(editor as never, n),
  })
  const pg = items.findIndex((i) => (i as { key?: string }).key === 'paragraph')
  items.splice(
    pg >= 0 ? pg + 1 : 0,
    0,
    columnItem(2, '2 columnas', Columns2),
    columnItem(3, '3 columnas', Columns3),
    columnItem(4, '4 columnas', Columns4)
  )
  const csvTable = {
    title: 'Tabla desde CSV',
    subtext: 'Subí un archivo CSV (de Excel o Notion) y se arma una tabla',
    aliases: ['csv', 'tabla', 'importar', 'excel', 'planilla', 'table'],
    group: es.slash_menu.table.group,
    icon: <Sheet size={18} />,
    onItemClick: () => insertCsvTable(editor),
  }
  const tb = items.findIndex((i) => (i as { key?: string }).key === 'table')
  items.splice(tb >= 0 ? tb + 1 : items.length, 0, csvTable)
  return [
    ...items,
    ...database,
    {
      title: 'Cronograma',
      subtext: 'Tareas con fechas en barras (Gantt), con responsable y retrasos',
      aliases: ['cronograma', 'gantt', 'timeline', 'plazos', 'fechas', 'planificacion', 'calendario', 'obra'],
      group: 'Insertar',
      icon: <CalendarRange size={18} />,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'timeline' } as never),
    },
    {
      title: 'Importar documento',
      subtext: 'Traé un archivo Markdown (.md), Word (.docx) o HTML con sus títulos, listas y tablas',
      aliases: ['importar', 'documento', 'word', 'docx', 'markdown', 'md', 'archivo', 'claude', 'pegar'],
      group: 'Insertar',
      icon: <FileUp size={18} />,
      onItemClick: () => void importDocumentWithToast(editor as unknown as BlockNoteEditor, 'cursor'),
    },
    {
      title: 'Insertar HTML o web',
      subtext: 'Mostrá una página web, un mapa, un video o tu propio código HTML',
      aliases: ['html', 'embed', 'insertar', 'web', 'iframe', 'codigo', 'pagina'],
      group: 'Insertar',
      icon: <Code2 size={18} />,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'embed' } as never),
    },
  ]
}

/** Default toolbar plus Notion's inline-code button (</>) right after strikethrough. */
function withCodeButton(items: React.ReactElement[]) {
  const i = items.findIndex((item) => item.key === 'strikeStyleButton')
  const code = <BasicTextStyleButton key="codeStyleButton" basicTextStyle="code" />
  return i === -1 ? [...items, code] : [...items.slice(0, i + 1), code, ...items.slice(i + 1)]
}

/**
 * Rich block editor for card content: inline formatting, links, colours,
 * toggle lists, nested blocks, to-dos, code, tables and images.
 * Type "/" for the block menu; select text for the formatting toolbar.
 *
 * Must be loaded client-side only (see card-detail-panel.tsx).
 */
export default function RichEditor({ initialBlocks, onChange, onReady, people, pageId, docRef, onUseAsLogo }: Props) {
  const { resolvedTheme } = useTheme()
  const panelRoot = useContext(SubPageRootContext)
  const [loaded, setLoaded] = useState<MentionPerson[]>([])
  useEffect(() => {
    if (people || !pageId) return
    let cancelled = false
    pagePeople(pageId).then((list) => {
      if (!cancelled) setLoaded(list)
    })
    return () => {
      cancelled = true
    }
  }, [people, pageId])
  const mentionable = people ?? loaded

  const editor = useCreateBlockNote({
    schema,
    dictionary,
    initialContent: initialBlocks.length > 0 ? (initialBlocks as any) : undefined,
    pasteHandler: pasteWithLists as never,
    dropCursor: multiColumnDropCursor,
    uploadFile: async (file: File) => {
      try {
        const result = await uploadFile(file)
        return result.url
      } catch (err) {
        toast.error(err instanceof Error && !/^Error \d+$/.test(err.message) ? err.message : 'No se pudo subir el archivo')
        throw err
      }
    },
  })

  useEffect(() => {
    onReady?.(editor as unknown as BlockNoteEditor)
    return () => onReady?.(null)
  }, [editor])

  /**
   * Enter inside a "Destacado" keeps writing inside the box (as in Notion):
   * a new line is added as the first block nested in it. Enter on an empty
   * one with nothing inside turns it back into a normal paragraph.
   */
  function onKeyDownCapture(e: React.KeyboardEvent) {
    // Keys from a panel opened by a block (a database row) bubble here through React.
    if (!(e.currentTarget as HTMLElement).contains(e.target as Node)) return
    if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing) return
    const block = editor.getTextCursorPosition().block as unknown as { id: string; type: string; content: unknown[]; children: { id: string }[] }
    if (block.type !== 'callout') return
    const sel = editor.prosemirrorState.selection
    const empty = !block.content?.length
    if (!sel.empty) return
    if (empty && !block.children.length) {
      e.preventDefault()
      e.stopPropagation()
      editor.updateBlock(block.id, { type: 'paragraph' } as never)
      return
    }
    if (sel.$from.parentOffset !== sel.$from.parent.content.size) return // middle of the text: default split
    e.preventDefault()
    e.stopPropagation()
    let newId: string
    if (block.children.length) {
      newId = editor.insertBlocks([{ type: 'paragraph' }] as never, block.children[0].id, 'before')[0].id
    } else {
      editor.updateBlock(block.id, { children: [{ type: 'paragraph' }] } as never)
      newId = (editor.getBlock(block.id) as unknown as { children: { id: string }[] }).children[0].id
    }
    editor.setTextCursorPosition(newId, 'start')
  }

  return (
    <EditorPeopleContext.Provider value={mentionable}>
    <UseAsLogoContext.Provider value={onUseAsLogo ?? null}>
    <DocRefContext.Provider value={docRef ?? null}>
    <div onKeyDownCapture={onKeyDownCapture} onDragOverCapture={(e) => e.currentTarget.contains(e.target as Node) && sideDropBesideMedia(e.nativeEvent)} onDropCapture={(e) => e.currentTarget.contains(e.target as Node) && sideDropBesideMedia(e.nativeEvent)} className="contents">
    <BlockNoteView
      editor={editor}
      theme={resolvedTheme === 'light' ? 'light' : 'dark'}
      onChange={() => onChange(editor.document as unknown as DocBlock[])}
      className="rich-editor"
      slashMenu={false}
      sideMenu={false}
      formattingToolbar={false}
    >
      <SideMenuController sideMenu={() => <SideMenu dragHandleMenu={BlockHandleMenu} />} />
      <FormattingToolbarController
        formattingToolbar={() => (
          <FormattingToolbar>
            {withCodeButton(getFormattingToolbarItems(blockTypeItems(editor as never)))}
          </FormattingToolbar>
        )}
      />
      <SuggestionMenuController
        triggerCharacter="/"
        getItems={async (query) =>
          filterSuggestionItems(
            slashItems(editor, docRef, panelRoot),
            query
          )
        }
      />
      <SuggestionMenuController
        triggerCharacter="@"
        getItems={async (query) => filterSuggestionItems(mentionItems(editor, mentionable), query)}
      />
    </BlockNoteView>
    </div>
    </DocRefContext.Provider>
    </UseAsLogoContext.Provider>
    </EditorPeopleContext.Provider>
  )
}
