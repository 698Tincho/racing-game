// A qualifying run, written down as the keys held at each simulation step (SIM_DT). With the
// same driving code that's enough to drive the whole run again (replay.ts), and it's small.
//
// As text: a letter for the keys held, then for how many steps (left out when it's one).
// "B120F30A" is 120 steps of throttle, 30 of throttle and left, then one of nothing.

export const FORWARD = 1
export const BACK = 2
export const LEFT = 4
export const RIGHT = 8
export const RESET = 16

/** One letter per combination of the five keys. */
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef'

/** The longest run that's recorded: 15 minutes at 60 steps a second. A normal one is about 4. */
export const MAX_STEPS = 15 * 60 * 60
/** Room for a run that changes keys at nearly every step. */
export const MAX_RECORDING_CHARS = 40_000

/** Writes a run down as it's driven. */
export class Recorder {
  private text = ''
  private last = -1
  private count = 0
  private steps = 0

  add(keys: number) {
    this.steps++
    if (keys === this.last) {
      this.count++
      return
    }
    this.flush()
    this.last = keys
    this.count = 1
  }

  private flush() {
    if (this.count > 0) this.text += LETTERS[this.last] + (this.count > 1 ? this.count : '')
    this.count = 0
  }

  /** The run so far, or null if it's too long to send. */
  read(): string | null {
    this.flush()
    this.last = -1
    return this.steps > MAX_STEPS || this.text.length > MAX_RECORDING_CHARS ? null : this.text
  }
}

/** The keys at each step, or null if `text` isn't a recording. */
export function readRecording(text: unknown): Uint8Array | null {
  if (typeof text !== 'string' || text.length > MAX_RECORDING_CHARS || !/^(?:[A-Za-f]\d{0,5})+$/.test(text)) return null
  const runs = [...text.matchAll(/([A-Za-f])(\d*)/g)].map(([, letter, count]) => ({ keys: LETTERS.indexOf(letter), count: count ? Number(count) : 1 }))
  const total = runs.reduce((sum, r) => sum + r.count, 0)
  if (total > MAX_STEPS) return null
  const steps = new Uint8Array(total)
  let at = 0
  for (const { keys, count } of runs) {
    steps.fill(keys, at, at + count)
    at += count
  }
  return steps
}
