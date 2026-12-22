import { Recorder } from '../sim/recording'

// The keys of the current qualifying run, sent with its best lap so the server
// can drive it again (api/_check.ts).

let recorder = new Recorder()

export const runRecording = {
  /** A qualifying run is starting from the pit box. */
  start: () => void (recorder = new Recorder()),
  add: (keys: number) => recorder.add(keys),
  read: () => recorder.read(),
}
