// Sine, cosine and friends that give the same answer, to the last bit, in every browser and on
// the server. JavaScript lets each engine round its own Math.sin, Math.exp, Math.hypot... its own
// way, and one different last digit can grow into a different lap. These use only + - * / and
// Math.sqrt, which are exact everywhere. The formulas are fdlibm's (Sun Microsystems, freely
// usable), so they agree with Math's to about the last digit.
//
// Anything that decides where the car goes, or the shape of the track, must use these.

/** The part of a whole number of quarter turns, split in two to keep its precision. */
const QUARTER_HI = 1.57079632673412561417
const QUARTER_LO = 6.07710050650619224932e-11
const PER_QUARTER = 2 / Math.PI

/** Sine for |x| up to an eighth of a turn. */
const sinSmall = (x: number) => {
  const z = x * x
  const r = 8.33333333332248946124e-3 + z * (-1.98412698298579493134e-4 + z * (2.75573137070700676789e-6 + z * (-2.50507602534068634195e-8 + z * 1.58969099521155010221e-10)))
  return x + z * x * (-1.66666666666666324348e-1 + z * r)
}
/** Cosine for |x| up to an eighth of a turn. */
const cosSmall = (x: number) => {
  const z = x * x
  const r = z * (4.16666666666666019037e-2 + z * (-1.38888888888741095749e-3 + z * (2.48015872894767294178e-5 + z * (-2.75573143513906633035e-7 + z * (2.08757232129817482790e-9 + z * -1.13596475577881948265e-11)))))
  const half = 0.5 * z
  const w = 1 - half
  return w + (1 - w - half + z * r)
}

/** sin(x + quarters · 90°), for the angles a car can reach (thousands of turns). */
function turned(x: number, quarters: number) {
  const n = Math.round(x * PER_QUARTER)
  const y = x - n * QUARTER_HI - n * QUARTER_LO
  const q = (((n + quarters) % 4) + 4) % 4
  if (q === 0) return sinSmall(y)
  if (q === 1) return cosSmall(y)
  return q === 2 ? -sinSmall(y) : -cosSmall(y)
}
export const sin = (x: number) => turned(x, 0)
export const cos = (x: number) => turned(x, 1)

/** e to the x, for x ≤ 0 (decay), which is all the driving needs. */
export function decay(x: number) {
  if (x < -700) return 0
  const k = Math.round(x * 1.4426950408889634)
  const hi = x - k * 6.93147180369123816490e-1
  const lo = k * 1.90821492927058770002e-10
  const r = hi - lo
  const t = r * r
  const c = r - t * (1.66666666666666019037e-1 + t * (-2.77777777770155933842e-3 + t * (6.61375632143793436117e-5 + t * (-1.65339022054652515390e-6 + t * 4.13813679705723846039e-8))))
  let y = 1 - (lo - (r * c) / (2 - c) - hi)
  for (let i = k; i < 0; i++) y *= 0.5
  return y
}

const ATAN_HI = [4.63647609000806093515e-1, 7.85398163397448278999e-1, 9.82793723247329054082e-1, 1.57079632679489655800]
const ATAN_LO = [2.26987774529616870924e-17, 3.06161699786838301793e-17, 1.39033110312309984516e-17, 6.12323399573676603587e-17]

/** Arctangent for x ≥ 0. */
function atan(x: number) {
  let id = -1
  if (x >= 2.4375) {
    id = 3
    x = -1 / x
  } else if (x >= 1.1875) {
    id = 2
    x = (x - 1.5) / (1 + 1.5 * x)
  } else if (x >= 0.6875) {
    id = 1
    x = (x - 1) / (x + 1)
  } else if (x >= 0.4375) {
    id = 0
    x = (2 * x - 1) / (2 + x)
  }
  const z = x * x
  const w = z * z
  const s1 = z * (3.33333333333329318027e-1 + w * (1.42857142725034663711e-1 + w * (9.09088713343650656196e-2 + w * (6.66107313738753120669e-2 + w * (4.97687799461593236017e-2 + w * 1.62858201153657823623e-2)))))
  const s2 = w * (-1.99999999998764832476e-1 + w * (-1.11111104054623557880e-1 + w * (-7.69187620504482999495e-2 + w * (-5.83357013379057348645e-2 + w * -3.65315727442169155270e-2))))
  if (id < 0) return x - x * (s1 + s2)
  return ATAN_HI[id] - (x * (s1 + s2) - ATAN_LO[id] - x)
}

/** The angle of (x, y) from the x axis, -π to π. */
export function atan2(y: number, x: number) {
  if (y === 0) return x < 0 ? Math.PI : 0
  if (x === 0) return y > 0 ? Math.PI / 2 : -Math.PI / 2
  const a = atan(Math.abs(y / x))
  const angle = x > 0 ? a : Math.PI - a
  return y > 0 ? angle : -angle
}

export const hypot = (x: number, y: number) => Math.sqrt(x * x + y * y)

// Plain arithmetic, the same as three's MathUtils, here so the server doesn't need three.
export const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x))
export const lerp = (a: number, b: number, t: number) => (1 - t) * a + t * b
export function smoothstep(x: number, min: number, max: number) {
  if (x <= min) return 0
  if (x >= max) return 1
  const t = (x - min) / (max - min)
  return t * t * (3 - 2 * t)
}
/** Exponential smoothing that behaves the same at any step size. */
export const damp = (from: number, to: number, rate: number, dt: number) => lerp(from, to, 1 - decay(-rate * dt))
export const moveToward = (from: number, to: number, step: number) => (from < to ? Math.min(from + step, to) : Math.max(from - step, to))
