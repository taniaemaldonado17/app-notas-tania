/** Run with: npm run test:notion */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildColumns,
  buildDoc,
  findDatabases,
  findLinks,
  guessGroupBy,
  indexFiles,
  propertiesMarkdown,
  readBoard,
  replaceAssets,
  type NotionFile,
  type ParsedCsv,
} from './notion-import.ts'
import { linkSubPages, notionMarkdownToBlocks } from './notion-blocks.ts'

// Minimal CSV parser for the test (the app passes parseTable from db-import).
function parseCsv(text: string): ParsedCsv {
  const rows: string[][] = []
  let row: string[] = [], field = '', q = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++ } else if (ch === '"') q = false
      else field += ch
    } else if (ch === '"') q = true
    else if (ch === ',') { row.push(field); field = '' }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = '' }
    else if (ch !== '\r') field += ch
  }
  if (field || row.length) { row.push(field); rows.push(row) }
  return { headers: rows[0], rows: rows.slice(1) }
}

const enc = new TextEncoder()
const file = (path: string, text: string): NotionFile => ({ path, size: text.length, bytes: async () => enc.encode(text) })

const ID = (n: number) => String(n).padStart(32, 'a')
const root = 'Privado y Compartido'
const db = `${root}/Registro de tareas diarias`
// Notion writes decomposed accents (NFD) in some paths and hrefs.
const nfd = (s: string) => s.normalize('NFD')

const files = indexFiles([
  file(`${root}/Registro de tareas diarias ${ID(1)}.csv`, 'Nombre,Estado\nATAJOS ÚTILES AUTOCAD,Recursos\n'),
  file(
    `${root}/Registro de tareas diarias ${ID(1)}_all.csv`,
    '﻿Nombre,Estado,Fecha\n' +
      'ATAJOS ÚTILES AUTOCAD,Recursos,\n' +
      '"Actualizacion de Barrios/Secciones/Mz",Sin empezar,3 de marzo de 2026\n' +
      'marcar piletas,PRIORIDAD,\n' +
      'calles - para comercial,En progreso,\n' +
      'Sin título,,\n' +
      'Sin título,Sin empezar,\n'
  ),
  file(
    nfd(`${db}/ATAJOS ÚTILES AUTOCAD ${ID(2)}.md`),
    `# ATAJOS ÚTILES AUTOCAD\n\nEstado: Recursos\n\nTexto **importante**.\n\n![image.png](${encodeURI(nfd('ATAJOS ÚTILES AUTOCAD/image.png'))})\n\n[Comandos (lista)](${encodeURI(`ATAJOS ÚTILES AUTOCAD/Comandos (lista) ${ID(3)}.md`)})\n\nVer [otra](${encodeURI(`ATAJOS ÚTILES AUTOCAD/Otra ${ID(4)}.md`)}) acá.\n\n[plano.pdf](${encodeURI('ATAJOS ÚTILES AUTOCAD/plano.pdf')})\n\n<aside>\n💡 Ojo con esto\n\n</aside>\n`
  ),
  file(nfd(`${db}/ATAJOS ÚTILES AUTOCAD/image.png`), 'PNG'),
  file(`${db}/ATAJOS ÚTILES AUTOCAD/plano.pdf`, 'PDF'),
  file(`${db}/ATAJOS ÚTILES AUTOCAD/Comandos (lista) ${ID(3)}.md`, `# Comandos (lista)\n\nL = línea\n\n[Tabla](${encodeURI(`Comandos (lista)/Tabla ${ID(9)}.csv`)})\n`),
  file(`${db}/ATAJOS ÚTILES AUTOCAD/Comandos (lista)/Tabla ${ID(9)}.csv`, 'Nombre,Tecla\nLínea,L\n'),
  file(`${db}/ATAJOS ÚTILES AUTOCAD/Comandos (lista)/Tabla ${ID(9)}_all.csv`, 'Nombre,Tecla\nLínea,L\nCírculo,C\n'),
  file(`${db}/ATAJOS ÚTILES AUTOCAD/Otra ${ID(4)}.md`, '# Otra\n\nhola\n'),
  file(`${db}/ATAJOS ÚTILES AUTOCAD/Suelta ${ID(5)}.md`, '# Suelta\n\nnadie me enlaza\n'),
  file(`${db}/Actualizacion de Barrios Secciones Mz ${ID(6)}.md`, '# Actualizacion de Barrios/Secciones/Mz\n\nEstado: Sin empezar\nFecha: 3 de marzo de 2026\n\n- [ ] paso 1\n- [x] paso 2\n'),
  file(`${db}/marcar piletas ${ID(7)}.md`, `# marcar piletas\n\nEstado: PRIORIDAD\n\nVer [ATAJOS](${encodeURI(`ATAJOS ÚTILES AUTOCAD ${ID(2)}.md`)})\n`),
  file(`${db}/calles - para comercial ${ID(12)}.md`, '# calles - para comercial\n\nEstado: En progreso\n'),
  file(`${db}/Sin título ${ID(8)}.md`, '# Sin título\n\nprimero\n'),
  file(`${db}/Sin título ${ID(10)}.md`, '# Sin título\n\nEstado: Sin empezar\n\nsegundo\n'),
  file(`${db}/Extra ${ID(11)}.md`, '# Extra\n\nsin fila\n'),
  file('__MACOSX/._x', ''),
])

test('finds the database and prefers _all.csv', () => {
  const dbs = findDatabases(files)
  assert.equal(dbs.length, 1)
  assert.equal(dbs[0].title, 'Registro de tareas diarias')
  assert.match(dbs[0].csvPath, /_all\.csv$/)
  assert.equal(dbs[0].folder, db)
})

test('reads rows, matches pages and builds Notion-ordered columns', async () => {
  const board = await readBoard(files, findDatabases(files)[0], parseCsv)
  assert.equal(board.cards.length, 7)
  assert.ok(board.cards.every((c) => c.mdPath), 'every card has its page')
  assert.equal(board.cards[1].title, 'Actualizacion de Barrios/Secciones/Mz')
  assert.match(board.cards[4].mdPath!, new RegExp(ID(8)))
  assert.match(board.cards[5].mdPath!, new RegExp(ID(10)))
  assert.equal(board.cards[6].title, 'Extra')
  assert.equal(guessGroupBy(board), 'Estado')
  const cols = buildColumns(board, 'Estado')
  assert.deepEqual(cols.map((c) => c.title), ['Recursos', 'Sin empezar', 'PRIORIDAD', 'En progreso', 'Sin estado'])
  assert.deepEqual(cols.map((c) => c.cards.length), [1, 2, 1, 1, 2])
  assert.equal(cols[2].accentColor, '#D39E4F')
})

test('builds card content with images, files, inner pages and tables', async () => {
  const board = await readBoard(files, findDatabases(files)[0], parseCsv)
  const ctx = { files, parseCsv, assets: [] as string[], placed: new Set<string>(), cardPages: new Set(board.cards.map((c) => c.mdPath!)) }
  const card = board.cards[0]
  const doc = await buildDoc(ctx, card.mdPath!, card.title, board.headers)
  assert.ok(!doc.markdown.includes('Estado:'), 'property lines removed')
  assert.ok(!doc.markdown.startsWith('#'), 'title line removed')
  assert.deepEqual(ctx.assets, [`${db}/ATAJOS ÚTILES AUTOCAD/image.png`, `${db}/ATAJOS ÚTILES AUTOCAD/plano.pdf`])
  assert.match(doc.markdown, /!\[\]\(notion-asset:0\)/)
  assert.match(doc.markdown, /📄 \[Comandos \(lista\)\]\(subpagina:tmp-0\)/)
  assert.match(doc.markdown, /Ver otra acá\./)
  assert.deepEqual(doc.children.map((c) => c.title), ['Comandos (lista)', 'Otra', 'Suelta'])
  assert.match(doc.children[0].markdown, /\| Círculo \| C \|/)

  const done = replaceAssets(doc, ['/api/files/img1', null])
  assert.match(done.markdown, /!\[\]\(\/api\/files\/img1\)/)
  assert.ok(!done.markdown.includes('notion-asset'))

  const blocks = linkSubPages(notionMarkdownToBlocks(done.markdown), [
    { id: 's1', title: 'Comandos (lista)', icon: null },
    { id: 's2', title: 'Otra', icon: null },
    { id: 's3', title: 'Suelta', icon: null },
  ])
  const types = blocks.map((b) => b.type)
  assert.ok(types.includes('image'))
  assert.ok(types.includes('callout'))
  assert.deepEqual(blocks.filter((b) => b.type === 'subpage').map((b) => b.props.subpageId), ['s1', 's2', 's3'])
  const call = blocks.find((b) => b.type === 'callout')!
  assert.equal(call.props.emoji, '💡')
  assert.equal(call.content[0].text, 'Ojo con esto')

  // Links to other cards stay as text.
  const piletas = await buildDoc(ctx, board.cards[2].mdPath!, 'marcar piletas', board.headers)
  assert.equal(piletas.markdown, 'Ver ATAJOS')
})

test('properties other than title and column', async () => {
  const board = await readBoard(files, findDatabases(files)[0], parseCsv)
  assert.equal(propertiesMarkdown(board.cards[1], ['Nombre', 'Estado']), '**Fecha:** 3 de marzo de 2026')
})

test('links with parentheses in the href', () => {
  const links = findLinks('a [x (1)](Carpeta%20(los%20d)/b.png) b ![i](c.png "t")')
  assert.deepEqual(links.map((l) => [l.text, l.href, l.image]), [['x (1)', 'Carpeta%20(los%20d)/b.png', false], ['i', 'c.png', true]])
})
