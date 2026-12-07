import { Suspense } from "react";
import { JoinTrip } from "@/components/join";
import { Spinner } from "@/components/ui";

export const metadata = { title: "Join a trip · TripSplit" };

export default function Page() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-dvh items-center justify-center">
          <Spinner />
        </div>
      }
    >
      <JoinTrip />
    </Suspense>
  );
}
