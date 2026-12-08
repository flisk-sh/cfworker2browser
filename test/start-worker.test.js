import { expect, test } from 'bun:test';
import { startWorker } from '../src/index.js';

test('failed startup terminates the worker before rejecting', async () => {
  let thread;
  let terminated = false;
  class TrackingWorker extends Worker {
    constructor(...args) {
      super(...args);
      thread = this;
    }
    terminate() {
      terminated = true;
      return super.terminate();
    }
  }

  try {
    await expect(startWorker({ code: 'export const example = 1', WorkerClass: TrackingWorker }))
      .rejects.toThrow('export default');
    expect(terminated).toBe(true);
  } finally {
    if (!terminated) thread?.terminate();
  }
});

test('a persistent worker stops only after the final snapshot and refuses new requests while stopping', async () => {
  let thread;
  class TrackingWorker {
    constructor() {
      thread = this;
      this.flushes = 0;
    }
    postMessage(message) {
      if (message.type === 'start') queueMicrotask(() => this.reply(message.id, { name: 'test', crons: [] }));
      else if (message.type === 'flush') {
        this.flushId = message.id;
        this.flushes++;
      }
    }
    reply(id, result) { this.onmessage({ data: { id, ok: true, result } }); }
    terminate() { this.terminated = true; }
  }
  const worker = await startWorker({ code: '', persist: 'test', WorkerClass: TrackingWorker });
  const firstStop = worker.stop();
  const secondStop = worker.stop();
  try {
    expect(thread.terminated).toBeUndefined();
    expect(thread.flushId).toBeGreaterThan(0);
    expect(thread.flushes).toBe(1);
    await expect(worker.fetch('https://worker.local/')).rejects.toThrow('stopped');
    thread.reply(thread.flushId);
    await Promise.all([firstStop, secondStop]);
    expect(thread.terminated).toBe(true);
  } finally {
    if (!thread.terminated) {
      thread.reply(thread.flushId);
      await firstStop;
    }
  }
});

test('the worker terminates and reports a failed final save', async () => {
  let terminated = false;
  class FailingSaveWorker {
    postMessage({ id, type }) {
      queueMicrotask(() => this.onmessage({ data: type === 'start'
        ? { id, ok: true, result: { name: 'test', crons: [] } }
        : { id, ok: false, error: 'IndexedDB write failed' }
      }));
    }
    terminate() { terminated = true; }
  }
  const worker = await startWorker({ code: '', persist: 'test', WorkerClass: FailingSaveWorker });
  await expect(worker.stop()).rejects.toThrow('IndexedDB write failed');
  expect(terminated).toBe(true);
});
