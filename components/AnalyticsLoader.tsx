"use client";

import { useEffect } from "react";

/**
 * Production analytics loader.
 *
 * Renders nothing; on a production build only it appends the owner's
 * measurement tags (lib/site-config.json -> analyticsTags) to document.head:
 *   - GA4: the gtag bootstrap in ordinary code, then gtag/js?id=<ga4>.
 *   - Google Tag Manager: a gtm.start push, then gtm.js?id=<gtm>.
 *   - Microsoft Clarity: the clarity bootstrap, then /tag/<id>.
 *   - Cloudflare Web Analytics: beacon.min.js with data-cf-beacon.
 *   - Plausible: the configured src (never written here) with data-domain.
 * Runs once per page load: a document flag keeps React's double effect
 * invocation from adding duplicate tags.
 */

type AnalyticsTags = {
  ga4?: string;
  gtm?: string;
  clarity?: string;
  cloudflare?: string;
  plausible?: { src?: string; domain?: string };
};

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    clarity?: ((...args: unknown[]) => void) & { q?: unknown[] };
  }
}

export default function AnalyticsLoader({ tags }: { tags: AnalyticsTags | undefined }) {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    const doc = document as Document & { __shipsiteAnalytics?: boolean };
    if (doc.__shipsiteAnalytics) return;
    doc.__shipsiteAnalytics = true;

    const script = (src: string, attrs: Record<string, string> = {}) => {
      const el = document.createElement("script");
      el.src = src;
      el.async = true;
      for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
      document.head.appendChild(el);
    };

    if (typeof tags?.ga4 === "string" && tags.ga4) {
      window.dataLayer = window.dataLayer || [];
      window.gtag = function gtag(this: unknown) {
        // eslint-disable-next-line prefer-rest-params
        window.dataLayer!.push(arguments);
      };
      window.gtag("js", new Date());
      window.gtag("config", tags.ga4);
      script(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tags.ga4)}`);
    }

    if (typeof tags?.gtm === "string" && tags.gtm) {
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      script(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(tags.gtm)}`);
    }

    if (typeof tags?.clarity === "string" && tags.clarity) {
      window.clarity =
        window.clarity ||
        function clarity(...args: unknown[]) {
          (window.clarity!.q = window.clarity!.q || []).push(args);
        };
      script(`https://www.clarity.ms/tag/${encodeURIComponent(tags.clarity)}`);
    }

    if (typeof tags?.cloudflare === "string" && tags.cloudflare) {
      script("https://static.cloudflareinsights.com/beacon.min.js", {
        "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }),
      });
    }

    if (tags?.plausible && typeof tags.plausible.src === "string" && tags.plausible.src) {
      try {
        if (new URL(tags.plausible.src).protocol === "https:") {
          script(tags.plausible.src, {
            ...(tags.plausible.domain ? { "data-domain": tags.plausible.domain } : {}),
          });
        }
      } catch {
        // An unparseable Plausible URL is skipped, never guessed at.
      }
    }
  }, [tags]);

  return null;
}
