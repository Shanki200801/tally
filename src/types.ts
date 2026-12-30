export interface Stmt {
  bind(...args: unknown[]): Stmt;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}

export interface DB {
  prepare(sql: string): Stmt;
  batch(statements: Stmt[]): Promise<unknown>;
}

export interface Env {
  DB: DB;
  TALLY_TOKEN: string;
  TZ_OFFSET_MIN?: string;
  RETENTION_DAYS?: string;
  LIMITER?: { limit(o: { key: string }): Promise<{ success: boolean }> };
  ASSETS?: { fetch(req: Request): Promise<Response> };
}
