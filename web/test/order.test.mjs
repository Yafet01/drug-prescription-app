// node --test web/test/order.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { plan, when } from "../src/order.ts";

const forecast = [100, 100, 200, 100, 100, 100];
const buffer = [10, 15, 20, 25, 30, 35];

test("order covers the delivery wait, the months wanted and the margin", () => {
  assert.deepEqual(plan(50, forecast, buffer, 0, 1), { expected: 100, margin: 10, order: 60, runsOut: 0.5 });
  const half = plan(0, forecast, buffer, 26 / 12, 1); // half a month of delivery on top of one month
  assert.equal(half.expected, 150);
  assert.equal(half.margin, 12.5);
  assert.equal(half.order, 163);
  assert.equal(half.runsOut, 0);
});

test("enough stock orders nothing and says when it will run out", () => {
  assert.equal(plan(1000, forecast, buffer, 4, 2).order, 0);
  assert.equal(plan(1000, forecast, buffer, 4, 2).runsOut, null);
  assert.equal(plan(300, forecast, buffer, 0, 1).runsOut, 2.5);
});

test("never plans past the forecast", () => {
  assert.equal(plan(0, forecast, buffer, 13, 6).expected, 700);
  assert.equal(plan(0, forecast, buffer, 13, 6).margin, 35);
  assert.equal(plan(5, [0, 0], [0, 0], 0, 1).runsOut, null);
  assert.equal(plan(0, [0, 9], [0, 0], 0, 1).runsOut, 0);
});

test("run-out point as a month and part of it", () => {
  assert.deepEqual(when(0.1, 6), [0, "early"]);
  assert.deepEqual(when(2.5, 6), [2, "mid"]);
  assert.deepEqual(when(6, 6), [5, "late"]);
});
