import { getValue, isFeatureEnabled } from "./flags";

export function CheckoutPage() {
  // @flag-owner @alice @expires 2026-11-20
  const newCheckout = isFeatureEnabled("new_checkout");
  const buttonColour = isFeatureEnabled("checkout_button") ? String(getValue("checkout_button")) : "blue";
  const showPricingGrid = isFeatureEnabled("checkout_pricing");
  const expressPay = isFeatureEnabled("new_chekout"); // typo: should be new_checkout

  return (
    <main>
      <h1>{newCheckout ? "Checkout" : "Your basket"}</h1>
      {showPricingGrid ? <section className="pricing-grid" /> : <section className="pricing-list" />}
      <button style={{ background: buttonColour }}>{expressPay ? "Express pay" : "Pay now"}</button>
    </main>
  );
}
