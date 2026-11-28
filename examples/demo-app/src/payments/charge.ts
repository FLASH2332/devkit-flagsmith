export interface ChargeRequest {
  userId: string;
  amountCents: number;
  currency: string;
}

/** Charge a customer. Deliberately has no feature flag: editing it triggers the agent's risk review. */
export async function charge(request: ChargeRequest): Promise<{ ok: boolean; reference: string }> {
  if (request.amountCents <= 0) throw new Error("amount must be positive");
  return { ok: true, reference: `ch_${request.userId}_${Date.now()}` };
}
