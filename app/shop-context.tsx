'use client'

import { createContext, useContext, type ReactNode } from 'react'
import type { Draft } from '@/lib/transcription-checkout'
import type { Piece } from '@/lib/catalog'
import type { Upload, Recording, Store } from '@/lib/library'

export const levels = ['All levels', 'Beginner', 'Intermediate', 'Advanced']
export type Dialog = 'account' | Upload

type Shop = {
  player: ReturnType<typeof import('./player').usePlayer>
  favorite: (piece: Piece) => ReactNode
  signInToBuy: (piece: Piece) => void
  ready: boolean
  libraryUnavailable: boolean
  transcription: ReactNode
  converterDraft?: Draft
  transcribeMP3: (file: File, reference: string) => void
  generate: (item: Upload, pcm?: ArrayBuffer) => Promise<void>
  open: (dialog: Dialog) => void
  card: (piece: Piece) => ReactNode
  store: Store
  accountStatus: 'loading' | 'unavailable' | null
  uploads: Recording[]
  favorites: string[]
  saveCopy: (item: Upload) => void
  recordingControls: (item: Upload) => {
    edit: (item: Upload) => void
    onDelete: (item: Upload) => void
    syncing: boolean
    retry?: () => void
  }
  syncing: string[]
  failed: Record<string, unknown>
  level: string
  setLevel: (level: string) => void
  sort: string
  setSort: (sort: string) => void
  clear: () => void
}

export const ShopContext = createContext<Shop | null>(null)
export function useShop() {
  const shop = useContext(ShopContext)
  if (!shop) throw new Error('Missing storefront layout')
  return shop
}
