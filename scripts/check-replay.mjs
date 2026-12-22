// Drives recorded runs again on every circuit and checks they give exactly the lap they gave when
// they were recorded (scripts/replays.json).
//
//   npm run test:replay
//
// If this fails, the car or a circuit no longer behaves as it did, so laps set before the change
// can't be compared with new ones. When that's on purpose, give the circuits new ids (circuits.ts
// and api/_rules.ts) and record new runs with: npm run test:replay -- --update

import { readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'vite'

const file = new URL('./replays.json', import.meta.url)
const runs = JSON.parse(readFileSync(file, 'utf8'))
const update = process.argv.includes('--update')
const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] } })
let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '✔' : '✖'} ${name} ${detail}`)
  if (!ok) failed++
}

try {
  const { default: rapier } = await server.ssrLoadModule('@dimforge/rapier3d-compat')
  await rapier.init()
  const { replayRun } = await server.ssrLoadModule('/src/game/sim/replay.ts')
  const { readRecording, Recorder } = await server.ssrLoadModule('/src/game/sim/recording.ts')
  const { driveAgain } = await server.ssrLoadModule('/api/_check.ts')

  for (const run of runs) {
    const keys = readRecording(run.keys)
    const began = performance.now()
    const { laps, finished } = replayRun(rapier, run.track, keys)
    const took = Math.round(performance.now() - began)
    if (update) run.laps = laps
    check(`${run.track} gives the same laps`, finished && JSON.stringify(laps) === JSON.stringify(run.laps), `${laps.map((l) => l.timeMs).join(' ')} (${took} ms)`)

    const recorder = new Recorder()
    keys.forEach((k) => recorder.add(k))
    check(`${run.track} records as the same text`, recorder.read() === run.keys)

    const best = run.laps.reduce((a, b) => (b.timeMs < a.timeMs ? b : a))
    const lap = { track: run.track, ...best }
    const status = async (changes, recording) => (await driveAgain({ ...lap, ...changes }, recording)).status
    check(`${run.track} true lap matches`, (await status({}, run.keys)) === 'match')
    check(`${run.track} lap 1 ms faster is caught`, (await status({ timeMs: best.timeMs - 1 }, run.keys)) === 'different')
    const half = new Recorder()
    keys.slice(0, keys.length / 2).forEach((k) => half.add(k))
    check(`${run.track} half a run is caught`, (await status({}, half.read())) === 'unfinished')
  }
  for (const bad of ['', '12', 'B1!', 'g5', 'B99999F99999', 5, {}]) check(`not a recording: ${JSON.stringify(bad)}`, readRecording(bad) === null)
  if (update) writeFileSync(file, `${JSON.stringify(runs, null, 2)}\n`)
} finally {
  await server.close()
}
if (failed) {
  console.error(`\n${failed} failed.`)
  process.exitCode = 1
}
