"use client";

import { startTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

// What a member sees when a page could not be made (the database or a file did not answer), in place of Next's bare
// "Application error". The reason is in the site's log, not here.
export default function PageError({ reset }: { error: Error; reset: () => void }) {
  const router = useRouter();
  return (
    <div className="space-y-4" data-testid="page-error">
      <h1 className="text-2xl font-semibold">Something went wrong</h1>
      <p className="text-muted-foreground">This page could not be shown just now. It is usually over in a moment. If it keeps happening, tell an admin on Discord.</p>
      {/* refresh asks the server for the page again; reset alone would only draw the same failed answer */}
      <Button onClick={() => startTransition(() => { router.refresh(); reset(); })}>Try again</Button>
    </div>
  );
}
