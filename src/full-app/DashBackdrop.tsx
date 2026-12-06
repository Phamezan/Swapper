import { lazy, Suspense, useState } from "react";

// The app shows dash-hero-light.webp, a frame the shaders package rendered (DashShader). Live rendering is
// opt-in (?shader=live) in dev and in builds made with VITE_DASH_SHADER=live; other builds drop the
// import, so they carry no WebGPU device and none of the engine's ~850 kB.
const liveAllowed = import.meta.env.DEV || import.meta.env.VITE_DASH_SHADER === "live";
// No WebGPU: skip the chunk and keep the image.
const DashShader = liveAllowed && "gpu" in navigator && new URLSearchParams(location.search).get("shader") === "live"
  ? lazy(() => import("./DashShader").catch(() => ({ default: () => null }))) // a failed chunk leaves the image
  : null;

type Status = "image" | "pending" | "webgpu" | "fallback";

/** The light behind the Today and rank header. The still image is always underneath, so a live render that
 *  never arrives (no WebGPU, no adapter, failed chunk) leaves the same picture in place. */
export function DashBackdrop() {
  const [status, setStatus] = useState<Status>(DashShader ? "pending" : "image");
  return <div className="dash-backdrop" data-status={status} aria-hidden>
    {DashShader && status !== "fallback" && <Suspense fallback={null}>
      <DashShader onReady={() => setStatus("webgpu")} onUnavailable={() => setStatus("fallback")} />
    </Suspense>}
  </div>;
}
