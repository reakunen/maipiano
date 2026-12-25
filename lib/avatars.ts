// Stable profile IDs in row order on the Cat Orchestra sprite sheet.
export const avatarIds = [
  'keyboard',
  'headphones',
  'conductor',
  'violin',
  'grand-piano',
  'singer',
  'guitar',
  'sheet-music',
  'drum',
] as const
export type AvatarId = (typeof avatarIds)[number]

export const avatarNames: Record<AvatarId, string> = {
  keyboard: 'Tabby at the keyboard',
  headphones: 'Black cat with headphones',
  conductor: 'White cat conducting',
  violin: 'Gray violinist',
  'grand-piano': 'Tuxedo cat at the grand piano',
  singer: 'Calico singer',
  guitar: 'Siamese guitarist',
  'sheet-music': 'White cat reading sheet music',
  drum: 'Ginger drummer',
}
