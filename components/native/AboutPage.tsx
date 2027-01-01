import type { ReactNode } from "react";
import Link from "next/link";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { SiteEvents } from "@/components/SiteEvents";
import type { NativeRouteProps } from "./registry";
import { Copy } from "./DocPage";

/** About page: renders content/about.json verbatim in the site's reading column. */
export default function AboutPage({ content, config, path }: NativeRouteProps & { path?: string }): ReactNode {
  const routePath = path ?? "/about/";
  const ctas = content.ctas ?? [];
  return (
    <div className="pv-page">
      <a className="ss-skip" href="#main">Skip to content</a>
      <SiteHeader config={config} currentPath={routePath} />
      <SiteEvents />
      <main id="main" className="pv-doc">
        <header className="pv-doc-head">
          <h1>{content.h1}</h1>
        </header>
        {content.heroText ? (
          <p className="pv-doc-lede">
            <Copy text={content.heroText} />
          </p>
        ) : null}
        {ctas.length ? (
          <div className="pv-actions pv-closing-cta">
            {ctas.map((cta) => (
              <Link
                key={cta.href}
                href={cta.href}
                className={cta.primary ? "pv-primary" : "pv-ghost"}
              >
                {cta.label}
              </Link>
            ))}
          </div>
        ) : null}
        {content.sections.map((section) => (
          <section key={section.id} className="pv-doc-section" id={section.id} aria-labelledby={`${section.id}-h`}>
            <h2 id={`${section.id}-h`}>{section.title}</h2>
            {section.body.split("\n\n").map((para, i) => (
              <p key={i}>
                <Copy text={para} />
              </p>
            ))}
            {section.items ? (
              <ul className="pv-doc-list">
                {section.items.map((item) => (
                  <li key={item.title}>
                    <strong>{item.title}</strong>
                    <span>
                      <Copy text={item.body} />
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        ))}
        {content.faq?.length ? (
          <section className="pv-doc-section" id="faq" aria-labelledby="faq-h">
            <h2 id="faq-h">Frequently asked questions</h2>
            {content.faq.map((qa) => (
              <div key={qa.question} className="pv-doc-faq">
                <h3>{qa.question}</h3>
                <p>
                  <Copy text={qa.answer} />
                </p>
              </div>
            ))}
          </section>
        ) : null}
        <footer className="pv-doc-foot">
          <p>
            A question about the site itself? <Link href="/contact/">Contact us</Link> — or read the{" "}
            <Link href="/privacy/">privacy page</Link> and the{" "}
            <Link href="/support/">support page</Link>.
          </p>
        </footer>
      </main>
      <SiteFooter config={config} />
    </div>
  );
}
