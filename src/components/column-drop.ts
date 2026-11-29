/**
 * Dropping a block beside an image makes columns, as in Notion.
 *
 * BlockNote's column package only makes columns when the block is dropped on
 * the outer 10% of the line (or the left gutter). An image rarely fills the
 * line, so dropping it in the empty space right next to another image just
 * put it underneath. Here, while a block is dragged over an image, video or
 * embed, the empty space beside the picture counts as that edge: the pointer
 * position is moved onto the edge the package looks at, so its drop cursor
 * and drop handler both see a side drop.
 */

const MEDIA = 'img, video, iframe, canvas, .bn-file-block-content-wrapper'
/** Pointer this far outside the picture already counts as beside it. */
const GAP = 6

type Rect = { left: number; right: number }

function mediaRect(block: Element): Rect | null {
  let left = Infinity
  let right = -Infinity
  // Only this block's own content, not blocks nested inside it.
  const own = block.querySelector(':scope > .bn-block > .bn-block-content') ?? block
  for (const el of Array.from(own.querySelectorAll(MEDIA))) {
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) continue
    left = Math.min(left, r.left)
    right = Math.max(right, r.right)
  }
  return right > left ? { left, right } : null
}

function setX(event: DragEvent, x: number) {
  try {
    Object.defineProperty(event, 'clientX', { value: x, configurable: true })
  } catch {
    // Keep the real position.
  }
}

/** Capture-phase dragover/drop listener for the element that holds the editor. */
export function sideDropBesideMedia(event: Event) {
  const e = event as DragEvent
  // Only blocks dragged inside the editor (not files from the computer).
  if (e.dataTransfer?.types.includes('Files')) return
  const target = e.target instanceof Element ? e.target : null
  const block = target?.closest('.bn-block-outer')
  if (!block) return
  const media = mediaRect(block)
  if (!media) return
  // Inside a column the package measures the column, else the whole line.
  const frame = (block.closest('.bn-block-column') ?? block).getBoundingClientRect()
  const x = e.clientX
  if (x > media.right + GAP && x < frame.right) setX(e, frame.right - 1)
  else if (x < media.left - GAP && x > frame.left) setX(e, frame.left)
}
