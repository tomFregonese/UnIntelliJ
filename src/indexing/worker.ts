/** Entry point of the indexing worker thread: the engine, driven by messages. */

import { parentPort, workerData } from 'node:worker_threads';
import { IndexEngine } from './engine';
import type { FromWorker, Request, ToWorker, WorkerData } from './protocol';

const port = parentPort!;
const post = (message: FromWorker) => port.postMessage(message);
const engine = new IndexEngine((workerData as WorkerData).storageDir, {
  progress: (progress) => post({ type: 'progress', progress }),
  changed: () => post({ type: 'changed' }),
  log: (level, message) => post({ type: 'log', level, message }),
});

async function answer(request: Request): Promise<unknown> {
  switch (request.kind) {
    case 'files':
      return engine.queryFiles(request.query, request.limit);
    case 'symbols':
      return engine.querySymbols(request.pattern, request.classesOnly, request.limit);
    case 'covered':
      return engine.covered(request.paths);
    case 'status':
      return engine.status();
    case 'invalidate':
      return engine.invalidate();
    case 'flush':
      return engine.flush();
  }
}

port.on('message', (message: ToWorker) => {
  switch (message.type) {
    case 'configure':
      engine.configure(message.config);
      break;
    case 'events':
      engine.notify(message.events);
      break;
    case 'rescan':
      engine.rescan();
      break;
    case 'request':
      answer(message.request).then(
        (result) => post({ type: 'response', id: message.id, result }),
        (error: unknown) => post({ type: 'response', id: message.id, error: String(error) }),
      );
      break;
  }
});
