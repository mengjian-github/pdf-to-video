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
        <section className="pv-section" id="how-to-convert" aria-labelledby="how-to-convert-h">
          <h2 id="how-to-convert-h">How to convert a PDF to a video</h2>
          <p className="pv-lede">
            It takes about a minute, and the whole job runs in this browser tab — your PDF and any narration are never uploaded to a server. Here is the complete process:
          </p>
          <ol className="pv-steps">
            <li>
              <h3>Open the PDF in the tool above</h3>
              <p>Drag your PDF onto the tool at the top of this page, browse for it, or press "Try a sample". Every page renders on your own device exactly as it looks in your PDF reader.</p>
            </li>
            <li>
              <h3>Review and order the pages</h3>
              <p>Check the thumbnail rail: drag pages into the order you want, delete the ones you do not need, or enter a range like 3–8 to keep only those pages.</p>
            </li>
            <li>
              <h3>Set the seconds per page</h3>
              <p>Give every page one duration, then adjust individual pages if a headline deserves longer. The total duration updates live as you type.</p>
            </li>
            <li>
              <h3>Add narration (optional)</h3>
              <p>Pick a local audio file for a voice-over and the tool tells you up front how video and audio will be fitted together. Skip this and you get a silent MP4.</p>
            </li>
            <li>
              <h3>Export the MP4</h3>
              <p>Press Export MP4. The pages are encoded into a real H.264 MP4 on your device, verified after download, and saved straight to your computer — nothing was uploaded at any point.</p>
            </li>
          </ol>
        </section>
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
    </>
  );
}
