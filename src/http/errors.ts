import type { ErrorRequestHandler, RequestHandler } from 'express';

// Every error looks like { error: 'short message', details?: ... }.
export class HttpError extends Error {
  status: number;
  details?: unknown;
  reason?: string;
  headers?: Record<string, string>;
  constructor(status: number, message: string, details?: unknown, reason?: string, headers?: Record<string, string>) {
    super(message);
    this.status = status;
    this.details = details;
    this.reason = reason;
    this.headers = headers;
  }
}

export const notFound: RequestHandler = (_req, _res, next) => { next(new HttpError(404, 'Not found')); };

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof HttpError) {
    if (error.headers) res.set(error.headers);
    res.status(error.status).json({
      error: error.message,
      ...(error.reason === undefined ? {} : { reason: error.reason }),
      ...(error.details === undefined ? {} : { details: error.details }),
    });
    return;
  }
  // body-parser errors carry their own 4xx status; anything else is ours.
  const status = typeof error?.status === 'number' && error.status >= 400 && error.status < 500 ? error.status : 500;
  if (status === 500) console.error(error);
  res.status(status).json({ error: status === 500 ? 'Internal server error' : 'Invalid request' });
};
