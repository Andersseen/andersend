import {
  ApplicationConfig,
  provideBrowserGlobalErrorListeners,
  provideZonelessChangeDetection,
} from "@angular/core";
import { provideVoltTheme, voltCustomColor } from "@voltui/components";
import { provideMovement } from "angular-movement";

/** The landing page's own palette, defined in styles.css (`:root[data-color='andersend']`). */
const andersendPalette = voltCustomColor("andersend");

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZonelessChangeDetection(),
    provideVoltTheme({ color: andersendPalette, style: "sharp" }),
    // angular-movement >= 1.2 honours `prefers-reduced-motion: reduce` on its own, and live (a
    // `matchMedia(...).matches` snapshot passed as `disabled` would freeze it at startup). The
    // global CSS rule in styles.css covers CSS transitions; `disabled` stays an app kill switch.
    provideMovement(),
  ],
};
