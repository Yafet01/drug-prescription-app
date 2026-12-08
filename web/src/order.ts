// How much to order, from a monthly forecast and its safety margin.
// No imports, so test/order.test.mjs can load it straight into Node.

const WEEKS_PER_MONTH = 52 / 12;
export const MAX_DELIVERY_WEEKS = 13;

/** Total over a span of months that need not be whole, e.g. 1.5 = all of the first and half of the second. */
const over = (monthly: number[], span: number) =>
  monthly.reduce((sum, v, i) => sum + v * Math.max(0, Math.min(1, span - i)), 0);

export type Order = {
  expected: number; // demand forecast until the order after this one would arrive
  margin: number; // safety stock on top of it
  order: number; // what to order now, never negative
  runsOut: number | null; // months from the start of the forecast until the shelf is empty; null = not within it
};

/** Which forecast month, and which part of it, a run-out point falls in. */
export function when(runsOut: number, months: number): [number, "early" | "mid" | "late"] {
  const i = Math.min(months - 1, Math.floor(runsOut));
  const part = runsOut - i;
  return [i, part < 1 / 3 ? "early" : part < 2 / 3 ? "mid" : "late"];
}

/**
 * `forecast` is per month from now, `buffer[k]` the margin for the first k+1 months.
 * The order must last through the delivery wait plus the months it is meant to cover.
 */
export function plan(stock: number, forecast: number[], buffer: number[], deliveryWeeks: number, coverMonths: number): Order {
  const span = Math.min(forecast.length, deliveryWeeks / WEEKS_PER_MONTH + coverMonths);
  const expected = over(forecast, span);
  const whole = Math.floor(span);
  const below = whole > 0 ? buffer[whole - 1] : 0;
  const above = buffer[Math.min(whole, buffer.length - 1)] ?? below;
  const margin = below + (above - below) * (span - whole);

  let left = stock, runsOut: number | null = stock <= 0 ? 0 : null;
  for (let i = 0; i < forecast.length && runsOut === null; i++) {
    if (forecast[i] > 0 && forecast[i] >= left) runsOut = i + left / forecast[i];
    left -= forecast[i];
  }
  return { expected, margin, order: Math.max(0, Math.ceil(expected + margin - stock - 1e-9)), runsOut };
}
