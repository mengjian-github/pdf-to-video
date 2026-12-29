import type { ReactNode } from "react";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import PdfToVideoTool from "./PdfToVideoTool";
import type { NativeRouteProps } from "./registry";
import type { PageSection } from "@/lib/content";

/** Render the approved copy's inline markdown links ([text](/url/)) as anchors. */
function Copy({ text }: { text: string }): ReactNode {
  const parts = text.split(/(\[[^\]]+\]\([^)]+\))/g);
  return (
    <>
      {parts.map((part, i) => {
        const m = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
        if (m) {
          const external = /^https?:/i.test(m[2]);
          return (
            <a key={i} href={m[2]} {...(external ? { rel: "noopener" } : {})}>
              {m[1]}
            </a>
          );
        }
        return part;
      })}
    </>
  );
}

function SectionBlock({ section }: { section: PageSection }): ReactNode {
  return (
    <section className="pv-section" id={section.id} aria-labelledby={`${section.id}-h`}>
      <h2 id={`${section.id}-h`}>{section.title}</h2>
      <p className="pv-lede">
        <Copy text={section.body} />
      </p>
      {section.steps ? (
        <ol className="pv-steps">
          {section.steps.map((s, i) => (
            <li key={i}>
              <h3>{s.title}</h3>
              <p>
                <Copy text={s.body} />
              </p>
            </li>
          ))}
        </ol>
      ) : null}
      {section.items ? (
        <ul className="pv-cards">
          {section.items.map((it, i) => (
            <li key={i}>
              <h3>{it.title}</h3>
              <p>
                <Copy text={it.body} />
              </p>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export default function HomePage({ content, config }: NativeRouteProps): ReactNode {
  const t = uiStringsFor("en");
  const [howItWorks, ...rest] = content.sections;
  const closing = rest.at(-1);
  const middle = closing ? rest.slice(0, -1) : rest;

  return (
    <>
      <a className="ss-skip" href="#main">
        Skip to content
      </a>
      <SiteHeader config={config} currentPath="/" />
      <main id="main" className="pv-main">
        <div className="pv-hero">
          <h1>{content.h1}</h1>
        </div>
        <div className="pv-tool-wrap">
          <PdfToVideoTool t={t} />
        </div>
        <div className="pv-columns">
          <div className="pv-body">
            {howItWorks ? (
              <section className="pv-section" id={howItWorks.id} aria-labelledby={`${howItWorks.id}-h`}>
                <h2 id={`${howItWorks.id}-h`}>{howItWorks.title}</h2>
                <p className="pv-lede">
                  <Copy text={howItWorks.body} />
                </p>
                {howItWorks.steps ? (
                  <ol className="pv-steps">
                    {howItWorks.steps.map((s, i) => (
                      <li key={i}>
                        <h3>{s.title}</h3>
                        <p>
                          <Copy text={s.body} />
                        </p>
                      </li>
                    ))}
                  </ol>
                ) : null}
                <p className="pv-heroText">
                  <Copy text={content.heroText} />
                </p>
              </section>
            ) : null}
            {middle.map((section) => (
              <SectionBlock key={section.id} section={section} />
            ))}
            {content.faq && content.faq.length > 0 ? (
              <section className="pv-section" id="faq" aria-labelledby="faq-h">
                <h2 id="faq-h">Frequently asked questions</h2>
                <div className="pv-faq">
                  {content.faq.map((f, i) => (
                    <details key={i} className="pv-faq-item">
                      <summary>{f.question}</summary>
                      <p>
                        <Copy text={f.answer} />
                      </p>
                    </details>
                  ))}
                </div>
              </section>
            ) : null}
            {closing ? (
              <section className="pv-section pv-closing" id={closing.id} aria-labelledby={`${closing.id}-h`}>
                <h2 id={`${closing.id}-h`}>{closing.title}</h2>
                <p className="pv-lede">
                  <Copy text={closing.body} />
                </p>
                <a className="pv-primary pv-closing-cta" href="#tool">
                  {t.exportMp4}
                </a>
              </section>
            ) : null}
          </div>
        </div>
      </main>
      <SiteFooter config={config} />
      {content.schema ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(content.schema) }}
        />
      ) : null}
    </>
  );
}
