import { defineConfig } from "@neon/config/v1";

/**
 * Neon infrastructure-as-code for CanadianCheck.
 *
 * Services declared here are the ONLY ones `neon env pull` will fetch, and
 * `neon config plan` errors if a branch is missing one. Today the app uses
 * Lakebase Postgres and nothing else:
 *
 *   - Auth    -> not enabled. No user accounts yet. Turn on at the point the
 *                label-photo submission flow needs sign-in.
 *   - Buckets -> not enabled. Enable alongside Auth for submission photos.
 *   - AI Gateway / Functions -> out of scope.
 *
 * All three are one line each when phase 4 lands; the project is in us-east-2,
 * which is the only region where those betas are available.
 */
export default defineConfig({
  branch: (branch) => {
    // Cost control, not a style choice. The Neon free plan allows 100 CU-hours
    // per month. Default autoscale ceiling is 2 CU, and the Open Food Facts
    // ingest writes ~100k rows — enough to burn the monthly budget roughly 8x
    // faster than necessary. Pin the ceiling low; this workload is I/O-bound
    // on HTTP round-trips to OFF, not on Postgres CPU.
    // NOTE: suspendTimeout is deliberately absent. The Neon free plan rejects
    // it outright (HTTP 412 "modifying the suspend interval is not permitted on
    // this account"), and because apply is atomic, including it fails the whole
    // deploy. The free-plan default is already 5m, so nothing is lost. Add it
    // back only on Launch/Scale.
    const cheapCompute = {
      autoscalingLimitMinCu: 0.25,
      autoscalingLimitMaxCu: 0.25,
    };

    // Throwaway branches for testing ingest against real data. TTL means a
    // forgotten branch cleans itself up instead of eating the storage cap.
    if (branch.name.startsWith("dev")) {
      return { ttl: "7d", postgres: { computeSettings: cheapCompute } };
    }

    return { postgres: { computeSettings: cheapCompute } };
  },
});
