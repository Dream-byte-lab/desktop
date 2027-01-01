import {
  isConnectivityFailure,
  isPlaybackPath,
  statusOf,
  stripQuery,
} from "./failureKind";
import { reportRequestFailure } from "./failureSink";
import { connectionToastsMuted } from "@/shared/connectivity/store/offlineModeStore";
import { createTranslatorSync, getStoredLocale } from "@/languages";
import { showToast } from "@/shared/ui/Toast";
import { ApiError } from "../apiError";
import { claimErrorToast } from "../errorToastGate";

export interface RequestTrace {
  method: string;
  path: string;
  startTime: number;
}

export function elapsedMs(trace: RequestTrace): number {
  return Math.round(performance.now() - trace.startTime);
}

export function recordFailure(
  trace: RequestTrace,
  status: number,
  code?: string,
): void {
  reportRequestFailure({
    method: trace.method,
    path: stripQuery(trace.path),
    status,
    ...(code ? { code } : {}),
    latencyMs: elapsedMs(trace),
  });
}

export function recordFetchFailure(trace: RequestTrace, err: unknown): void {
  if (isConnectivityFailure(err) && !isPlaybackPath(trace.path)) {
    recordFailure(trace, statusOf(err) ?? 0);
  }
}

export function requestIdOf(res: Response): string | undefined {
  return res.headers?.get?.("x-request-id") ?? undefined;
}

export async function errorFromResponse(
  trace: RequestTrace,
  res: Response,
): Promise<ApiError> {
  const requestId = requestIdOf(res);
  const body: unknown = await res.json().catch(() => ({}));
  const fields = new Map<string, unknown>(
    body && typeof body === "object" ? Object.entries(body) : [],
  );
  const message = fields.get("message");
  const code = fields.get("code");
  const error = new ApiError(
    res.status,
    typeof message === "string" ? message : res.statusText,
    typeof code === "string" ? code : undefined,
    requestId,
    fields.get("details"),
  );
  if (isConnectivityFailure(error) && !isPlaybackPath(trace.path)) {
    recordFailure(trace, res.status, error.code);
  }
  // F2: one global "Server error" announcement per coalescing
  // window, however many requests fail underneath it; the error
  // itself still throws to the caller unchanged.
  if (
    res.status >= 500 &&
    !connectionToastsMuted() &&
    claimErrorToast("server")
  ) {
    const translate = createTranslatorSync(getStoredLocale());
    showToast(translate("common.error_server_title"), "error", {
      id: `server-error-${res.status}`,
      description: translate("common.error_server"),
    });
  }
  return error;
}
