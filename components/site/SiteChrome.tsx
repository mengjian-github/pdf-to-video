"use client";

// The site's shared chrome: header and footer, styled entirely from the
// design recipe (cobalt band on ivory ground). Every page renders these and
// puts <a className="ss-skip" href="#main"> before the header.

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { SiteConfig } from "@/lib/site-config";
import { uiStringsFor } from "@/lib/ui-strings";

type ChromeProps = { config: SiteConfig; currentPath?: string; route?: string };

function BrandMark({ config }: { config: SiteConfig }) {
  if (config.brandLogo) {
    return (
      <span className="pv-brand">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          className="brand-logo"
          src={config.brandLogo}
          alt=""
          width={32}
          height={30}
        />
        <span className="pv-brand-name">{config.brandName}</span>
      </span>
    );
  }
  return (
    <span className="pv-brand">
      <svg
        className="pv-brand-mark"
        viewBox="0 0 32 32"
        aria-hidden="true"
        focusable="false"
      >
        <rect x="3" y="2" width="18" height="24" rx="3" fill="currentColor" opacity="0.25" />
        <path d="M7 8h10M7 12h10M7 16h7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        <rect x="14" y="14" width="15" height="12" rx="3" fill="currentColor" />
        <path d="M20 17.5l5 2.5-5 2.5v-5z" fill="var(--background)" />
      </svg>
      <span className="pv-brand-name">{config.brandName}</span>
    </span>
  );
}

export function SiteHeader({ config, currentPath }: ChromeProps) {
  const route = currentPath ?? usePathname() ?? "/";
  const t = uiStringsFor(config.language);
  return (
    <header className="ss-header pv-header">
      <div className="ss-container ss-header-row">
        <Link href="/" className="ss-brand pv-brand-link" aria-label={`${config.brandName} — home`}>
          <BrandMark config={config} />
        </Link>
        <nav className="ss-header-nav pv-nav" aria-label="Main">
          {config.nav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={
                route === item.href ||
                (route !== "/" && item.href !== "/" && route.startsWith(item.href))
                  ? "page"
                  : undefined
              }
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <a href="#tool" className="pv-header-cta ss-primary ss-primary--header">
          {t.headerCta}
        </a>
      </div>
    </header>
  );
}

export function SiteFooter({ config }: ChromeProps) {
  const t = uiStringsFor(config.language);
  return (
    <footer className="ss-footer pv-footer">
      <div className="ss-container">
        {(config.footerGroups ?? []).map((group) => (
          <div key={group.title} className="pv-footer-group">
            <h2 className="pv-footer-heading">{group.title}</h2>
            <ul className="pv-footer-links">
              {group.links.map((link) => (
                <li key={link.href}>
                  <a href={link.href}>{link.label}</a>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <p className="pv-footer-note">{config.footerNote}</p>
        <p className="pv-footer-note pv-footer-fine">{t.footerMadeWith}</p>
      </div>
    </footer>
  );
}
