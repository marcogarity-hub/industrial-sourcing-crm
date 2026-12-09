export type Session = { csrf: string; operator: string };
export type Send = <Result>(path: string, method?: string, payload?: unknown) => Promise<Result>;

export async function request<Result>(path: string, method = "GET", payload?: unknown, csrf?: string): Promise<Result> {
  const headers: Record<string, string> = {};
  if (csrf) headers["x-csrf-token"] = csrf;
  if (payload !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(path, { method, headers, body: typeof payload === "string" ? payload : JSON.stringify(payload) });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || `Request failed (${response.status}).`);
  }
  return response.json();
}
