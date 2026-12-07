export type NetFailureKind = "reset" | "dns" | "timeout" | "failed";

/** the renderer-side reading of a youtube probe failure: it either hung (timeout) or was refused/blocked */
export type YoutubeFailure = "timeout" | "blocked";

export type ServiceStatus = "operational" | "degraded" | "outage";

export interface RemoteStatusFeed {
  status: ServiceStatus;
  message?: Record<string, string>;
  updatedAt?: string;
}

export interface NetProbeOptions {
  apiUrl?: string;
  includeStatus?: boolean;
  statusUrls?: string[];
}

export interface ApiProbeResult {
  ok: boolean;
  status?: number;
  failure?: NetFailureKind | null;
}

export interface NetProbeResult {
  internet: boolean;
  cloudflare: boolean;
  api: ApiProbeResult | null;
  youtube: boolean;
  youtubeFailure: NetFailureKind | null;
  country: string | null;
  remoteStatus: RemoteStatusFeed | null;
}
