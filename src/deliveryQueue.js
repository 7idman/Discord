function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(error) {
  if (!error) return null;
  if (typeof error.retryAfter === "number" && error.retryAfter > 0) {
    return error.retryAfter > 100 ? error.retryAfter : error.retryAfter * 1000;
  }
  const msg = error instanceof Error ? error.message : String(error);
  const match = /retry[_ ]after[:\s]+([0-9.]+)/i.exec(msg);
  if (match) {
    const val = Number(match[1]);
    if (Number.isFinite(val) && val > 0) {
      return val > 100 ? val : val * 1000;
    }
  }
  if (error.httpStatus === 429 || error.status === 429 || /429|rate limit/i.test(msg)) {
    return 2_500;
  }
  return null;
}

export function createDeliveryQueue({
  minDelayMs = 800,
  maxDelayMs = 1_000,
  sleepFn = sleep,
} = {}) {
  let tail = Promise.resolve();
  let lastRunAt = 0;

  function enqueue(task) {
    const run = tail.then(async () => {
      if (lastRunAt > 0 && maxDelayMs > 0) {
        const span = Math.max(0, maxDelayMs - minDelayMs);
        const targetGap = minDelayMs + Math.floor(Math.random() * (span + 1));
        const elapsed = Date.now() - lastRunAt;
        if (elapsed < targetGap) {
          await sleepFn(targetGap - elapsed);
        }
      }

      try {
        return await task();
      } catch (error) {
        const retryMs = parseRetryAfterMs(error);
        if (retryMs !== null) {
          await sleepFn(Math.min(retryMs + 250, 15_000));
          return await task();
        }
        throw error;
      } finally {
        lastRunAt = Date.now();
      }
    });

    tail = run.catch(() => {});
    return run;
  }

  return Object.freeze({ enqueue });
}
