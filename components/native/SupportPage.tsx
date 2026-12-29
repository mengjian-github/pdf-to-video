import type { ReactNode } from "react";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { SiteEvents } from "@/components/SiteEvents";
import type { NativeRouteProps } from "./registry";
import { DocBody } from "./DocPage";

// Support: what to write about, what we cannot do, what to check first —
// the approved copy in order, ending back at the contact page.
export default function SupportPage({ content, config }: NativeRouteProps): ReactNode {
  return (
    <div className="pv-page">
      <a className="ss-skip" href="#main">Skip to content</a>
      <SiteHeader config={config} currentPath="/support/" />
      <SiteEvents />
      <main id="main" className="pv-doc">
        <DocBody content={content} />
      </main>
      <SiteFooter config={config} />
    </div>
  );
}
