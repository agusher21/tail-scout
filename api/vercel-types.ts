// Minimal Vercel request/response shapes (avoids the @vercel/node dep).
export interface VercelRequest {
  method?: string;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
  url?: string;
}

export interface VercelResponse {
  status(code: number): VercelResponse;
  json(data: unknown): void;
  send(data: unknown): void;
  setHeader(name: string, value: string): void;
  end(data?: unknown): void;
}
