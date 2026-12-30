export const feedbackTopics = [
  'Melody',
  'Right hand',
  'Left hand',
  'Hand balance',
  'Rhythm',
  'Difficulty',
  'Notation',
] as const
export type Feedback = {
  stars: number
  topics: (typeof feedbackTopics)[number][]
  comment: string
  allowTraining: boolean
}
export type Rating = { revision: string; feedback?: Feedback }
