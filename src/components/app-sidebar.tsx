'use client'

import { useEffect, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import {
  ChevronsLeft,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  LayoutTemplate,
  House,
  LogOut,
  MoreHorizontal,
  Users,
  Pencil,
  Plus,
  Search,
  Star,
  StarOff,
  Trash2,
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { REUNIONES_TARGET, useWorkspace } from '@/lib/workspace-store'
import { fetchFavoriteCards, fetchPageSections, type PageSections } from '@/lib/api'
import { REUNIONES_TITLE_RE } from '@/lib/templates/reuniones'
import type { FavoriteCard, NewPageType, PageSummary } from '@/lib/types'
import { cn } from '@/lib/utils'

type Props = {
  pages: PageSummary[]
  currentPageId: string | null
  onSelectPage: (pageId: string) => void
  /** Show the home screen (Inicio). */
  onGoHome: () => void
  onOpenCard: (pageId: string, cardId: string) => void
  onCreatePage: (type?: NewPageType) => void
  onRenamePage: (pageId: string, title: string) => void
  onToggleFavoritePage: (pageId: string) => void
  onDeletePage: (pageId: string) => void
  onLeavePage: (pageId: string) => void
  /** Copy a page: with its content, or only the structure (as a template). */
  onDuplicatePage: (pageId: string, withContent: boolean) => void
}

/** Notion-style left navigation: search, favourites and the page list. */
export function AppSidebar({
  pages,
  currentPageId,
  onSelectPage,
  onGoHome,
  onOpenCard,
  onCreatePage,
  onRenamePage,
  onToggleFavoritePage,
  onDeletePage,
  onLeavePage,
  onDuplicatePage,
}: Props) {
  const { data: session } = useSession()
  const sidebarOpen = useWorkspace((s) => s.sidebarOpen)
  const setSidebarOpen = useWorkspace((s) => s.setSidebarOpen)
  const setSearchDialogOpen = useWorkspace((s) => s.setSearchDialogOpen)
  const favoritesVersion = useWorkspace((s) => s.favoritesVersion)

  const [favoriteCards, setFavoriteCards] = useState<FavoriteCard[]>([])
  const [favOpen, setFavOpen] = useState(true)
  const [pagesOpen, setPagesOpen] = useState(true)
  const [sharedOpen, setSharedOpen] = useState(true)

  useEffect(() => {
    let cancelled = false
    fetchFavoriteCards()
      .then((cards) => {
        if (!cancelled) setFavoriteCards(cards)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [favoritesVersion])

  const name = session?.user?.name || session?.user?.email || 'Mi espacio'
  const favoritePages = pages.filter((p) => p.favorite)
  const ownPages = pages.filter((p) => p.role === 'owner')
  const sharedPages = pages.filter((p) => p.role === 'member')
  const hasFavorites = favoritePages.length > 0 || favoriteCards.length > 0

  // On phones the sidebar overlays the page; close it after navigating.
  function afterNavigate() {
    if (window.matchMedia('(max-width: 767px)').matches) setSidebarOpen(false)
  }

  return (
    <>
      {/* Backdrop on small screens */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/40 md:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        className={cn(
          // Outer box keeps the layout width; the inner panel floats as glass.
          'group/sidebar z-40 flex h-dvh w-60 shrink-0 flex-col p-2 text-sidebar-foreground transition-[margin,transform] duration-200',
          // Overlay on phones; in the page flow (sticky) on desktop.
          'fixed inset-y-0 left-0 md:sticky md:left-auto md:top-0',
          sidebarOpen
            ? 'translate-x-0 md:ml-0'
            : '-translate-x-full md:-ml-60 md:translate-x-0'
        )}
        aria-label="Navegación"
        aria-hidden={!sidebarOpen}
        inert={!sidebarOpen}
      >
       <div className="glass-panel flex min-h-0 flex-1 flex-col overflow-hidden rounded-[22px]">
        {/* Workspace header */}
        <div className="flex h-12 items-center gap-2 px-3">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-primary text-xs font-semibold text-primary-foreground">
            {name.charAt(0).toUpperCase()}
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-medium">
            {name}
          </span>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground md:opacity-0 md:group-hover/sidebar:opacity-100 md:focus-visible:opacity-100"
            aria-label="Cerrar barra lateral"
            title="Cerrar barra lateral (Ctrl+\)"
          >
            <ChevronsLeft className="h-4 w-4" />
          </button>
        </div>

        {/* Search */}
        <div className="px-2 pb-2">
          <button
            type="button"
            onClick={() => setSearchDialogOpen(true)}
            className="flex h-8 w-full items-center gap-2 rounded-md border border-sidebar-border bg-background/40 px-2 text-sm text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
          >
            <Search className="h-4 w-4" />
            <span className="flex-1 text-left">Buscar</span>
            <kbd className="rounded border border-sidebar-border px-1 text-[10px]">
              Ctrl+K
            </kbd>
          </button>
        </div>

        <nav className="notion-scroll flex-1 overflow-y-auto px-2 pb-3">
          <button
            type="button"
            onClick={() => {
              onGoHome()
              afterNavigate()
            }}
            className={cn(
              'mb-1 flex h-8 w-full items-center gap-2 rounded-md px-2 text-sm hover:bg-sidebar-accent',
              currentPageId === null ? 'bg-sidebar-accent font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <House className="h-4 w-4" />
            Inicio
          </button>

          {/* Favourites */}
          {hasFavorites && (
            <SectionHeader
              label="Favoritos"
              open={favOpen}
              onToggle={() => setFavOpen((v) => !v)}
            />
          )}
          {hasFavorites && favOpen && (
            <ul className="mb-3 space-y-px">
              {favoritePages.map((p) => (
                <li key={`p-${p.id}`}>
                  <NavRow
                    icon={p.icon}
                    label={p.title}
                    active={p.id === currentPageId}
                    onClick={() => {
                      onSelectPage(p.id)
                      afterNavigate()
                    }}
                  />
                </li>
              ))}
              {favoriteCards.map((c) => (
                <li key={`c-${c.id}`}>
                  <NavRow
                    icon={c.icon}
                    label={c.title}
                    onClick={() => {
                      onOpenCard(c.pageId, c.id)
                      afterNavigate()
                    }}
                  />
                </li>
              ))}
            </ul>
          )}

          {/* Own pages (private unless shared) */}
          <SectionHeader
            label="Páginas"
            open={pagesOpen}
            onToggle={() => setPagesOpen((v) => !v)}
            action={
              <NewPageMenu onCreate={onCreatePage}>
              <button
                type="button"
                className="flex h-5 w-5 items-center justify-center rounded text-muted-foreground opacity-0 hover:bg-sidebar-accent hover:text-foreground focus-visible:opacity-100 group-hover/section:opacity-100 [@media(hover:none)]:opacity-100"
                aria-label="Nueva página"
                title="Nueva página"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              </NewPageMenu>
            }
          />
          {pagesOpen && ownPages.length === 0 && (
            <p className="px-2 py-1 text-xs text-muted-foreground">Las páginas que crees van acá. Solo las ves vos hasta que las compartas.</p>
          )}
          {pagesOpen && ownPages.length > 0 && (
            <ul className="space-y-px">
              {ownPages.map((p) => (
                <li key={p.id}>
                  <PageRow
                    page={p}
                    active={p.id === currentPageId}
                    canDelete={pages.length > 1}
                    onSelect={() => {
                      onSelectPage(p.id)
                      afterNavigate()
                    }}
                    onRename={(title) => onRenamePage(p.id, title)}
                    onToggleFavorite={() => onToggleFavoritePage(p.id)}
                    onDelete={() => onDeletePage(p.id)}
                    onDuplicate={(withContent) => onDuplicatePage(p.id, withContent)}
                  />
                </li>
              ))}
            </ul>
          )}

          {/* Pages other people shared with this user */}
          {sharedPages.length > 0 && (
            <SectionHeader
              label="Compartidas conmigo"
              open={sharedOpen}
              onToggle={() => setSharedOpen((v) => !v)}
            />
          )}
          {sharedPages.length > 0 && sharedOpen && (
            <ul className="space-y-px">
              {sharedPages.map((p) => (
                <li key={p.id}>
                  <PageRow
                    page={p}
                    active={p.id === currentPageId}
                    canDelete={false}
                    onSelect={() => {
                      onSelectPage(p.id)
                      afterNavigate()
                    }}
                    onRename={(title) => onRenamePage(p.id, title)}
                    onToggleFavorite={() => onToggleFavoritePage(p.id)}
                    onDelete={() => onLeavePage(p.id)}
                    onDuplicate={(withContent) => onDuplicatePage(p.id, withContent)}
                  />
                </li>
              ))}
            </ul>
          )}
        </nav>

        {/* New page */}
        <div className="border-t border-sidebar-border p-2">
          <NewPageMenu onCreate={onCreatePage}>
            <button
              type="button"
              className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-sm text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
            >
              <Plus className="h-4 w-4" />
              Nueva página
            </button>
          </NewPageMenu>
        </div>
       </div>
      </aside>
    </>
  )
}

function SectionHeader({
  label,
  open,
  onToggle,
  action,
}: {
  label: string
  open: boolean
  onToggle: () => void
  action?: React.ReactNode
}) {
  return (
    <div className="group/section mt-2 flex h-7 items-center gap-1 px-2">
      <button
        type="button"
        onClick={onToggle}
        className="flex flex-1 items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
        aria-expanded={open}
      >
        {label}
        {open ? (
          <ChevronDown className="h-3 w-3 opacity-0 group-hover/section:opacity-100" />
        ) : (
          <ChevronRight className="h-3 w-3 opacity-0 group-hover/section:opacity-100" />
        )}
      </button>
      {action}
    </div>
  )
}

function RowIcon({ icon }: { icon: string | null }) {
  return (
    <span className="flex h-5 w-5 shrink-0 items-center justify-center text-sm leading-none">
      {icon || <FileText className="h-4 w-4 text-muted-foreground" />}
    </span>
  )
}

function NavRow({
  icon,
  label,
  active,
  onClick,
}: {
  icon: string | null
  label: string
  active?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-sidebar-accent',
        active ? 'xc-selected bg-sidebar-accent font-medium text-foreground' : 'text-sidebar-foreground/85'
      )}
    >
      <RowIcon icon={icon} />
      <span className="min-w-0 flex-1 truncate">{label || 'Sin título'}</span>
    </button>
  )
}

function PageRow({
  page,
  active,
  canDelete,
  onSelect,
  onRename,
  onToggleFavorite,
  onDelete,
  onDuplicate,
}: {
  page: PageSummary
  active: boolean
  canDelete: boolean
  onSelect: () => void
  onRename: (title: string) => void
  onToggleFavorite: () => void
  onDelete: () => void
  onDuplicate: (withContent: boolean) => void
}) {
  const [renaming, setRenaming] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [draft, setDraft] = useState(page.title)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (renaming) {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [renaming])

  function commit() {
    setRenaming(false)
    const next = draft.trim()
    if (next && next !== page.title) onRename(next)
    else setDraft(page.title)
  }

  if (renaming) {
    return (
      <div className="flex h-8 items-center gap-2 rounded-md bg-sidebar-accent px-2">
        <RowIcon icon={page.icon} />
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
            if (e.key === 'Escape') {
              setDraft(page.title)
              setRenaming(false)
            }
          }}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none"
          aria-label="Nombre de la página"
        />
      </div>
    )
  }

  return (
    <div>
    <div
      className={cn(
        'group/row flex h-8 items-center rounded-md hover:bg-sidebar-accent',
        active && 'xc-selected bg-sidebar-accent'
      )}
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="ml-0.5 flex h-6 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-background/60 hover:text-foreground"
        aria-expanded={expanded}
        aria-label={expanded ? `Ocultar secciones de ${page.title}` : `Mostrar secciones de ${page.title}`}
        title={expanded ? 'Ocultar secciones' : 'Ver secciones'}
      >
        {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
      </button>
      <button
        type="button"
        onClick={onSelect}
        onDoubleClick={() => {
          setDraft(page.title)
          setRenaming(true)
        }}
        className={cn(
          'flex h-full min-w-0 flex-1 items-center gap-2 pl-0.5 pr-2 text-left text-sm',
          active ? 'font-medium text-foreground' : 'text-sidebar-foreground/85'
        )}
        aria-current={active ? 'page' : undefined}
      >
        <RowIcon icon={page.icon} />
        <span className="min-w-0 flex-1 truncate">{page.title || 'Sin título'}</span>
        {page.role === 'owner' && page.memberCount > 0 && (
          <Users
            className="h-3 w-3 shrink-0 text-muted-foreground group-hover/row:hidden"
            aria-label="Compartida"
          />
        )}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 hover:bg-background/60 hover:text-foreground focus-visible:opacity-100 group-hover/row:opacity-100 data-[state=open]:opacity-100"
            aria-label={`Opciones de ${page.title}`}
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="right" className="w-52">
          <DropdownMenuItem onClick={onToggleFavorite} className="cursor-pointer text-sm">
            {page.favorite ? (
              <>
                <StarOff className="mr-2 h-3.5 w-3.5" />
                Quitar de favoritos
              </>
            ) : (
              <>
                <Star className="mr-2 h-3.5 w-3.5" />
                Añadir a favoritos
              </>
            )}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => {
              setDraft(page.title)
              setRenaming(true)
            }}
            className="cursor-pointer text-sm"
          >
            <Pencil className="mr-2 h-3.5 w-3.5" />
            Cambiar nombre
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onDuplicate(true)} className="cursor-pointer text-sm">
            <Copy className="mr-2 h-3.5 w-3.5" />
            Duplicar
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onDuplicate(false)} className="cursor-pointer items-start text-sm">
            <LayoutTemplate className="mr-2 mt-0.5 h-3.5 w-3.5" />
            <span>
              <span className="block">Usar como plantilla</span>
              <span className="block text-xs text-muted-foreground">Copia la estructura, sin las filas ni tarjetas</span>
            </span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {page.role === 'member' ? (
            <DropdownMenuItem
              onClick={onDelete}
              className="cursor-pointer text-sm text-destructive focus:text-destructive"
            >
              <LogOut className="mr-2 h-3.5 w-3.5" />
              Salir de la página
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              onClick={onDelete}
              disabled={!canDelete}
              className="cursor-pointer text-sm text-destructive focus:text-destructive"
            >
              <Trash2 className="mr-2 h-3.5 w-3.5" />
              Eliminar página
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
    {expanded && <PageSectionsList page={page} onSelect={onSelect} />}
    </div>
  )
}

/** Shortcuts to the parts of a page (databases and views, or columns), plus "Reuniones". */
function PageSectionsList({ page, onSelect }: { page: PageSummary; onSelect: () => void }) {
  const focusInPage = useWorkspace((s) => s.focusInPage)
  const sectionsVersion = useWorkspace((s) => s.sectionsVersion)
  const [data, setData] = useState<PageSections | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetchPageSections(page.id)
      .then((d) => {
        if (!cancelled) setData(d)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [page.id, sectionsVersion])

  function go(targetId: string, viewId?: string) {
    // The page reads the request when it opens (or right away if it's open).
    focusInPage({ pageId: page.id, targetId, viewId })
    onSelect()
  }

  const sub = 'flex h-7 w-full items-center gap-2 rounded-md pl-7 pr-2 text-left text-[13px] text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-foreground'

  if (failed) return <p className="py-1 pl-8 text-xs text-muted-foreground">No se pudieron cargar las secciones.</p>
  if (!data) return <p className="py-1 pl-8 text-xs text-muted-foreground">Cargando…</p>

  const isDb = data.kind === 'databases'
  const hasReuniones = isDb ? data.databases.some((d) => REUNIONES_TITLE_RE.test(d.title)) : data.columns.some((c) => REUNIONES_TITLE_RE.test(c.title))

  return (
    <ul className="space-y-px pb-1">
      {isDb
        ? data.databases.map((d) => (
            <li key={d.id}>
              <button type="button" onClick={() => go(d.id)} className={sub}>
                <span className="w-4 shrink-0 text-center text-sm leading-none">{d.icon || '🗃️'}</span>
                <span className="min-w-0 flex-1 truncate">{d.title || 'Sin título'}</span>
              </button>
              {d.views.length > 1 && (
                <ul>
                  {d.views.map((v) => (
                    <li key={v.id}>
                      <button type="button" onClick={() => go(d.id, v.id)} className={cn(sub, 'h-6 pl-11 text-xs')}>
                        <span className="text-muted-foreground">•</span>
                        {v.icon && <span className="shrink-0">{v.icon}</span>}
                        <span className="min-w-0 flex-1 truncate">{v.name}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))
        : data.columns.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => go(c.id)} className={sub}>
                <span className="w-4 shrink-0 text-center text-xs text-muted-foreground">▤</span>
                <span className="min-w-0 flex-1 truncate">{c.title || 'Sin título'}</span>
              </button>
            </li>
          ))}
      {!hasReuniones && (
        <li>
          <button type="button" onClick={() => go(REUNIONES_TARGET)} className={sub} title="Crea la sección Reuniones para guardar las minutas">
            <span className="w-4 shrink-0 text-center text-sm leading-none">📝</span>
            <span className="min-w-0 flex-1 truncate">Reuniones</span>
            <Plus className="h-3 w-3 shrink-0 text-muted-foreground" />
          </button>
        </li>
      )}
    </ul>
  )
}

/** Choose what kind of page to create. */
function NewPageMenu({
  onCreate,
  children,
}: {
  onCreate: (type: NewPageType) => void
  children: React.ReactNode
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-72">
        <DropdownMenuItem onClick={() => onCreate('ia')} className="cursor-pointer items-start gap-2 py-2">
          <span className="text-base leading-5">✨</span>
          <span>
            <span className="block text-sm">Crear con IA</span>
            <span className="block text-xs text-muted-foreground">Contale qué querés organizar y te arma la página</span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => onCreate('board')} className="cursor-pointer items-start gap-2 py-2">
          <span className="text-base leading-5">📋</span>
          <span>
            <span className="block text-sm">Tablero Kanban</span>
            <span className="block text-xs text-muted-foreground">Columnas y tarjetas, como hasta ahora</span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onCreate('databases')} className="cursor-pointer items-start gap-2 py-2">
          <span className="text-base leading-5">🗃️</span>
          <span>
            <span className="block text-sm">Base de datos vacía</span>
            <span className="block text-xs text-muted-foreground">Tabla con propiedades y vistas a medida</span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onCreate('notion')} className="cursor-pointer items-start gap-2 py-2">
          <span className="text-base leading-5">⬇️</span>
          <span>
            <span className="block text-sm">Importar de Notion</span>
            <span className="block text-xs text-muted-foreground">Subí el .zip exportado y se arma el tablero con sus tarjetas</span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => onCreate('arquitectura')} className="cursor-pointer items-start gap-2 py-2">
          <span className="text-base leading-5">🏛️</span>
          <span>
            <span className="block text-sm">Plantilla: Seguimiento de proyectos</span>
            <span className="block text-xs text-muted-foreground">Proyectos, tareas, planos, honorarios, reuniones y vencimientos (con ejemplos)</span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onCreate('programacion')} className="cursor-pointer items-start gap-2 py-2">
          <span className="text-base leading-5">💻</span>
          <span>
            <span className="block text-sm">Plantilla: Desarrollo de software</span>
            <span className="block text-xs text-muted-foreground">Tareas, bugs, sprints, reuniones y documentación de una app (con ejemplos)</span>
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}