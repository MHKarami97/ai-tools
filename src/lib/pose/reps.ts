import type { PosePerson } from './movenet'

export type RepExercise = 'squat' | 'pushup' | 'curl' | 'jumping-jack'

/** Phase names describe the movement visually: bent/extended joints or closed/open limbs. */
export type RepPhase = 'ready' | 'bent' | 'extended' | 'open' | 'closed' | 'unknown'

export interface RepState {
  phase: RepPhase
  count: number
  /** True when every required joint was above the confidence threshold in the last frame. */
  ready: boolean
}

export interface RepCounter {
  update(person: PosePerson | null, threshold: number): RepState
  reset(): void
}

interface ExerciseConfig {
  /** Enter the bent state below this value; return to the extended state above it. */
  enterBent: number
  enterExtended: number
}

const EXERCISES: Readonly<Record<RepExercise, ExerciseConfig>> = {
  squat: { enterBent: 100, enterExtended: 165 },
  pushup: { enterBent: 95, enterExtended: 155 },
  curl: { enterBent: 60, enterExtended: 150 },
  // Jumping jacks measure the ankle spread instead of a joint angle.
  'jumping-jack': { enterBent: 0.65, enterExtended: 1.05 },
}

/** Frames that must agree before a phase change is accepted, which suppresses jitter. */
const STABLE_FRAMES = 3

const JOINTS: Readonly<Record<RepExercise, readonly (readonly [number, number, number])[]>> = {
  squat: [
    [11, 13, 15],
    [12, 14, 16],
  ],
  pushup: [
    [5, 7, 9],
    [6, 8, 10],
  ],
  curl: [
    [5, 7, 9],
    [6, 8, 10],
  ],
  // Ankles plus one hip provide the confidence check; the value itself is the ankle spread.
  'jumping-jack': [
    [15, 16, 11],
    [16, 15, 12],
  ],
}

function angleAt(a: PosePerson['keypoints'][number], b: PosePerson['keypoints'][number], c: PosePerson['keypoints'][number]): number {
  const abx = a.x - b.x
  const aby = a.y - b.y
  const cbx = c.x - b.x
  const cby = c.y - b.y
  const dot = abx * cbx + aby * cby
  const length = Math.hypot(abx, aby) * Math.hypot(cbx, cby)
  if (!length) return 180
  return (Math.acos(Math.max(-1, Math.min(1, dot / length))) * 180) / Math.PI
}

interface Measurement {
  /** Angle in degrees, or the ankle spread divided by the hip width for jumping jacks. */
  value: number
  score: number
}

function measure(person: PosePerson, exercise: RepExercise, threshold: number): Measurement | null {
  for (const [a, b, c] of JOINTS[exercise]) {
    const points = [person.keypoints[a], person.keypoints[b], person.keypoints[c]]
    if (points.some((item) => !item)) continue
    const score = Math.min(...points.map((item) => item.score))
    if (score < threshold) continue
    if (exercise === 'jumping-jack') {
      const hipWidth = Math.hypot(person.keypoints[11].x - person.keypoints[12].x, person.keypoints[11].y - person.keypoints[12].y)
      if (hipWidth < 1) continue
      const spread = Math.abs(person.keypoints[15].x - person.keypoints[16].x)
      return { value: spread / hipWidth, score }
    }
    return { value: angleAt(person.keypoints[a], person.keypoints[b], person.keypoints[c]), score }
  }
  return null
}

export function createRepCounter(exercise: RepExercise): RepCounter {
  const config = EXERCISES[exercise]
  const bentName: RepPhase = exercise === 'jumping-jack' ? 'closed' : 'bent'
  const extendedName: RepPhase = exercise === 'jumping-jack' ? 'open' : 'extended'
  // The athlete is assumed to start in the extended position; the first descent does not
  // count, so only a full bent → extended cycle adds a repetition.
  let phase: RepPhase = extendedName
  let count = 0
  let pendingFrames = 0
  let pendingPhase: RepPhase | null = null

  return {
    update(person, threshold) {
      const reading = person ? measure(person, exercise, threshold) : null
      if (!reading) {
        // Without reliable joints the phase is kept unchanged and no rep is counted, so a
        // missed detection can never inflate the counter.
        return { phase, count, ready: false }
      }

      let target: RepPhase | null = null
      if (phase === bentName && reading.value >= config.enterExtended) target = extendedName
      else if (phase === extendedName && reading.value <= config.enterBent) target = bentName

      if (target) {
        if (pendingPhase === target) pendingFrames++
        else {
          pendingPhase = target
          pendingFrames = 1
        }
        if (pendingFrames >= STABLE_FRAMES) {
          if (target === extendedName && phase === bentName) count++
          phase = target
          pendingPhase = null
          pendingFrames = 0
        }
      } else {
        pendingPhase = null
        pendingFrames = 0
      }

      return { phase, count, ready: true }
    },
    reset() {
      phase = extendedName
      count = 0
      pendingFrames = 0
      pendingPhase = null
    }
  }
}
