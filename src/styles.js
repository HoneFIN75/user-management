// Stylesheet built from the Rikman Base design system (tokens as CSS custom properties).
// Served from this app's own origin because the CSP allows styles from 'self' only.
// Keep the values in sync with the design system's tokens.json.

const light = {
  surface: "#f6f7f9", "surface-raised": "#ffffff", "surface-sunken": "#eceff3",
  border: "#d9dee4", "border-control": "#737e8a", ink: "#1a1f25", "ink-muted": "#56606b",
  primary: "#0a666d", "primary-on": "#ffffff", "primary-tint": "#dcefef",
  success: "#1d7438", "success-tint": "#e6f4ea", warning: "#8a5300", "warning-tint": "#fff4e0",
  danger: "#b3261e", "danger-tint": "#fdecea",
};
const dark = {
  surface: "#111418", "surface-raised": "#191e24", "surface-sunken": "#0b0e11",
  border: "#2b333c", "border-control": "#7f8b98", ink: "#e7ebef", "ink-muted": "#a1acb8",
  primary: "#55c2c8", "primary-on": "#062629", "primary-tint": "#163538",
  success: "#62c886", "success-tint": "#10261a", warning: "#e3ad46", "warning-tint": "#2e2410",
  danger: "#ff8c82", "danger-tint": "#2e1513",
};
const vars = (o) => Object.entries(o).map(([k, v]) => `--${k}:${v}`).join(";");

export const CSS = `:root{${vars(light)};--space-1:4px;--space-2:8px;--space-3:12px;--space-4:16px;--space-6:24px;--space-8:32px;--radius-sm:4px;--radius-md:8px;--radius-full:999px;--font-sans:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;--font-mono:ui-monospace,"SF Mono",Menlo,Consolas,"Liberation Mono",monospace;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{${vars(dark)}}}
*{box-sizing:border-box}
body{margin:0;background:var(--surface);color:var(--ink);font:400 15px/22px var(--font-sans)}
a{color:var(--primary)}
:focus-visible{outline:2px solid var(--primary);outline-offset:2px}
.layout{display:grid;grid-template-columns:240px 1fr;min-height:100vh}
.rail{background:var(--surface-sunken);padding:var(--space-4);display:flex;flex-direction:column;gap:var(--space-1)}
.rail .brand{font:600 18px/26px var(--font-sans);margin:0 0 var(--space-4)}
.rail a{display:block;padding:var(--space-2) var(--space-3);border-radius:var(--radius-md);color:var(--ink);text-decoration:none}
.rail a[aria-current="page"]{background:var(--primary-tint);font-weight:600}
.rail .lang{font-size:13px;line-height:18px;color:var(--ink-muted)}
.rail .lang a{display:inline;padding:0;color:var(--primary)}
.rail .lang a[aria-current="true"]{color:var(--ink);font-weight:600;text-decoration:none}
main{padding:var(--space-8);max-width:72rem}
h1{font:600 24px/32px var(--font-sans);margin:0 0 var(--space-2)}
h2{font:600 18px/26px var(--font-sans);margin:var(--space-6) 0 var(--space-3)}
.muted{color:var(--ink-muted)}
.small{font-size:13px;line-height:18px}
.card{background:var(--surface-raised);border:1px solid var(--border);border-radius:var(--radius-md);padding:var(--space-4)}
.env{background:var(--warning-tint);color:var(--ink);padding:var(--space-1) var(--space-3);border-radius:var(--radius-sm);display:inline-block;font-size:13px;margin-bottom:var(--space-4)}
.badge{display:inline-block;padding:0 var(--space-2);border-radius:var(--radius-full);font-size:13px;line-height:22px;background:var(--primary-tint);color:var(--ink)}
.notice{background:var(--danger-tint);border-radius:var(--radius-md);padding:var(--space-4);max-width:40rem}
.rail-end{margin-top:auto;display:flex;flex-direction:column;gap:var(--space-2)}
.rail .rail-end .lang{margin-top:0}
.badge-success{background:var(--success-tint);color:var(--success)}
.badge-warning{background:var(--warning-tint);color:var(--warning)}
.badge-danger{background:var(--danger-tint);color:var(--danger)}
code{font:400 13px/18px var(--font-mono);background:var(--surface-sunken);padding:0 var(--space-1);border-radius:var(--radius-sm)}
table{width:100%;border-collapse:collapse;background:var(--surface-raised);border:1px solid var(--border);border-radius:var(--radius-md);overflow:hidden;margin-bottom:var(--space-6)}
th,td{text-align:left;padding:var(--space-2) var(--space-3);border-bottom:1px solid var(--border);vertical-align:top}
th{font-size:13px;line-height:18px;font-weight:600;color:var(--ink-muted);background:var(--surface-sunken)}
tbody tr:last-child td{border-bottom:0}
.num{text-align:right;font-variant-numeric:tabular-nums}
.empty{color:var(--ink-muted);background:var(--surface-raised);border:1px dashed var(--border);border-radius:var(--radius-md);padding:var(--space-6);text-align:center}
.form{max-width:36rem;margin-top:var(--space-6)}
.form h2{margin-top:0}
.field{display:flex;flex-direction:column;gap:var(--space-1);margin-bottom:var(--space-4)}
label{font-weight:600}
.hint{margin:0;font-size:13px;line-height:18px;color:var(--ink-muted)}
input,select{font:inherit;color:var(--ink);background:var(--surface-raised);border:1px solid var(--border-control);border-radius:var(--radius-md);padding:var(--space-2) var(--space-3);min-height:40px}
input[aria-invalid="true"]{border-color:var(--danger)}
.error{margin:0;color:var(--danger);font-size:13px;line-height:18px}
button{font:600 15px/22px var(--font-sans);color:var(--primary-on);background:var(--primary);border:0;border-radius:var(--radius-md);padding:var(--space-2) var(--space-4);min-height:40px;cursor:pointer}
.alert{background:var(--danger-tint);color:var(--ink);border-left:4px solid var(--danger);border-radius:var(--radius-sm);padding:var(--space-3) var(--space-4);margin-top:var(--space-6);max-width:36rem}
.filters{display:flex;flex-wrap:wrap;gap:var(--space-3);align-items:flex-end;margin:var(--space-4) 0}
.filters .field{margin-bottom:0}
.kpis{display:flex;flex-wrap:wrap;gap:var(--space-4);margin:var(--space-6) 0}
.kpi{display:flex;flex-direction:column;min-width:10rem;text-decoration:none;color:var(--ink)}
.kpi-value{font:600 32px/40px var(--font-sans);font-variant-numeric:tabular-nums}
.kpi-label{color:var(--ink-muted)}
.kpi-warning{border-color:var(--warning);background:var(--warning-tint)}
.kpi-note{font-size:13px;line-height:18px;color:var(--warning);margin-top:var(--space-1)}
.facts{display:grid;grid-template-columns:max-content 1fr;gap:var(--space-2) var(--space-6);margin:var(--space-4) 0}
.facts dt{color:var(--ink-muted)}
.facts dd{margin:0}
textarea{font:400 15px/22px var(--font-sans);color:var(--ink);background:var(--surface-raised);border:1px solid var(--border-control);border-radius:var(--radius-md);padding:var(--space-2) var(--space-3);width:100%;resize:vertical}
input[readonly],textarea[readonly]{background:var(--surface-sunken)}
.actions{display:flex;flex-wrap:wrap;gap:var(--space-3);align-items:center}
a.button{display:inline-flex;align-items:center;font:600 15px/22px var(--font-sans);color:var(--primary-on);background:var(--primary);border-radius:var(--radius-md);padding:var(--space-2) var(--space-4);min-height:40px;text-decoration:none}
.button-secondary,a.button-secondary{background:var(--surface-raised);color:var(--primary);border:1px solid var(--border-control)}
.button-danger,a.button-danger{background:var(--danger);color:var(--primary-on)}
.alert-success{background:var(--success-tint);border-left-color:var(--success)}
.alert-warning{background:var(--warning-tint);border-left-color:var(--warning)}
form.inline{display:inline-flex;gap:var(--space-2);align-items:center;margin:0}
form.inline select{min-height:36px;padding:var(--space-1) var(--space-2)}
form.inline button{min-height:36px;padding:var(--space-1) var(--space-3);font-size:13px}
.row-actions{display:flex;gap:var(--space-3);align-items:center;justify-content:flex-end;flex-wrap:wrap}
.page-head{display:flex;justify-content:space-between;align-items:center;gap:var(--space-4);flex-wrap:wrap}
.nowrap{white-space:nowrap}
.visually-hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.notice h1{color:var(--danger)}
@media (max-width:720px){.layout{grid-template-columns:1fr}.rail{flex-direction:row;flex-wrap:wrap;align-items:center}.rail .brand{margin:0 var(--space-4) 0 0}.rail .lang{margin:0 0 0 auto}main{padding:var(--space-4)}}`;
