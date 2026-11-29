import { APICallError, RetryError } from "ai";

export function findApiError(error: unknown): APICallError | undefined {
  if (APICallError.isInstance(error)) return error;
  if (RetryError.isInstance(error)) return findApiError(error.lastError);
  if (error instanceof Error && error.cause) return findApiError(error.cause);
  return undefined;
}

function pageText(body: string | undefined) {
  if (!body) return "";
  return body
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tunnelHint(status: number | undefined, body: string): string {
  const cloudflare = /cloudflare|cf-ray|argo tunnel/i.test(body) || (status !== undefined && status >= 520 && status <= 530);
  if (!cloudflare) return "";
  if (status === 524) {
    return "the answer took longer than 100 seconds and the Cloudflare tunnel stopped waiting. The model is too slow for this tunnel: check that it runs on the GPU (`ollama ps` in the notebook), use a smaller model, or use ngrok, which does not cut long answers";
  }
  if (status === 530 || /\b1033\b/.test(body)) {
    return "the Cloudflare tunnel is not connected: the notebook or cloudflared has stopped, or LOCAL_AI_BASE_URL is the address of an earlier session";
  }
  if (status === 502 || status === 520 || status === 521 || status === 522 || status === 523) {
    return "the tunnel is up but the model server behind it does not answer: check that Ollama is still running in the notebook";
  }
  return "";
}

export function reasonOf(error: unknown, limit = 260): string {
  const api = findApiError(error);
  const last = api ?? (error as { lastError?: unknown })?.lastError ?? error;
  let message = (last instanceof Error ? last.message : String(last)).replace(/\s+/g, " ").trim();
  if (/^(?:<none>|undefined|null)?$/i.test(message)) message = "";
  const status = api?.statusCode;
  const body = pageText(api?.responseBody);
  const hint = tunnelHint(status, body);

  let why = "";
  for (let cause = (last as { cause?: unknown })?.cause, depth = 0; cause && depth < 4; depth++) {
    const { code, message: text, cause: next } = cause as { code?: string; message?: string; cause?: unknown };
    const said = [code, text].filter((part) => part && !message.includes(part)).join(" ");
    if (said) {
      why = ` (${said})`;
      break;
    }
    cause = next;
  }

  const parts = [status ? `HTTP ${status}` : "", message.replace(/[:\s]+$/, "") + why].filter(Boolean);
  let line = parts.join(" ");
  if (hint) line += `: ${hint}`;
  else if (body && !message && status) line += ` (the server's page says: ${body.slice(0, 120)})`;
  return (line || "no reason given").slice(0, limit);
}

export function isUnreachable(error: unknown) {
  if (findApiError(error)?.statusCode === 530) return true;
  return /ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN/.test(reasonOf(error));
}

export const DOWN_WAITS_MS = [10_000, 20_000, 40_000, 80_000, 150_000];
