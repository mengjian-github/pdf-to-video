import type { ReactNode } from "react";
import Link from "next/link";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { SiteEvents } from "@/components/SiteEvents";
import type { NativeRouteProps } from "./registry";
import { Copy } from "./DocPage";
import ContactForm from "../site/ContactForm";

// Contact: the form is the page. Its section sits beside the "what helps us
// answer" list; the closing line hands the visitor back to the tool.
export default function ContactPage({ content, config }: NativeRouteProps): ReactNode {
  const [form, whatToInclude, cannot] = content.sections;

  return (
    <div className="pv-page">
      <a className="ss-skip" href="#main">Skip to content</a>
      <SiteHeader config={config} currentPath="/contact/" />
      <SiteEvents />
      <main id="main" className="pv-doc">
        <header className="pv-doc-head">
          <h1>{content.h1}</h1>
        </header>
        <div className="pv-contact-grid">
          <div>
            <section className="pv-doc-section" id="form" aria-labelledby="form-h">
              <h2 id="form-h">{form?.title}</h2>
              <p>
                <Copy text={form?.body ?? ""} />
              </p>
            </section>
            <ContactForm path="/contact/" />
          </div>
          {whatToInclude ? (
            <aside className="pv-contact-aside" id={whatToInclude.id} aria-labelledby={`${whatToInclude.id}-h`}>
              <h2 id={`${whatToInclude.id}-h`}>{whatToInclude.title}</h2>
              {whatToInclude.body.split("\n\n").map((para, i) => (
                <p key={i}>
                  <Copy text={para} />
                </p>
              ))}
            </aside>
          ) : null}
        </div>
        {cannot ? (
          <section className="pv-doc-section" id={cannot.id} aria-labelledby={`${cannot.id}-h`}>
            <h2 id={`${cannot.id}-h`}>{cannot.title}</h2>
            <p>
              <Copy text={cannot.body} />
            </p>
          </section>
        ) : null}
        <footer className="pv-doc-foot">
          <p>
            Ready to try again? <Link href="/#tool">Convert a PDF to video</Link>.
          </p>
        </footer>
        {content.schema ? (
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{ __html: JSON.stringify(content.schema) }}
          />
        ) : null}
      </main>
      <SiteFooter config={config} />
    </div>
  );
}
