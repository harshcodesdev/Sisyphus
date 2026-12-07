globalThis.SisyphusPanelStyle = `
:host{all:initial;position:fixed;inset:18px 18px 18px auto;z-index:2147483647;width:min(380px,calc(100vw - 36px));font:14px/1.45 system-ui,sans-serif;color:#182e25;color-scheme:light}
*{box-sizing:border-box} [hidden]{display:none!important}
.shell{height:100%;max-height:760px;display:grid;grid-template-rows:auto minmax(0,1fr) auto;border:1px solid #d9e7df;border-radius:24px;overflow:hidden;background:radial-gradient(ellipse at top left,#f9f4db,transparent 38%),radial-gradient(ellipse at top right,#d1e8e9,transparent 50%),#f7faf7;box-shadow:0 24px 75px #132e3450;animation:arrive .28s cubic-bezier(.18,.75,.25,1)}
@keyframes arrive{from{opacity:0;transform:translateX(14px) scale(.98)}to{opacity:1;transform:none}}
header{display:flex;gap:10px;align-items:center;justify-content:space-between;padding:15px 18px;border-bottom:1px solid #dce7e1}
.brand{display:flex;align-items:center;gap:9px;font:21px Georgia;margin:0}.mark{display:grid;place-items:center;background:#174736;color:#e3f0e8;width:28px;height:28px;border-radius:9px;font:700 19px Georgia}
main{overflow:auto;overscroll-behavior:contain;padding:16px 18px 20px}h1{font:32px/1.04 Georgia;margin:0 0 7px;letter-spacing:-.035em}h2{font:22px/1.15 Georgia;margin:0 0 6px}
p,summary{margin:0} .muted{color:#51645b}.small{font-size:12px}.eyebrow{font-size:10px;text-transform:uppercase;letter-spacing:.1em;font-weight:700;color:#456c5c}
.card{background:#fff;border:1px solid #dce7e0;border-radius:16px;padding:12px;margin-top:12px}.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.spread{justify-content:space-between}
button,.button{appearance:none;display:inline-flex;align-items:center;justify-content:center;min-height:36px;padding:7px 12px;background:#fff;border:1px solid #d6e3db;border-radius:20px;font:600 13px system-ui;color:#193a2c;text-decoration:none;cursor:pointer;transition:background .16s,transform .16s}
button:hover,.button:hover{background:#eef5ed}button:active{transform:scale(.97)}button:disabled{opacity:.5;cursor:default}.primary{background:#174a38;border-color:#174a38;color:#fff}.primary:hover{background:#27684f}.icon{border:0;background:#ffffff80;min-width:34px;padding:0;font-size:21px}.link{border:0;background:transparent;color:#225441;text-decoration:underline;text-underline-offset:3px;padding:3px;min-height:28px}
:focus-visible{outline:2px solid #317b5f;outline-offset:2px}
label{display:block;font-size:12px;font-weight:650;margin-top:7px}input:not([type=checkbox]),textarea,select{width:100%;border:1px solid #d4e2da;border-radius:9px;padding:7px 8px;margin-top:3px;font:inherit;color:#183b2e;background:#f7faf7}
input[type=checkbox]{accent-color:#196549} textarea{resize:vertical;min-height:72px}
.status{margin:12px 0 2px;padding:9px 11px;background:#eaf3eb;border-radius:10px;font-size:12px;color:#2e5545}.status.error{background:#f9eeea;color:#81362b}
.progress{display:grid;grid-template-columns:repeat(3,1fr);gap:4px;margin-top:12px}.progress span{padding:5px 2px;text-align:center;border-radius:8px;background:#edf1ed;color:#52615b;font-size:11px}.progress span.current{background:#d6e9dc;color:#194f3a;font-weight:700}
.review{margin-top:10px}.answer{padding:9px 0;border-top:1px solid #e8eeea}.answer:first-of-type{margin-top:8px}.answer label{margin:0}.manual{margin:8px 0 0;padding-left:16px}
summary{cursor:pointer;color:#315743;font-weight:630}.subtle{margin-top:7px}.footer{display:flex;gap:7px;justify-content:flex-end;align-items:center;padding:10px 14px;background:#fff;border-top:1px solid #dce7e0;flex-wrap:wrap}
.launcher{position:fixed;bottom:22px;right:20px;box-shadow:0 8px 24px #193f3845;background:#194736;color:white;border-color:#194736}.launcher:hover{background:#27684f}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
`;
