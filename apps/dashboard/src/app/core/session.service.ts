import { Injectable, computed, signal } from "@angular/core";
import type { DashboardSession } from "../../../shared/session";
import { DashboardApiError, type DashboardApi } from "./dashboard-api";

export type SessionState =
  | { kind: "loading" }
  | { kind: "ready"; session: DashboardSession }
  | { kind: "unauthenticated" }
  | { kind: "forbidden" }
  | { kind: "unavailable"; message: string };

/** What the signed-in browser knows about itself. Access owns the actual session. */
@Injectable({ providedIn: "root" })
export class SessionService {
  readonly state = signal<SessionState>({ kind: "loading" });
  readonly session = computed(() => {
    const state = this.state();
    return state.kind === "ready" ? state.session : null;
  });

  async load(api: DashboardApi): Promise<void> {
    this.state.set({ kind: "loading" });
    try {
      this.state.set({ kind: "ready", session: await api.session.get() });
    } catch (error) {
      if (error instanceof DashboardApiError && error.status === 401) return this.expire(401);
      if (error instanceof DashboardApiError && error.status === 403) return this.expire(403);
      this.state.set({
        kind: "unavailable",
        message:
          error instanceof DashboardApiError ? error.message : "The dashboard is unavailable.",
      });
    }
  }

  /** Replaces the page content, so nothing private stays on screen. */
  expire(status: 401 | 403): void {
    this.state.set({ kind: status === 401 ? "unauthenticated" : "forbidden" });
  }
}
