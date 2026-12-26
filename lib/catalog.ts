export type Piece = {
  id: string
  title: string
  composer: string
  level: 'Beginner' | 'Intermediate' | 'Advanced'
  price: number // USD for the digital bundle
  freePdf?: boolean
  key: string
  duration: string
  pages: number
  freeLetterPdf?: string
  preview?: { kind: 'Recording' | 'Preview'; credit: string }
}

export const catalog: Piece[] = [
  {
    id: 'clair-de-lune',
    preview: { kind: 'Recording', credit: '30-second excerpt' },
    title: 'Clair de Lune',
    composer: 'Claude Debussy',
    level: 'Advanced',
    freePdf: true,
    price: 4.99,
    key: 'D♭ major',
    duration: '5:23',
    pages: 4,
    freeLetterPdf: '/sheet-music/clair-de-lune-letter.pdf',
  },
  {
    id: 'fur-elise',
    preview: { kind: 'Recording', credit: 'V Gao' },
    title: 'Für Elise',
    composer: 'Ludwig van Beethoven',
    level: 'Intermediate',
    freePdf: true,
    price: 3.99,
    key: 'A minor',
    duration: '2:11',
    pages: 3,
    freeLetterPdf: '/sheet-music/fur-elise-letter.pdf',
  },
  {
    id: 'gymnopedie',
    preview: { kind: 'Recording', credit: 'Teknopazzo' },
    title: 'Gymnopédie No. 1',
    composer: 'Erik Satie',
    level: 'Beginner',
    freePdf: true,
    price: 2.99,
    key: 'D major',
    duration: '2:21',
    pages: 2,
  },
  {
    id: 'prelude-in-e-minor',
    title: 'Prelude in E Minor',
    composer: 'Frédéric Chopin',
    level: 'Intermediate',
    freePdf: true,
    price: 2.99,
    key: 'E minor',
    duration: '1:51',
    pages: 1,
  },
  {
    id: 'the-entertainer',
    title: 'The Entertainer',
    composer: 'Scott Joplin',
    level: 'Advanced',
    freePdf: true,
    price: 4.99,
    key: 'C major',
    duration: '4:13',
    pages: 4,
  },
  {
    id: 'prelude-in-c-major',
    preview: { kind: 'Recording', credit: 'Kimiko Ishizaka' },
    title: 'Prelude in C Major',
    composer: 'Johann Sebastian Bach',
    level: 'Beginner',
    freePdf: true,
    price: 0,
    key: 'C major',
    duration: '2:20',
    pages: 2,
  },
  {
    id: 'waltz-in-b-minor',
    title: 'Waltz in B Minor',
    composer: 'Frédéric Chopin',
    level: 'Intermediate',
    freePdf: true,
    price: 3.99,
    key: 'B minor',
    duration: '2:52',
    pages: 4,
  },
  {
    id: 'maple-leaf-rag',
    title: 'Maple Leaf Rag',
    composer: 'Scott Joplin',
    level: 'Advanced',
    freePdf: true,
    price: 4.99,
    key: 'A♭ major',
    duration: '2:24',
    pages: 4,
  },
]
