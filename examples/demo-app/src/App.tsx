import { CheckoutPage } from "./CheckoutPage";
import { FLAGS } from "./flags.generated";
import { isFeatureEnabled } from "./flags";

export function App() {
  // @flag-owner @dana @expires 2026-12-02
  const theme = isFeatureEnabled("dark_mode") ? "dark" : "light";
  const showBeta = isFeatureEnabled("beta_dashboard");
  const showCharts = isFeatureEnabled(FLAGS.BETA_DASHBOARD_CHARTS);
  const showPromo = isFeatureEnabled("promo_banner"); // not created in Flagsmith yet

  return (
    <div className={theme}>
      {showPromo && <aside>Winter sale!</aside>}
      {showBeta && <section>Beta dashboard {showCharts && <canvas />}</section>}
      <CheckoutPage />
    </div>
  );
}
