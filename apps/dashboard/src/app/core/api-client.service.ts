import { Injectable, inject } from "@angular/core";
import { createDashboardApi, type DashboardApi } from "./dashboard-api";
import { SessionService } from "./session.service";

/**
 * Every page talks to the API exclusively through `client`, which only ever calls the same-origin
 * dashboard backend. No key and no API URL exist in browser code.
 */
@Injectable({ providedIn: "root" })
export class ApiClientService {
  private readonly session = inject(SessionService);

  readonly client: DashboardApi = createDashboardApi({
    onAuthFailure: (status) => this.session.expire(status),
  });
}
