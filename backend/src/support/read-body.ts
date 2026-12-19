import type { Request } from 'express';

type MaybeRawRequest = Request & { rawBody?: Buffer };

/** Hard cap beyond `limit` before forcefully destroying a runaway chunked upload stream. */
const DRAIN_GRACE_BYTES = 2 * 1024 * 1024;

/**
 * Reads a raw request body into memory, giving up as soon as it passes
 * `limit` bytes. Returns null when it is too large, and never hangs when a
 * global body parser (e.g. `application/json`) has already consumed the stream.
 */
export function readLimited(request: Request, limit: number): Promise<Buffer | null> {
  const rawReq = request as MaybeRawRequest;
  const declared = Number(request.headers['content-length']);
  if (Number.isFinite(declared) && declared > limit) {
    if (!request.readableEnded) {
      let drained = 0;
      const onDrainData = (chunk: Buffer) => {
        drained += chunk.length;
        if (drained > limit + DRAIN_GRACE_BYTES) {
          request.off('data', onDrainData);
          request.destroy();
        }
      };
      request.on('data', onDrainData);
      request.once('close', () => request.off('data', onDrainData));
      request.resume();
    }
    return Promise.resolve(null);
  }

  // Global body parsers (e.g. Express json parser with rawBody: true) consume the stream before controllers run.
  if (request.readableEnded || request.complete) {
    if (Buffer.isBuffer(rawReq.rawBody)) {
      return Promise.resolve(rawReq.rawBody.length > limit ? null : rawReq.rawBody);
    }
    return Promise.resolve(Buffer.alloc(0));
  }

  return new Promise((resolvePromise, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;

    const finish = (outcome: Buffer | null, err?: Error) => {
      if (settled) return;
      settled = true;
      request.off('end', onEnd);
      request.off('error', onError);
      request.off('aborted', onAborted);
      request.off('close', onClose);
      if (err) reject(err);
      else resolvePromise(outcome);
    };

    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (settled) {
        if (size > limit + DRAIN_GRACE_BYTES) {
          request.off('data', onData);
          request.destroy();
        }
        return;
      }
      if (size > limit) {
        chunks.length = 0;
        if (size > limit + DRAIN_GRACE_BYTES) {
          request.off('data', onData);
          request.destroy();
        }
        finish(null);
        return;
      }
      chunks.push(chunk);
    };

    const onEnd = () => {
      request.off('data', onData);
      finish(Buffer.concat(chunks));
    };

    const onError = (err: Error) => {
      request.off('data', onData);
      finish(null, err);
    };

    const onAborted = () => {
      request.off('data', onData);
      finish(null, new Error('Request aborted'));
    };

    const onClose = () => {
      request.off('data', onData);
      if (!settled) finish(Buffer.alloc(0));
    };

    request.on('data', onData);
    request.on('end', onEnd);
    request.on('error', onError);
    request.on('aborted', onAborted);
    request.on('close', onClose);
  });
}
