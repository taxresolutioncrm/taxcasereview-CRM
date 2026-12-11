// Captures the handler the edge function registers with serve(), so the test can call it directly.
export function serve(h: (req: Request) => Promise<Response> | Response) { (globalThis as any).__handler = h }
