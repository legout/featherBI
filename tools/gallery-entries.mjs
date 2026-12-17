// The curated gallery (#395): one example per built-in design, plus Vega-Lite and selection. `ready` is a figure of the
// example's README, worked out on paper from its make.sql; the screenshot is taken only after the page shows it.
export const entries = [
  { slug: "classic-bi", example: "sales-ecommerce", config: "dashboard.yaml", design: "classic-bi", theme: "default", ready: "65,000" },
  { slug: "market-desk", example: "stock-ohlcv", config: "dashboard-market-desk.yaml", design: "market-desk", theme: "default", ready: "240,000" },
  { slug: "timetable-board", example: "weather", config: "dashboard-timetable.yaml", design: "timetable-board", theme: "default", ready: "23 °C" },
  { slug: "visible-grid", example: "sales-ecommerce", config: "dashboard-visible-grid.yaml", design: "visible-grid", theme: "default", ready: "65,000" },
  { slug: "report", example: "accounting-plan-actual", config: "dashboard-report.yaml", design: "report", theme: "corporate", ready: "210,800" },
  { slug: "explorer", example: "support-tickets", config: "dashboard-explorer.yaml", design: "explorer", theme: "high-contrast", ready: "800" },
  { slug: "vega-lite", example: "vega-lite", config: "dashboard.yaml", design: "classic-bi", theme: "default", ready: "$8,630.00" },
  { slug: "selection", example: "selection", config: "vega.yaml", design: "classic-bi", theme: "default", ready: "$2,260.50" },
];
