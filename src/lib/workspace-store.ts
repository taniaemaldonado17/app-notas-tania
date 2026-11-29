'use client'

import { create } from 'zustand'

/** Focus target meaning "the page's meetings section" (created if missing). */
export const REUNIONES_TARGET = '__reuniones__'

/** A part of a page to scroll to after opening it from the sidebar. */
export type PageFocus = {
  pageId: string
  /** A database (databases pages) or a column (boards). */
  targetId: string
  /** Database view to show. */
  viewId?: string
  /** Changes on every request, so the same target can be focused twice. */
  nonce: number
}

type WorkspaceUIState = {
  pageFocus: PageFocus | null
  focusInPage: (f: Omit<PageFocus, 'nonce'>) => void
  clearPageFocus: () => void
  /** Bumped when a page's databases or columns change from a shortcut. */
  sectionsVersion: number
  bumpSections: () => void

  /** Card currently open in the side panel (or null). */
  selectedCardId: string | null
  /** Open the side panel for a given card. */
  openCard: (cardId: string) => void
  /** Close the side panel. */
  closeCard: () => void

  /** Live search query for client-side card filtering. */
  searchQuery: string
  setSearchQuery: (q: string) => void

  /** Whether the column context menu is open (only one at a time). */
  openColumnMenuId: string | null
  setOpenColumnMenu: (id: string | null) => void

  /** Left navigation sidebar. */
  sidebarOpen: boolean
  setSidebarOpen: (open: boolean) => void

  /** Global search dialog (Ctrl+K). */
  searchDialogOpen: boolean
  setSearchDialogOpen: (open: boolean) => void

  /** Database row open in the side panel (or null). */
  selectedRowId: string | null
  openRow: (rowId: string) => void
  closeRow: () => void

  /** Bumped whenever a card's favourite flag changes, so the sidebar reloads. */
  favoritesVersion: number
  bumpFavorites: () => void

  /** Budget (cómputo y presupuesto) open full screen over a databases page. */
  openPresupuestoId: string | null
  openPresupuesto: (id: string) => void
  closePresupuesto: () => void
}

export const useWorkspace = create<WorkspaceUIState>((set) => ({
  pageFocus: null,
  focusInPage: (f) => set({ pageFocus: { ...f, nonce: Date.now() } }),
  clearPageFocus: () => set({ pageFocus: null }),
  sectionsVersion: 0,
  bumpSections: () => set((s) => ({ sectionsVersion: s.sectionsVersion + 1 })),

  selectedCardId: null,
  openCard: (cardId) => set({ selectedCardId: cardId }),
  closeCard: () => set({ selectedCardId: null }),

  searchQuery: '',
  setSearchQuery: (q) => set({ searchQuery: q }),

  openColumnMenuId: null,
  setOpenColumnMenu: (id) => set({ openColumnMenuId: id }),

  sidebarOpen: false,
  setSidebarOpen: (open) => set({ sidebarOpen: open }),

  searchDialogOpen: false,
  setSearchDialogOpen: (open) => set({ searchDialogOpen: open }),

  selectedRowId: null,
  openRow: (rowId) => set({ selectedRowId: rowId }),
  closeRow: () => set({ selectedRowId: null }),

  favoritesVersion: 0,
  bumpFavorites: () => set((s) => ({ favoritesVersion: s.favoritesVersion + 1 })),

  openPresupuestoId: null,
  openPresupuesto: (id) => set({ openPresupuestoId: id }),
  closePresupuesto: () => set({ openPresupuestoId: null }),
}))
