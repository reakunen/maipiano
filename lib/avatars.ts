// Fixed row order on the first sheet, also used by accounts that predate avatars.
export const originalAvatarIds = [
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
export const avatarIds = [...originalAvatarIds, 'triangle', 'trumpet', 'harp', 'accordion'] as const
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
  triangle: 'Black cat playing the triangle',
  trumpet: 'Orange tabby playing the trumpet',
  harp: 'White cat playing the harp',
  accordion: 'Brown tabby playing the accordion',
}
