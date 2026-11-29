/**
 * "Importar de Notion": reads a Notion export (Markdown & CSV, as a .zip or an
 * unzipped folder) of a database shown as a board, and prepares what the
 * server needs to rebuild it as a Kanban page: one column per value of the
 * grouping property (usually "Estado"), one card per row with its content,
 * and the pages inside each card as sub-pages. Images and attached files are
 * listed so the browser can upload them first.
 *
 * Pure functions (no DOM, no server imports), so they run in the browser and
 * in tests. The CSV parser is passed in to keep this file free of '@/' imports.
 *
 * What a Notion export looks like:
 *   Registro de tareas diarias <id>.csv        rows (one view)
 *   Registro de tareas diarias <id>_all.csv    every row (preferred)
 *   Registro de tareas diarias/                one folder per database
 *     Tarea A <id>.md                          a card: "# Title", property lines, body
 *     Tarea A/                                 its images and inner pages
 *       image.png
 *       Página interna <id>.md
 * Older exports add the id to folder names too ("Tarea A <id>/").
 */

export type NotionFile = { path: string; size: number; bytes: () => Promise<Uint8Array> }
export type ParsedCsv = { headers: string[]; rows: string[][] }
export type CsvParser = (text: string) => ParsedCsv | null

/** One document to create: a card or a page inside it. */
export type NotionDoc = {
  title: string
  /** Markdown; inner pages appear as `[Title](subpagina:tmp-<i>)`, files as `notion-asset:<n>`. */
  markdown: string
  children: NotionDoc[]
}

export type NotionCard = { title: string; values: Record<string, string>; mdPath: string | null }

export type NotionDatabase = {
  csvPath: string
  title: string
  /** Folder with one .md per row (may not exist for an empty database). */
  folder: string | null
}

export type NotionBoard = {
  title: string
  headers: string[]
  titleHeader: string
  cards: NotionCard[]
}

export type BoardColumn = { title: string; accentColor: string | null; cards: NotionCard[] }

/* ------------------------------------------------------------------ */
/* Paths                                                               */
/* ------------------------------------------------------------------ */

const ID_RE = /\s+[0-9a-f]{32}$/i

/** Paths are compared in NFC: Notion (and macOS zips) sometimes use decomposed accents. */
export const normPath = (p: string) =>
  p.normalize('NFC').replace(/\\/g, '/').replace(/^\.?\/+/, '').replace(/\/+$/, '')

const dirname = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
const basename = (p: string) => p.slice(p.lastIndexOf('/') + 1)
const extOf = (p: string) => (/\.([a-z0-9]+)$/i.exec(p)?.[1] ?? '').toLowerCase()
const withoutExt = (name: string) => name.replace(/\.[a-z0-9]+$/i, '')

/** "Tarea A 22df668eb9e3801eb7d5ec6586ff03d4" -> "Tarea A" */
export const stripNotionId = (name: string) => name.replace(ID_RE, '').trim()

/** Resolves a link written in `fromDir` ("a/b") to a path in the export. */
export function resolvePath(fromDir: string, href: string): string {
  let target = href.split('#')[0].split('?')[0]
  try {
    target = decodeURIComponent(target)
  } catch {
    // Keep it as written.
  }
  const parts = (fromDir ? fromDir.split('/') : []).concat(target.split('/'))
  const out: string[] = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return normPath(out.join('/'))
}

export function indexFiles(files: NotionFile[]): Map<string, NotionFile> {
  const map = new Map<string, NotionFile>()
  for (const f of files) {
    const p = normPath(f.path)
    if (!p || basename(p).startsWith('.') || p.startsWith('__MACOSX/')) continue
    map.set(p, { ...f, path: p })
  }
  return map
}

/* ------------------------------------------------------------------ */
/* Finding the database                                                */
/* ------------------------------------------------------------------ */

/** The folder that holds a database's (or a page's) inner files. */
function folderFor(files: Map<string, NotionFile>, path: string): string | null {
  const dir = dirname(path)
  const name = withoutExt(basename(path)).replace(/_all$/i, '')
  const candidates = [stripNotionId(name), name.trim()].map((n) => (dir ? `${dir}/${n}` : n))
  for (const c of candidates) {
    const prefix = c + '/'
    for (const p of files.keys()) if (p.startsWith(prefix)) return c
  }
  return null
}

/**
 * Databases in the export, biggest first. Databases inside another one's
 * folder (a table inside a card) are left out: they go inside that card.
 */
export function findDatabases(files: Map<string, NotionFile>): NotionDatabase[] {
  const groups = new Map<string, string>()
  for (const p of files.keys()) {
    if (extOf(p) !== 'csv') continue
    const key = p.replace(/(_all)?\.csv$/i, '')
    // Prefer "_all.csv": it has every row, not only one view's.
    if (!groups.has(key) || /_all\.csv$/i.test(p)) groups.set(key, p)
  }
  const dbs = Array.from(groups.values()).map((csvPath) => ({
    csvPath,
    title: stripNotionId(withoutExt(basename(csvPath)).replace(/_all$/i, '')) || 'Importado de Notion',
    folder: folderFor(files, csvPath),
  }))
  const folders = dbs.map((d) => d.folder).filter((f): f is string => !!f)
  const top = dbs.filter((d) => !folders.some((f) => d.csvPath.startsWith(f + '/')))
  const count = (d: NotionDatabase) => (d.folder ? Array.from(files.keys()).filter((p) => p.startsWith(d.folder + '/')).length : 0)
  return top.sort((a, b) => count(b) - count(a))
}

/* ------------------------------------------------------------------ */
/* Reading the rows                                                    */
/* ------------------------------------------------------------------ */

export function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '')
}

async function readText(files: Map<string, NotionFile>, path: string): Promise<string> {
  const f = files.get(path)
  return f ? decodeUtf8(await f.bytes()) : ''
}

const unescapeMd = (s: string) => s.replace(/\\([\\`*_{}[\]()#+\-.!|~<>])/g, '$1')
const titleKey = (s: string) => unescapeMd(s).normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()

/** "# Title" on the first line of a Notion page, if any. */
export function markdownTitle(md: string): string | null {
  const m = /^\s*#\s+(.+?)\s*#*\s*$/m.exec(md.split('\n').find((l) => l.trim()) ?? '')
  return m ? unescapeMd(m[1]).trim() : null
}

/** The rows of a database, each matched with its page (.md) by title. */
export async function readBoard(files: Map<string, NotionFile>, db: NotionDatabase, parseCsv: CsvParser): Promise<NotionBoard> {
  const table = parseCsv(await readText(files, db.csvPath)) ?? { headers: ['Nombre'], rows: [] }
  const titleHeader = table.headers[0] ?? 'Nombre'

  // The database's pages, by title (a queue per title: "Sin título" repeats).
  const pages = new Map<string, string[]>()
  const pageOrder: string[] = []
  if (db.folder) {
    for (const p of files.keys()) {
      if (dirname(p) !== db.folder || extOf(p) !== 'md') continue
      const title = markdownTitle(await readText(files, p)) ?? stripNotionId(withoutExt(basename(p)))
      const key = titleKey(title)
      pages.set(key, [...(pages.get(key) ?? []), p])
      pageOrder.push(p)
    }
  }

  const used = new Set<string>()
  const cards: NotionCard[] = table.rows.map((row) => {
    const values: Record<string, string> = {}
    table.headers.forEach((h, i) => (values[h] = (row[i] ?? '').trim()))
    const title = values[titleHeader] || ''
    const mdPath = pages.get(titleKey(title))?.shift() ?? null
    if (mdPath) used.add(mdPath)
    return { title: title || 'Sin título', values, mdPath }
  })
  // Pages with no row in the CSV (a view's CSV can leave some out).
  for (const p of pageOrder) {
    if (used.has(p)) continue
    const title = markdownTitle(await readText(files, p)) ?? stripNotionId(withoutExt(basename(p)))
    cards.push({ title: title || 'Sin título', values: {}, mdPath: p })
  }
  return { title: db.title, headers: table.headers, titleHeader, cards }
}

/* ------------------------------------------------------------------ */
/* Columns                                                             */
/* ------------------------------------------------------------------ */

/** The property the board is grouped by: "Estado" if there is one. */
export function guessGroupBy(board: NotionBoard): string | null {
  const props = board.headers.filter((h) => h !== board.titleHeader)
  const named = props.find((h) => /^(estado|status|etapa|stage)$/i.test(h.trim()))
  if (named) return named
  const few = props.find((h) => {
    const distinct = new Set(board.cards.map((c) => c.values[h] ?? '').filter(Boolean))
    return distinct.size > 1 && distinct.size <= 12 && !Array.from(distinct).some((v) => v.length > 40)
  })
  return few ?? null
}

const RED = '#E0584C'
const ORANGE = '#D39E4F'
const GREEN = '#5FB88A'
const CYAN = '#2EA8C4'
const GRAY = '#9B9A97'

/** Usual Notion status names, in board order, with the app's accent colors. */
const KNOWN: [RegExp, string | null][] = [
  [/^(recursos?|referencias?|info)$/i, GRAY],
  [/^(sin empezar|no iniciad[oa]|not started|por hacer|to ?do|pendientes?|backlog)$/i, RED],
  [/^(prioridad|urgente|priority)$/i, ORANGE],
  [/^(en progreso|en curso|en proceso|haciendo|in progress|doing)$/i, CYAN],
  [/^(en pausa|pausad[oa]|bloquead[oa]|esperando|en espera|on hold|blocked)$/i, null],
  [/^(en revisi[oó]n|revisi[oó]n|review)$/i, null],
  [/^(list[oa]s?|hech[oa]s?|terminad[oa]s?|completad[oa]s?|finalizad[oa]s?|done|complete|completed)$/i, GREEN],
  [/^(archivad[oa]s?|archive|archived|cancelad[oa]s?)$/i, GRAY],
]
const DONE_RANK = 6

function rank(name: string): number {
  const i = KNOWN.findIndex(([re]) => re.test(name.trim()))
  // Unknown names go after the "in progress" ones and before "done".
  return i >= 0 ? i : DONE_RANK - 0.5
}

export const NO_VALUE_COLUMN = 'Sin estado'

/** One column per value of `groupBy`, in Notion's usual order. */
export function buildColumns(board: NotionBoard, groupBy: string | null): BoardColumn[] {
  if (!groupBy) return [{ title: 'Tarjetas', accentColor: null, cards: board.cards }]
  const byValue = new Map<string, NotionCard[]>()
  for (const card of board.cards) {
    const v = (card.values[groupBy] ?? '').trim() || NO_VALUE_COLUMN
    byValue.set(v, [...(byValue.get(v) ?? []), card])
  }
  const names = Array.from(byValue.keys())
  const order = names
    .map((name, i) => ({ name, i, r: name === NO_VALUE_COLUMN ? 99 : rank(name) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
  return order.map(({ name }) => ({
    title: name,
    accentColor: KNOWN.find(([re]) => re.test(name.trim()))?.[1] ?? null,
    cards: byValue.get(name)!,
  }))
}

/* ------------------------------------------------------------------ */
/* Page content                                                        */
/* ------------------------------------------------------------------ */

const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'heic'])
export const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  bmp: 'image/bmp', heic: 'image/heic', pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  zip: 'application/zip', mp4: 'video/mp4', mov: 'video/quicktime', mp3: 'audio/mpeg', dwg: 'application/acad', kmz: 'application/vnd.google-earth.kmz',
}
export const mimeFor = (path: string) => MIME_BY_EXT[extOf(path)] ?? 'application/octet-stream'

export const ASSET_SCHEME = 'notion-asset:'

type Link = { start: number; end: number; image: boolean; text: string; href: string }

/** Markdown links and images, with hrefs that may hold unescaped parentheses (Notion does that). */
export function findLinks(md: string): Link[] {
  const out: Link[] = []
  let i = 0
  while (i < md.length) {
    const open = md.indexOf('[', i)
    if (open < 0) break
    // Matching "]" (brackets may nest in the text).
    let depth = 0
    let close = -1
    for (let j = open; j < md.length; j++) {
      const ch = md[j]
      if (ch === '\\') {
        j++
        continue
      }
      if (ch === '\n' && md[j + 1] === '\n') break
      if (ch === '[') depth++
      else if (ch === ']' && --depth === 0) {
        close = j
        break
      }
    }
    if (close < 0 || md[close + 1] !== '(') {
      i = open + 1
      continue
    }
    // Href up to the balanced ")"; an optional "title" after a space is dropped.
    let k = close + 2
    let parens = 1
    let href = ''
    while (k < md.length && parens > 0) {
      const ch = md[k]
      if (ch === '\n') break
      if (ch === '(') parens++
      else if (ch === ')' && --parens === 0) break
      href += ch
      k++
    }
    if (parens !== 0) {
      i = open + 1
      continue
    }
    const image = open > 0 && md[open - 1] === '!'
    href = href.trim().replace(/\s+"[^"]*"$/, '').replace(/^<(.*)>$/, '$1')
    out.push({ start: image ? open - 1 : open, end: k + 1, image, text: md.slice(open + 1, close), href })
    i = k + 1
  }
  return out
}

const isExternal = (href: string) => /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')
const lineAround = (md: string, start: number, end: number) => {
  const a = md.lastIndexOf('\n', start - 1) + 1
  const b = md.indexOf('\n', end)
  return md.slice(a, b < 0 ? md.length : b)
}

/** A CSV (table inside a page) as a Markdown table. */
function csvToMarkdownTable(table: ParsedCsv): string {
  if (!table.headers.length) return ''
  const cell = (s: string) => (s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim()
  const line = (r: string[]) => `| ${table.headers.map((_, i) => cell(r[i] ?? '')).join(' | ')} |`
  return [line(table.headers), `| ${table.headers.map(() => '---').join(' | ')} |`, ...table.rows.map(line)].join('\n')
}

export type DocContext = {
  files: Map<string, NotionFile>
  parseCsv: CsvParser
  /** Files to upload, in order; `notion-asset:<n>` points at assets[n]. */
  assets: string[]
  /** Pages already placed (a page is never added twice). */
  placed: Set<string>
  /** Pages that are cards of the board: links to them stay as plain text. */
  cardPages: Set<string>
}

/** Removes the "# Title" line and the property lines Notion writes under it. */
export function stripHeader(md: string, propertyNames: string[]): string {
  const lines = md.replace(/\r\n?/g, '\n').split('\n')
  let i = 0
  while (i < lines.length && !lines[i].trim()) i++
  if (i < lines.length && /^#\s+/.test(lines[i])) i++
  if (propertyNames.length) {
    const names = new Set(propertyNames.map((n) => n.trim().toLowerCase()))
    let j = i
    while (j < lines.length && !lines[j].trim()) j++
    let k = j
    while (k < lines.length && lines[k].trim()) {
      const m = /^([^:]{1,100}):\s?(.*)$/.exec(lines[k])
      if (!m || !names.has(m[1].trim().toLowerCase())) break
      k++
    }
    // Only when the whole paragraph is properties.
    if (k > j && (k >= lines.length || !lines[k].trim())) i = k
  }
  return lines.slice(i).join('\n').replace(/^\s*\n/, '')
}

const assetRef = (ctx: DocContext, path: string) => {
  let n = ctx.assets.indexOf(path)
  if (n < 0) n = ctx.assets.push(path) - 1
  return `${ASSET_SCHEME}${n}`
}

/**
 * A Notion page as a document: its links rewritten (images and files to
 * assets, inner pages to sub-pages, tables inside to Markdown tables) and the
 * pages in its folder that it doesn't link to added at the end.
 */
export async function buildDoc(ctx: DocContext, mdPath: string, title: string, propertyNames: string[] = [], depth = 0): Promise<NotionDoc> {
  ctx.placed.add(mdPath)
  const raw = stripHeader(await readText(ctx.files, mdPath), propertyNames)
  const dir = dirname(mdPath)
  const children: NotionDoc[] = []
  const childFor = async (path: string, text: string) => {
    const own = markdownTitle(await readText(ctx.files, path))
    const child = await buildDoc(ctx, path, own || unescapeMd(text).trim() || stripNotionId(withoutExt(basename(path))), [], depth + 1)
    return children.push(child) - 1
  }

  let md = ''
  let last = 0
  for (const link of findLinks(raw)) {
    md += raw.slice(last, link.start)
    last = link.end
    const text = link.text
    if (!link.href || isExternal(link.href)) {
      md += raw.slice(link.start, link.end)
      continue
    }
    const target = resolvePath(dir, link.href)
    const file = ctx.files.get(target)
    const ext = extOf(target)
    const alone = lineAround(raw, link.start, link.end).trim() === raw.slice(link.start, link.end).trim()
    if (!file) {
      md += link.image ? '' : text
    } else if (ext === 'md') {
      if (ctx.cardPages.has(target) || ctx.placed.has(target) || depth >= 8) {
        md += text
      } else {
        const i = await childFor(target, text)
        // A link on its own line becomes the page block; inside a sentence, the
        // text stays and the page goes at the end of the document.
        md += alone ? `📄 [${text.replace(/[[\]]/g, '')}](subpagina:tmp-${i})` : text
      }
    } else if (ext === 'csv') {
      const table = alone ? ctx.parseCsv(await readText(ctx.files, preferAll(ctx.files, target))) : null
      md += table ? (text ? `**${text}**\n\n` : '') + csvToMarkdownTable(table) : text
    } else if (link.image || IMAGE_EXT.has(ext)) {
      // Notion uses the file name as the alt text ("image.png"): not a caption.
      const caption = link.image && !/\.[a-z0-9]{2,5}$/i.test(text.trim()) ? text : ''
      md += `![${caption}](${assetRef(ctx, target)})`
    } else {
      md += `[${text || basename(target)}](${assetRef(ctx, target)})`
    }
  }
  md += raw.slice(last)

  // Pages in this page's folder that it doesn't link to.
  const folder = folderFor(ctx.files, mdPath)
  if (folder && depth < 8) {
    for (const p of Array.from(ctx.files.keys()).sort()) {
      if (dirname(p) !== folder || extOf(p) !== 'md' || ctx.placed.has(p) || ctx.cardPages.has(p)) continue
      await childFor(p, '')
    }
  }
  return { title, markdown: md.trim(), children }
}

function preferAll(files: Map<string, NotionFile>, csv: string): string {
  const all = csv.replace(/(_all)?\.csv$/i, '_all.csv')
  return files.has(all) ? all : csv
}

/** "**Fecha:** 3 de marzo" lines for the properties that aren't the title or the column. */
export function propertiesMarkdown(card: NotionCard, skip: string[]): string {
  const lines = Object.entries(card.values)
    .filter(([k, v]) => v && !skip.includes(k))
    .map(([k, v]) => `**${k.replace(/[*_]/g, '')}:** ${v.replace(/\r?\n/g, ' ')}`)
  return lines.join('  \n')
}

/** Every `notion-asset:<n>` in a document tree replaced by its uploaded URL. */
export function replaceAssets(doc: NotionDoc, urls: (string | null)[]): NotionDoc {
  return {
    ...doc,
    markdown: doc.markdown.replace(/(!?)\[([^\]\n]*)\]\(notion-asset:(\d+)\)/g, (_, bang: string, text: string, n: string) => {
      const url = urls[Number(n)]
      if (!url) return bang ? '' : text
      return `${bang}[${text}](${url})`
    }),
    children: doc.children.map((c) => replaceAssets(c, urls)),
  }
}

/** Rough JSON size of a document tree, to split the upload in batches. */
export const docSize = (doc: NotionDoc): number => doc.title.length + doc.markdown.length + doc.children.reduce((s, c) => s + docSize(c), 0) + 64
