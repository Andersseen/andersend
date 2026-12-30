import { Component } from "@angular/core";
import { AppSiteFooter } from "./shared/site-footer";
import { AppSiteHeader } from "./shared/site-header";
import { AppDashboardPreview } from "./sections/dashboard";
import { AppFailureModes } from "./sections/failure-modes";
import { AppFinalCta } from "./sections/final-cta";
import { AppHero } from "./sections/hero";
import { AppLimits } from "./sections/limits";
import { AppSdk } from "./sections/sdk";
import { AppStackStrip } from "./sections/stack-strip";
import { AppStatus } from "./sections/status";

@Component({
  selector: "app-root",
  imports: [
    AppSiteHeader,
    AppHero,
    AppStackStrip,
    AppSdk,
    AppDashboardPreview,
    AppFailureModes,
    AppLimits,
    AppStatus,
    AppFinalCta,
    AppSiteFooter,
  ],
  template: `
    <div class="min-h-screen bg-background text-foreground">
      <app-site-header />
      <main id="main" tabindex="-1" class="focus:outline-none">
        <app-hero />
        <app-stack-strip />
        <app-sdk />
        <app-dashboard-preview />
        <app-failure-modes />
        <app-limits />
        <app-status />
        <app-final-cta />
      </main>
      <app-site-footer />
    </div>
  `,
})
export class App {}
