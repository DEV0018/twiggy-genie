import type { Request, Response } from "express";

export function openSse(req: Request, res: Response) {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  const closers: (() => void)[] = [];
  // Comments keep proxies from closing a quiet stream.
  const ping = setInterval(() => res.write(": ping\n\n"), 20_000);
  let closed = false;
  res.on("close", () => { closed = true; clearInterval(ping); closers.forEach((f) => f()); });
  return {
    send: (event: string, data: unknown) => { if (!closed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); },
    onClose: (fn: () => void) => { if (closed) fn(); else closers.push(fn); },
    end: () => res.end(),
    get closed() { return closed; },
  };
}
