// Types for the Workers runtime module used by the background Workflow (wrangler bundles it as a built-in).
declare module 'cloudflare:workers' {
  export type WorkflowEvent<P> = { payload: P; timestamp: Date; instanceId: string };
  export type WorkflowStepConfig = { retries?: { limit: number; delay: string | number; backoff?: 'constant' | 'linear' | 'exponential' }; timeout?: string | number };
  export interface WorkflowStep {
    do<T>(name: string, callback: () => Promise<T>): Promise<T>;
    do<T>(name: string, config: WorkflowStepConfig, callback: () => Promise<T>): Promise<T>;
    sleep(name: string, duration: string | number): Promise<void>;
  }
  export abstract class WorkflowEntrypoint<Env = unknown, P = unknown> {
    env: Env;
    ctx: unknown;
    constructor(ctx: unknown, env: Env);
    abstract run(event: WorkflowEvent<P>, step: WorkflowStep): Promise<unknown>;
  }
}
