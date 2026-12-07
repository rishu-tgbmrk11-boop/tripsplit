import { Suspense } from "react";
import { TripApp, TripSkeleton } from "@/components/trip/trip-app";

// The trip id comes from the URL at runtime, so the app streams in under a static skeleton.
export default function Page() {
  return (
    <Suspense fallback={<TripSkeleton />}>
      <TripApp />
    </Suspense>
  );
}
