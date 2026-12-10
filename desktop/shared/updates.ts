export type UpdateChannel = "stable" | "development";
export type UpdatePackage = "installer" | "portable";
export type UpdateDownload = { received: number; total: number } | null;

export type ServerVersionStatus =
  | { state: "available"; version: string }
  | { state: "disconnected" | "unreported" | "unreachable" };

export interface UpdateStatus {
  currentClient: string;
  channel: UpdateChannel;
  packageType: UpdatePackage;
  latestStableClient?: string;
  latestDevelopmentClient?: string;
  currentServer: ServerVersionStatus;
  latestServer?: string;
  clientUpdateAvailable: boolean;
  canInstall: boolean;
  checkedAt?: number;
  message?: string;
}

export type UpdateInstallResult = { ok: true } | { ok: false; message: string };
