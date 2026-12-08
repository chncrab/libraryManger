export interface UpdateStatus {
  currentClient: string;
  latestClient?: string;
  latestServer?: string;
  clientUpdateAvailable: boolean;
  canInstall: boolean;
  message?: string;
}

export type UpdateInstallResult = { ok: true } | { ok: false; message: string };
