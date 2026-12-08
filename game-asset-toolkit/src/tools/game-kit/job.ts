/**
 * The message protocol between a tool page and its worker. One worker runs
 * one job and is then terminated, so cancelling is always a terminate.
 */
export interface JobProgress { value: number; label: string }

export type JobReply<Result> =
  | { kind: "progress"; progress: JobProgress }
  | { kind: "result"; result: Result }
  | { kind: "error"; message: string };

type Scope = { onmessage: ((event: MessageEvent) => void) | null; postMessage: (message: unknown, transfer?: Transferable[]) => void };

/**
 * Run inside a worker: answer each request with progress, then one result
 * or one error. `transfer` lists buffers to move instead of copy.
 */
export function serveJob<Request, Result>(handler: (request: Request, progress: (value: number, label: string) => void) => Promise<{ result: Result; transfer?: Transferable[] }>, fallback: string) {
  const scope = self as unknown as Scope;
  scope.onmessage = async (event: MessageEvent<Request>) => {
    const progress = (value: number, label: string) => scope.postMessage({ kind: "progress", progress: { value: Math.max(0, Math.min(1, value)), label } } satisfies JobReply<Result>);
    try {
      const { result, transfer } = await handler(event.data, progress);
      scope.postMessage({ kind: "result", result } satisfies JobReply<Result>, transfer ?? []);
    } catch (error) {
      scope.postMessage({ kind: "error", message: error instanceof Error && error.message ? error.message : fallback } satisfies JobReply<Result>);
    }
  };
}
