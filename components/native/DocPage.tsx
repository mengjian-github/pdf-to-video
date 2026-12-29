import type { ReactNode } from "react";
import Link from "next/link";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { SiteEvents } from "@/components/SiteEvents";
import type { NativeRouteProps } from "./registry";

export type DocPageProps = NativeRouteProps & { path?: string };
import type { PageSection } from "@/lib/content";

/** Render the approved copy's inline markdown links ([text](/url/)) as anchors. */
export function Copy({ text }: { text: string }): ReactNode {
  const parts = text.split(/(\[[^\]]+\]\([^)]+\))/g);
  return (
    <>
      {parts.map((part, i) => {
        const m = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
        if (m) {
          const external = /^https?:/i.test(m[2]);
          return (
            <Link key={i} href={m[2]} {...(external ? { rel: "noopener" } : {})}>
              {m[1]}
            </Link>
          );
        }
        return part;
      })}
    </>
  );
}

/** Shared reading-column layout for the legal / policy pages and support. */
export function DocBody({ content }: { content: NativeRouteProps["content"] }): ReactNode {
  const modified =
    content.schema && !Array.isArray(content.schema)
      ? (content.schema as { dateModified?: string }).dateModified
      : undefined;

  return (
    <>
      <header className="pv-doc-head">
        <h1>{content.h1}</h1>
        {content.heroText ? <p className="pv-doc-lede">{renderCopy(content.heroText)}</p> : null}
      </header>
      {content.sections.map((section) => (
        <DocSection key={section.id} section={section} />
      ))}
      {content.faq?.length ? (
        <section className="pv-doc-section">
          <h2>Frequently asked questions</h2>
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
        {modified ? (
          <p className="pv-doc-modified">
            Page last updated <time dateTime={modified}>{modified}</time>.
          </p>
        ) : null}
        <p>
          Questions about this policy? <Link href="/contact/">Contact us</Link> — or go back to the{" "}
          <Link href="/#tool">PDF to Video tool</Link>.
        </p>
      </footer>
      {content.schema ? (
        <script type="application/ld+json">
          {JSON.stringify(content.schema)}
        </script>
      ) : null}
    </>
  );
}

function DocSection({ section }: { section: PageSection }): ReactNode {
  return (
    <section className="pv-doc-section" id={section.id} aria-labelledby={`${section.id}-h`}>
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
  );
}

/** Thin shells: one page component per legal page, sharing the reading column. */
export default function DocPage({ content, config, path }: DocPageProps): ReactNode {
  return (
    <div className="pv-page">
      <a className="ss-skip" href="#main">Skip to content</a>
      <SiteHeader config={config} currentPath={path} />
      <SiteEvents />
      <main id="main" className="pv-doc">
        <DocBody content={content} />
      </main>
      <SiteFooter config={config} />
    </div>
  );
}


function renderCopy(value: string) {
  const text = String(value ?? "");
  const chunks = text.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/g);
  return chunks.map((chunk, index) => {
    const bold = /^\*\*([^*]+)\*\*$/.exec(chunk);
    if (bold) return <strong key={index}>{bold[1]}</strong>;
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(chunk);
    if (!link) return chunk;
    const label = link[1];
    const href = link[2];
    if (href.startsWith("https://")) {
      return <a key={index} href={href} data-prose-link="" rel="nofollow noopener" target="_blank">{label}</a>;
    }
    return <a key={index} href={href} data-prose-link="">{label}</a>;
  });
}
