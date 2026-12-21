// Standard CSS is compiled into SDK style maps by both build and test pipelines.
export const STARTER_STYLES = `.shell { padding: 24px; color: #e6edf3; background: #101820; min-height: 100vh; box-sizing: border-box; font-family: system-ui, sans-serif; }
.panel { padding: 20px; background: #1b2936; border: 1px solid #344657; border-radius: 12px; min-width: 0; overflow-wrap: anywhere; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: 16px; margin-top: 20px; }
.stack { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; margin-top: 20px; }
.editor { display: block; width: 100%; box-sizing: border-box; min-height: 200px; padding: 12px; color: #e6edf3; background: #101820; border: 1px solid #607789; border-radius: 8px; resize: vertical; }
.button { padding: 10px 18px; margin-top: 12px; color: #ffffff; background: #2563a6; border: 1px solid #6aa8df; border-radius: 8px; cursor: pointer; }
.result { white-space: pre-wrap; overflow-wrap: anywhere; min-height: 56px; padding: 12px; background: #101820; border-radius: 8px; }
.muted { color: #b4c5d4; line-height: 1.6; }
`;

// Keep authored notifications on the same surface as the blank starter.
// Scope defaults to SDK slots so custom controls retain their own styles.
export const BLANK_STYLES = STARTER_STYLES + `
.shell { --fdo-ui-background: #1b2936; --fdo-ui-color: #e6edf3; --fdo-ui-info-color: #405369; --fdo-ui-radius: 12px; }
.shell [data-role="refresh-status"] { padding: 10px 16px; color: white; background: #007568; border: 1px solid #339689; border-radius: 8px; font-weight: 600; }
.shell [data-role="status"] { color: #b9cadb; line-height: 1.5; margin: 12px 0 20px; }
.shell .fdo-ui-toast-region { gap: 12px; margin: 16px 0; }
.shell .fdo-ui-toast:not([hidden]) { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 6px 16px; width: 100%; max-width: 32rem; }
.shell .fdo-ui-toast__title { font-weight: 650; }
.shell .fdo-ui-toast__message { grid-column: 1; color: #c4d3e2; line-height: 1.5; }
.shell .fdo-ui-toast__progress { grid-column: 1; }
.shell button[data-fdo-ui-toast-region], .shell .fdo-ui-toast__dismiss { padding: 8px 14px; min-height: 36px; border: 1px solid #546a80; border-radius: 8px; font: inherit; font-size: 14px; color: #e6edf3; background: #203040; cursor: pointer; }
.shell .fdo-ui-toast__dismiss { grid-column: 2; grid-row: 1 / span 2; color: #79e1cd; }
.shell button[data-fdo-ui-toast-region] { margin: 0 10px 10px 0; }
.shell button[data-fdo-ui-toast-region]:disabled { color: #b9cadb; background: #192531; opacity: 1; cursor: default; }
.shell button[data-fdo-ui-toast-region] + span[role="status"]:not(:empty) { display: inline-block; margin: 0 16px 10px 0; color: #cfbeff; font-size: 14px; line-height: 1.5; }
.shell button[data-fdo-ui-toast-region]:enabled:hover, .shell .fdo-ui-toast__dismiss:hover, .shell [data-role="refresh-status"]:hover { background: #105c55; color: white; }
.shell button:focus-visible { outline: 2px solid #73ddcd; outline-offset: 2px; }
@media (max-width: 440px) {
    .shell .fdo-ui-toast:not([hidden]) { grid-template-columns: minmax(0, 1fr); }
    .shell .fdo-ui-toast__dismiss { grid-column: 1; grid-row: auto; margin-top: 6px; }
}
`;
