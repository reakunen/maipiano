import { z } from 'zod'
import { recordingTypes, playingLevels, pianoStyles, scoreLayouts } from './score'

export const chordSymbols = z
  .array(
    z.object({
      bar: z.int().min(0).max(1800),
      root: z.int().min(0).max(11),
      kind: z.enum(['major', 'minor']),
    }),
  )
  .max(1800)
  .optional()

const note = z.object({
  pitch: z.number().int().min(0).max(127),
  start: z.number().min(0).max(1800),
  duration: z.number().positive().max(1800),
  velocity: z.number().min(0).max(1),
  staff: z.union([z.literal(1), z.literal(2)]).optional(),
})
export const scoreSchema = z
  .object({
    title: z.string().trim().min(1).max(100),
    recordingType: z.enum(recordingTypes).optional(),
    level: z.enum(playingLevels).optional(),
    adaptive: z.literal(true).optional(),
    style: z.enum(pianoStyles).optional(),
    layout: z.enum(scoreLayouts).optional(),
    pickup: z.boolean().optional(),
    composer: z.string().max(100),
    beats: z.number().int().min(2).max(12),
    denominator: z.union([z.literal(4), z.literal(8)]).optional(),
    fifths: z.number().int().min(-7).max(7).optional(),
    bpm: z.number().min(25).max(350),
    chords: chordSymbols,
    notes: z.array(note).min(1).max(24000),
  })
  .refine((s) => s.notes.every((n) => ((n.start + n.duration) * 60) / s.bpm <= 310))
