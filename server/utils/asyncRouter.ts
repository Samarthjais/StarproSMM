import type { Request, Response, NextFunction, RequestHandler, Router } from 'express';

const WRAPPED = Symbol('asyncWrapped');

interface LayerLike {
  handle?: ((...args: unknown[]) => unknown) & { [WRAPPED]?: boolean };
  route?: {
    stack?: LayerLike[];
  };
}

function wrapHandler(fn: RequestHandler & { [WRAPPED]?: boolean }): RequestHandler {
  if (fn[WRAPPED] || fn.length === 4) {
    return fn;
  }
  const wrapped: RequestHandler & { [WRAPPED]?: boolean } = (
    req: Request,
    res: Response,
    next: NextFunction
  ) => {
    try {
      const result = fn(req, res, next) as unknown;
      if (result && typeof (result as Promise<unknown>).catch === 'function') {
        (result as Promise<unknown>).catch(next);
      }
    } catch (err) {
      next(err);
    }
  };
  wrapped[WRAPPED] = true;
  return wrapped;
}

/**
 * Wraps every route and middleware handler on an Express 4 Router so rejected
 * async promises always forward cleanly to Express's centralized error handler
 * instead of triggering unhandled rejections in serverless environments.
 */
export function wrapAsyncRouter(router: Router): Router {
  const stack = (router as unknown as { stack?: LayerLike[] }).stack;
  if (!Array.isArray(stack)) return router;

  for (const layer of stack) {
    if (layer.route && Array.isArray(layer.route.stack)) {
      for (const routeLayer of layer.route.stack) {
        if (typeof routeLayer.handle === 'function') {
          routeLayer.handle = wrapHandler(routeLayer.handle as RequestHandler & { [WRAPPED]?: boolean }) as LayerLike['handle'];
        }
      }
    } else if (typeof layer.handle === 'function') {
      layer.handle = wrapHandler(layer.handle as RequestHandler & { [WRAPPED]?: boolean }) as LayerLike['handle'];
    }
  }
  return router;
}
