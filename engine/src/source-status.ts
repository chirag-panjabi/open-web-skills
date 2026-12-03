export const SOURCE_STATUS_VALUES = [
  "ok",
  "no-results",
  "partial",
  "rate-limited",
  "auth-failed",
  "payment-required",
  "timeout",
  "unreachable",
  "schema-drift",
  "skipped-unconfigured",
  "error",
] as const;

export type SourceStatus = (typeof SOURCE_STATUS_VALUES)[number];

export const DOCTOR_READINESS_VALUES = [
  "WORKING",
  "TURNED ON - UNVERIFIED",
  "NOT WORKING",
  "COULD BE ON",
] as const;

export type DoctorReadinessState = (typeof DOCTOR_READINESS_VALUES)[number];

export const FAILURE_PRIORITY: Record<SourceStatus, number> = {
  "auth-failed": 0,
  "payment-required": 1,
  "rate-limited": 2,
  "schema-drift": 3,
  timeout: 4,
  unreachable: 5,
  partial: 6,
  error: 7,
  "no-results": 8,
  "skipped-unconfigured": 9,
  ok: 10,
};

export function pickHighestPriorityFailure(statuses: readonly SourceStatus[]): SourceStatus {
  if (statuses.length === 0) {
    return "ok";
  }
  return [...statuses].sort((a, b) => FAILURE_PRIORITY[a] - FAILURE_PRIORITY[b])[0];
}
