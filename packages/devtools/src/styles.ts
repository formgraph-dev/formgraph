export const DEVTOOLS_STYLES = `
.fg-devtools {
  --fg-dt-bg: #0f172a;
  --fg-dt-surface: #1e293b;
  --fg-dt-surface-alt: #172033;
  --fg-dt-border: #334155;
  --fg-dt-text: #e2e8f0;
  --fg-dt-muted: #94a3b8;
  --fg-dt-accent: #38bdf8;
  --fg-dt-ok: #34d399;
  --fg-dt-warn: #fbbf24;
  --fg-dt-err: #f87171;
  --fg-dt-badge-bg: #263449;
  --fg-dt-font: ui-sans-serif, system-ui, -apple-system, sans-serif;
  --fg-dt-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;

  font-family: var(--fg-dt-font);
  font-size: 12px;
  line-height: 1.45;
  color: var(--fg-dt-text);
  background: var(--fg-dt-bg);
  border: 1px solid var(--fg-dt-border);
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  min-height: 360px;
  overflow: hidden;
  box-sizing: border-box;
}

.fg-devtools[data-theme="light"] {
  --fg-dt-bg: #ffffff;
  --fg-dt-surface: #f8fafc;
  --fg-dt-surface-alt: #f1f5f9;
  --fg-dt-border: #cbd5e1;
  --fg-dt-text: #0f172a;
  --fg-dt-muted: #475569;
  --fg-dt-accent: #0284c7;
  --fg-dt-ok: #059669;
  --fg-dt-warn: #b45309;
  --fg-dt-err: #dc2626;
  --fg-dt-badge-bg: #e2e8f0;
}

.fg-devtools *, .fg-devtools *::before, .fg-devtools *::after {
  box-sizing: border-box;
}

.fg-dt-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  background: var(--fg-dt-surface);
  border-bottom: 1px solid var(--fg-dt-border);
}

.fg-dt-title-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.fg-dt-title {
  font-weight: 600;
  font-size: 13px;
}

.fg-dt-meta {
  font-family: var(--fg-dt-mono);
  font-size: 11px;
  color: var(--fg-dt-muted);
}

.fg-dt-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.fg-dt-btn {
  appearance: none;
  border: 1px solid var(--fg-dt-border);
  background: var(--fg-dt-surface-alt);
  color: var(--fg-dt-text);
  font: inherit;
  font-size: 11px;
  padding: 4px 8px;
  border-radius: 4px;
  cursor: pointer;
}

.fg-dt-btn:hover {
  border-color: var(--fg-dt-accent);
}

.fg-dt-btn[aria-pressed="true"],
.fg-dt-btn[data-active="true"] {
  border-color: var(--fg-dt-accent);
  color: var(--fg-dt-accent);
}

.fg-dt-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--fg-dt-badge-bg);
  font-family: var(--fg-dt-mono);
  font-size: 10px;
  font-weight: 600;
}

.fg-dt-badge[data-tone="ok"] { color: var(--fg-dt-ok); }
.fg-dt-badge[data-tone="warn"] { color: var(--fg-dt-warn); }
.fg-dt-badge[data-tone="err"] { color: var(--fg-dt-err); }
.fg-dt-badge[data-tone="accent"] { color: var(--fg-dt-accent); }
.fg-dt-badge[data-tone="muted"] { color: var(--fg-dt-muted); }

.fg-dt-tabs {
  display: flex;
  gap: 2px;
  padding: 0 12px;
  background: var(--fg-dt-surface);
  border-bottom: 1px solid var(--fg-dt-border);
}

.fg-dt-tab {
  appearance: none;
  border: none;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--fg-dt-muted);
  font: inherit;
  font-weight: 500;
  padding: 7px 10px;
  cursor: pointer;
}

.fg-dt-tab[aria-selected="true"] {
  color: var(--fg-dt-accent);
  border-bottom-color: var(--fg-dt-accent);
}

.fg-dt-body {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.fg-dt-banner {
  padding: 8px 12px;
  background: var(--fg-dt-surface-alt);
  border-bottom: 1px solid var(--fg-dt-border);
  font-size: 11px;
}

.fg-dt-banner[data-tone="err"] { color: var(--fg-dt-err); }
.fg-dt-banner[data-tone="warn"] { color: var(--fg-dt-warn); }

.fg-dt-split {
  display: grid;
  grid-template-columns: minmax(220px, 1fr) minmax(260px, 1.4fr);
  flex: 1 1 auto;
  min-height: 280px;
}

.fg-dt-pane {
  padding: 10px 12px;
  overflow: auto;
  min-height: 0;
}

.fg-dt-pane + .fg-dt-pane {
  border-left: 1px solid var(--fg-dt-border);
}

.fg-dt-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
}

.fg-dt-input, .fg-dt-select {
  background: var(--fg-dt-surface);
  color: var(--fg-dt-text);
  border: 1px solid var(--fg-dt-border);
  border-radius: 4px;
  padding: 4px 8px;
  font: inherit;
  font-size: 11px;
  flex: 1 1 120px;
}

.fg-dt-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.fg-dt-row {
  width: 100%;
  text-align: left;
  appearance: none;
  border: 1px solid transparent;
  background: var(--fg-dt-surface);
  color: var(--fg-dt-text);
  border-radius: 4px;
  padding: 6px 8px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font: inherit;
}

.fg-dt-row:hover {
  border-color: var(--fg-dt-border);
}

.fg-dt-row[data-selected="true"] {
  border-color: var(--fg-dt-accent);
  background: var(--fg-dt-surface-alt);
}

.fg-dt-path {
  font-family: var(--fg-dt-mono);
  font-size: 11px;
  word-break: break-all;
}

.fg-dt-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  align-items: center;
}

.fg-dt-section {
  margin-bottom: 12px;
}

.fg-dt-section-title {
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--fg-dt-muted);
  margin: 0 0 6px;
}

.fg-dt-pre {
  margin: 0;
  padding: 8px;
  border-radius: 4px;
  background: var(--fg-dt-surface);
  border: 1px solid var(--fg-dt-border);
  font-family: var(--fg-dt-mono);
  font-size: 11px;
  white-space: pre-wrap;
  word-break: break-word;
  overflow: auto;
  max-height: 200px;
}

.fg-dt-empty {
  color: var(--fg-dt-muted);
  font-style: italic;
  padding: 12px 0;
}

.fg-dt-kv {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 4px 12px;
  font-size: 11px;
}

.fg-dt-kv dt {
  color: var(--fg-dt-muted);
}

.fg-dt-kv dd {
  margin: 0;
  font-family: var(--fg-dt-mono);
}

.fg-dt-event {
  border: 1px solid var(--fg-dt-border);
  background: var(--fg-dt-surface);
  border-radius: 4px;
  padding: 6px 8px;
}

.fg-dt-event summary {
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-family: var(--fg-dt-mono);
  font-size: 11px;
}
`;
