import type { ReactNode } from "react";
import type { NativeRouteProps } from "./registry";
import DocPage from "./DocPage";

export default function TermsPage(props: NativeRouteProps): ReactNode {
  return <DocPage {...props} path="/terms/" />;
}
