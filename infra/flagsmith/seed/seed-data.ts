/**
 * Demo data for the local Flagsmith instance.
 * The admin login below is a local test account for the Docker instance only, not a real credential.
 */
export const ADMIN = {
  email: "admin@devkit.localhost",
  password: "DevKit-local-Admin-2026!",
  firstName: "Dev",
  lastName: "Kit",
};

export const ORGANISATION = "DevKit Demo";
export const PROJECT = "Demo Shop";
export const ENVIRONMENTS = ["development", "staging", "production"] as const;
export type EnvName = (typeof ENVIRONMENTS)[number];

export interface SeedFlag {
  name: string;
  description: string;
  /** Environments where the flag is enabled. */
  enabledIn: EnvName[];
  /** Backdates created_date so `devkit health` has realistic ages. */
  ageDays: number;
  value?: string;
}

export const FLAGS: SeedFlag[] = [
  { name: "new_checkout", description: "Redesigned checkout flow", enabledIn: ["development", "staging"], ageDays: 142 },
  { name: "dark_mode", description: "Dark theme toggle", enabledIn: ["development", "staging", "production"], ageDays: 8 },
  { name: "old_pricing", description: "Legacy pricing table", enabledIn: [], ageDays: 287 },
  { name: "checkout_button", description: "Experiment: checkout button colour", enabledIn: ["staging"], ageDays: 20, value: "green" },
  { name: "checkout_pricing", description: "Experiment: pricing layout on checkout", enabledIn: ["staging"], ageDays: 15 },
  { name: "search_v2", description: "New search backend", enabledIn: ["development"], ageDays: 30 },
  { name: "beta_dashboard", description: "Beta dashboard shell", enabledIn: ["development", "staging"], ageDays: 40 },
  { name: "beta_dashboard_charts", description: "Charts inside the beta dashboard", enabledIn: ["development", "production"], ageDays: 35 },
];

/** Percentage rollouts created as PERCENTAGE_SPLIT segment overrides. */
export const ROLLOUTS: { flag: string; environment: EnvName; percent: number }[] = [
  { flag: "new_checkout", environment: "production", percent: 25 },
];
