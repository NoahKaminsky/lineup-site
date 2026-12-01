"use client";

import type { ReactNode } from "react";
import { createPortal } from "react-dom";

// Renders a sheet straight onto <body>. A sheet left inside the page sits under
// the phone's bottom tab bar (the page is its own layer), which hid the Pay
// button and made the sheet feel stuck. Sheets only open after a tap, so
// there's always a document by then.
export default function BodyPortal({ children }: { children: ReactNode }) {
  if (typeof document === "undefined") return null;
  return createPortal(children, document.body);
}
