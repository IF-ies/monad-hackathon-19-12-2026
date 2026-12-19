import { Suspense } from "react";
import MainMap from "./main-map";

export default function Page() {
  return (
    <Suspense fallback={<div className="min-h-dvh bg-ink" />}>
      <MainMap />
    </Suspense>
  );
}
