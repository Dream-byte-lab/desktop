export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
    public readonly requestId?: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

type Translate = (
  key: string,
  vars?: Record<string, string | number>,
) => string;

export function resolveApiErrorMessage(
  err: unknown,
  t: Translate,
  fallbackKey: string,
): string {
  if (err instanceof ApiError) {
    if (err.status === 0) return t("common.error_network");
    if (err.status === 401) return t("common.error_session_expired");
    // A 403 earns the session reading only when the API answered
    // with a structured error (a code rides along); a bare 403 is
    // the shape of a non-JSON block page, which proves nothing
    // about the session and falls through to the caller's words.
    if (err.status === 403 && err.code)
      return t("common.error_session_expired");
    if (err.status === 404) return t("common.error_not_found");
    if (err.status === 429) return t("common.error_too_many");
    if (err.status >= 500) return t("common.error_server");
    return t(fallbackKey);
  }
  return t(fallbackKey);
}
