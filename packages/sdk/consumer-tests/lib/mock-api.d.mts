export interface RecordedRequest {
  method: string;
  path: string;
  headers: Record<string, string>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
}
export function createMockApi(): {
  handle(request: Request): Promise<Response>;
  requests: RecordedRequest[];
};
export function startMockApi(): Promise<{
  baseUrl: string;
  requests: RecordedRequest[];
  close(): Promise<void>;
}>;
