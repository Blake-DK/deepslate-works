"use client";

import "./globals.css";

// The same for a failure in the outermost layout, which takes the whole frame with it: this stands in for the page.
export default function GlobalError() {
  return (
    <html lang="en-GB">
      <body className="min-h-dvh p-6">
        <div className="space-y-4" data-testid="page-error">
          <h1 className="text-2xl font-semibold">Something went wrong</h1>
          <p className="text-muted-foreground">The site could not be shown just now. It is usually over in a moment.</p>
          {/* a fresh request: reset() would only draw the same failed answer again */}
          <button className="underline" onClick={() => window.location.reload()}>Try again</button>
        </div>
      </body>
    </html>
  );
}
