/**
 * Notion's Markdown to page blocks (server side of "Importar de Notion").
 * Same as markdownToBlocks plus what Notion writes as HTML: callouts
 * (`<aside>`) become "Destacado" blocks and toggles (`<details>`) become
 * toggle lists.
 */
import type { DocBlock } from './blocks'
import { markdownToBlocks } from './md-blocks.ts'
import { SUBPAGE_BLOCK } from './subpages.ts'

const uid = () => globalThis.crypto.randomUUID()
const EMOJI_RE = /^((?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:️|‍(?:\p{Extended_Pictographic})️?|\p{Regional_Indicator}|\p{Emoji_Modifier})*)\s*/u

const INLINE_TYPES = new Set(['paragraph', 'heading', 'quote'])

function callout(inner: string): DocBlock[] {
  // Notion puts the icon first: an emoji, or an <img> for custom icons.
  let text = inner.replace(/<img\b[^>]*>/gi, '').trim()
  const m = EMOJI_RE.exec(text)
  const emoji = m ? m[1] : '💡'
  if (m) text = text.slice(m[0].length)
  const blocks = markdownToBlocks(text)
  const first = blocks[0]
  const content = first && INLINE_TYPES.has(first.type) ? first.content : []
  const children = first && INLINE_TYPES.has(first.type) ? blocks.slice(1) : blocks
  return [{ id: uid(), type: 'callout', props: { emoji }, content, children }]
}

function toggle(inner: string): DocBlock[] {
  const summary = /<summary>([\s\S]*?)<\/summary>/i.exec(inner)
  const head = markdownToBlocks((summary?.[1] ?? '').replace(/<[^>]*>/g, '').trim())[0]
  const body = markdownToBlocks(inner.replace(/<summary>[\s\S]*?<\/summary>/i, ''))
  return [{ id: uid(), type: 'toggleListItem', props: {}, content: head?.content ?? [], children: body }]
}

/** Notion Markdown to blocks. */
export function notionMarkdownToBlocks(md: string): DocBlock[] {
  const out: DocBlock[] = []
  const re = /<aside>([\s\S]*?)<\/aside>|<details>([\s\S]*?)<\/details>/gi
  let last = 0
  for (let m = re.exec(md); m; m = re.exec(md)) {
    out.push(...markdownToBlocks(md.slice(last, m.index)))
    out.push(...(m[1] !== undefined ? callout(m[1]) : toggle(m[2])))
    last = m.index + m[0].length
  }
  out.push(...markdownToBlocks(md.slice(last)))
  return out
}

/**
 * Points the page blocks written as `subpagina:tmp-<i>` at the real
 * sub-pages, and adds a block at the end for each one not linked in the text.
 */
export function linkSubPages(blocks: DocBlock[], subs: { id: string; title: string; icon: string | null }[]): DocBlock[] {
  const linked = new Set<number>()
  const walk = (list: DocBlock[]): DocBlock[] =>
    list.flatMap((b) => {
      if (b?.type === SUBPAGE_BLOCK) {
        const m = /^tmp-(\d+)$/.exec(String(b.props?.subpageId ?? ''))
        const sub = m ? subs[Number(m[1])] : undefined
        if (!m) return [b]
        if (!sub) return []
        linked.add(Number(m[1]))
        return [{ ...b, props: { ...b.props, subpageId: sub.id, title: sub.title, icon: sub.icon ?? '' } }]
      }
      return [Array.isArray(b?.children) && b.children.length ? { ...b, children: walk(b.children) } : b]
    })
  const next = walk(blocks)
  subs.forEach((sub, i) => {
    if (!linked.has(i)) next.push({ id: uid(), type: SUBPAGE_BLOCK, props: { subpageId: sub.id, title: sub.title, icon: sub.icon ?? '' }, children: [] })
  })
  return next
}
