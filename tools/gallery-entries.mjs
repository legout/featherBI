// The curated gallery: one example per built-in design, plus Vega-Lite and selection. `ready` is a figure visible in
// the first tab of the dashboard, independently checked against the frozen public snapshot or deterministic make.sql.
export const entries = [
  { slug: "classic-bi", example: "sales-ecommerce", make: "make-gallery.sql", config: "dashboard-gallery.yaml", design: "classic-bi", theme: "default", ready: "9,747,747.93" },
  { slug: "market-desk", example: "stock-ohlcv", make: "make-gallery.sql", config: "dashboard-market-desk-gallery.yaml", design: "market-desk", theme: "default", ready: "30" },
  { slug: "timetable-board", example: "weather", make: "make-gallery.sql", config: "dashboard-timetable-gallery.yaml", design: "timetable-board", theme: "default", ready: "79.87" },
  { slug: "visible-grid", example: "energy-smart-meter", make: "make-gallery.sql", config: "dashboard-visible-grid-gallery.yaml", design: "visible-grid", theme: "default", ready: "37,302.15" },
  { slug: "report", example: "accounting-plan-actual", config: "dashboard-report-gallery.yaml", design: "report", theme: "corporate", ready: "210,800" },
  { slug: "explorer", example: "support-tickets", config: "dashboard-explorer-gallery.yaml", design: "explorer", theme: "high-contrast", ready: "800" },
  { slug: "vega-lite", example: "vega-lite", make: "make-gallery.sql", config: "dashboard-gallery.yaml", design: "classic-bi", theme: "default", ready: "9,747,747.93" },
  { slug: "selection", example: "selection", make: "make-gallery.sql", config: "vega-gallery.yaml", design: "classic-bi", theme: "default", ready: "30" },
];
