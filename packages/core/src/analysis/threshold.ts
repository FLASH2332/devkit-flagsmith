/**
 * Metric-driven flag suggestions (kill switch / re-enable).
 * Hysteresis: the last `samples` readings must ALL cross a threshold, so one spike never flips a flag.
 */
export interface ThresholdRule {
  /** Turn the flag off when the metric stays above this. */
  offAbove?: number;
  /** Turn the flag (back) on when the metric stays below this. */
  onBelow?: number;
  /** Consecutive readings that must agree (default 3). */
  samples?: number;
}

export interface ThresholdDecision {
  action: "disable" | "enable" | "none";
  reason: string;
}

export function validateRule(rule: ThresholdRule): string | undefined {
  if (rule.offAbove === undefined && rule.onBelow === undefined) return "set offAbove and/or onBelow";
  if (rule.offAbove !== undefined && rule.onBelow !== undefined && rule.onBelow >= rule.offAbove) {
    return `onBelow (${rule.onBelow}) must be lower than offAbove (${rule.offAbove})`;
  }
  if (rule.samples !== undefined && (!Number.isInteger(rule.samples) || rule.samples < 1)) return "samples must be a whole number ≥ 1";
  return undefined;
}

export function evaluateThreshold(readings: number[], rule: ThresholdRule, enabled: boolean, metric = "metric"): ThresholdDecision {
  const n = rule.samples ?? 3;
  if (readings.length < n) return { action: "none", reason: `collecting readings (${readings.length}/${n})` };
  const last = readings.slice(-n);
  const shown = last.map((v) => Math.round(v * 100) / 100).join(", ");
  const span = n === 1 ? "" : ` for ${n} readings`;

  if (rule.offAbove !== undefined && last.every((v) => v > rule.offAbove!)) {
    return enabled
      ? { action: "disable", reason: `${metric} > ${rule.offAbove}${span} (${shown})` }
      : { action: "none", reason: `${metric} > ${rule.offAbove}${span}, but the flag is already off` };
  }
  if (rule.onBelow !== undefined && last.every((v) => v < rule.onBelow!)) {
    return enabled
      ? { action: "none", reason: `${metric} < ${rule.onBelow}${span}: healthy, already on` }
      : { action: "enable", reason: `${metric} < ${rule.onBelow}${span} (${shown})` };
  }
  return { action: "none", reason: `${metric} within thresholds (${shown})` };
}

/** Read a number from a metric endpoint: a bare number, or JSON with the (dot-path) field. */
export async function readMetric(url: string, field = "value", fetchImpl: typeof fetch = fetch): Promise<number> {
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`metric endpoint returned ${res.status}`);
  const text = (await res.text()).trim();
  const asNumber = Number(text);
  if (text !== "" && !Number.isNaN(asNumber)) return asNumber;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`metric endpoint did not return a number or JSON: ${text.slice(0, 80)}`);
  }
  const value = field.split(".").reduce<any>((o, k) => o?.[k], data);
  if (typeof value !== "number") throw new Error(`field "${field}" is not a number in ${text.slice(0, 80)}`);
  return value;
}
