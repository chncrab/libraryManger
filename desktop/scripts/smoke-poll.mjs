import assert from "node:assert/strict";
import { test } from "node:test";
import schedule from "../dist-electron/electron/pollSchedule.js";

const { makePollSchedule, nasPollInterval } = schedule;

test("NAS switches between idle, foreground and busy intervals", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 });
  let foreground = false;
  let busy = false;
  let calls = 0;
  const poll = makePollSchedule(async () => { calls++; return true; }, () => nasPollInterval(busy, foreground));
  const tick = async (ms) => {
    t.mock.timers.tick(ms);
    await Promise.resolve();
  };
  try {
    await tick(59_999);
    assert.equal(calls, 0);
    await tick(1);
    assert.equal(calls, 1);

    foreground = true;
    await poll.trigger();
    assert.equal(calls, 2);
    await tick(14_999);
    assert.equal(calls, 2);
    await tick(1);
    assert.equal(calls, 3);

    busy = true;
    foreground = false;
    poll.reschedule();
    await tick(2_999);
    assert.equal(calls, 3);
    await tick(1);
    assert.equal(calls, 4);
  } finally { poll.stop(); }
});

test("NAS coalesces refreshes, applies jittered retry deadlines and stops on logout", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 });
  let complete;
  let calls = 0;
  const poll = makePollSchedule(() => {
    calls++;
    return new Promise((done) => { complete = done; });
  }, () => 15_000, () => 0.75);
  const first = poll.trigger();
  assert.equal(poll.trigger(), first);
  assert.equal(calls, 1);
  complete(false);
  await first;
  poll.reschedule();
  t.mock.timers.tick(5_374);
  assert.equal(calls, 1);
  t.mock.timers.tick(1);
  assert.equal(calls, 2);
  const retry = poll.trigger();
  complete(false);
  await retry;
  t.mock.timers.tick(10_749);
  assert.equal(calls, 2);
  t.mock.timers.tick(1);
  assert.equal(calls, 3);
  const inFlight = poll.trigger();
  poll.stop();
  complete(true);
  await inFlight;
  t.mock.timers.tick(120_000);
  assert.equal(calls, 3);
});

test("three foreground clients send twelve idle polls per minute", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 });
  let calls = 0;
  const clients = Array.from({ length: 3 }, () =>
    makePollSchedule(async () => { calls++; return true; }, () => nasPollInterval(false, true)));
  try {
    for (let second = 0; second < 60; second++) {
      t.mock.timers.tick(1_000);
      await Promise.resolve();
    }
    assert.equal(calls, 12);
  } finally { clients.forEach((client) => client.stop()); }
});
