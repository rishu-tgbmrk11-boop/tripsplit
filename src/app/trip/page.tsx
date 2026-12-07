import { Suspense } from "react";
import { TripApp, TripSkeleton } from "@/components/trip/trip-app";

// Served for every /t/<id> URL (see the rewrite in next.config.ts). The page is fully static;
// the trip app reads the id from the address bar and its data from the API.
export default function Page() {
  return (
    <Suspense fallback={<TripSkeleton />}>
      <TripApp />
    </Suspense>
  );
}
