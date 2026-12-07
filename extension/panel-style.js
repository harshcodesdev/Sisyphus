globalThis.SisyphusPanelStyle = `
:host{all:initial;position:fixed;inset:18px 18px auto auto;z-index:2147483647;width:min(322px,calc(100vw - 36px));font:14px/1.45 system-ui,sans-serif;color:#182e25;color-scheme:light}
*{box-sizing:border-box}[hidden]{display:none!important}
.shell{display:grid;border:1px solid #d8e4dc;border-radius:20px;overflow:hidden;background:radial-gradient(ellipse at top left,#f8f2db,transparent 52%),radial-gradient(ellipse at top right,#d1e8e9,transparent 56%),#fcfdfb;box-shadow:0 20px 65px #132e3433;animation:arrive .25s cubic-bezier(.18,.75,.25,1)}
@keyframes arrive{from{opacity:0;transform:translateX(9px) scale(.98)}to{opacity:1;transform:none}}
header{display:flex;gap:12px;align-items:center;justify-content:space-between;padding:13px 14px 11px}
.brand{display:flex;align-items:center;gap:8px;font:20px Georgia;margin:0}.mark{background:#174736;width:24px;height:24px;border-radius:7px}
main{padding:5px 15px 13px;max-height:calc(100dvh - 136px);overflow:auto;overscroll-behavior:contain}
h1{font:26px/1.06 Georgia;margin:0 0 3px;overflow-wrap:anywhere}.company{color:#50645a;font-size:12px;margin:0}
button{appearance:none;min-height:35px;padding:7px 12px;background:#ffffffaa;border:1px solid #d6e3db;border-radius:19px;font:600 13px system-ui;color:#193a2c;cursor:pointer;transition:background .15s,transform .15s}
button:hover{background:#eaf3ea}button:active{transform:scale(.97)}button:disabled{opacity:.62;cursor:default}.primary{background:#174a38;border-color:#174a38;color:#fff}.primary:hover{background:#27684f}.close{min-width:29px;min-height:29px;padding:0;font-size:19px;border:0}
:focus-visible{outline:2px solid #317b5f;outline-offset:2px}
.work{display:flex;align-items:center;gap:8px;margin:10px 0 0;padding:7px 8px;border-radius:8px;background:#eaf3eb;color:#2e5545;font-size:12px}.work p{margin:0}.work[data-tone=error]{background:#f9eeea;color:#81362b}
.work i{display:none}.work[data-tone=working] i{display:block;width:11px;height:11px;flex:none;border:2px solid #91b9a2;border-top-color:#194736;border-radius:50%;animation:spin .75s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}
details{margin-top:8px;font-size:12px;color:#486055}summary{cursor:pointer}ul{padding-left:19px;margin:4px 0 0}
.activity ol{list-style:none;margin:5px 0 0;padding:0;max-height:140px;overflow:auto;overscroll-behavior:contain}
.activity li{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:8px;padding:5px 0 5px 13px;position:relative;border-bottom:1px solid #dce7df}
.activity li::before{content:'';position:absolute;left:1px;width:6px;height:6px;border-radius:50%;background:#509477}
.activity li[data-state=running]::before{background:#a27338;animation:pulse 1s ease-in-out infinite alternate}
.activity li[data-state=failed]::before{background:#ad634f}.activity li span:last-child{font-size:11px;color:#50675b}
@keyframes pulse{to{opacity:.35}}
footer{display:grid;grid-template-columns:1.28fr 1fr;gap:7px;padding:10px 13px;background:#ffffffe0;border-top:1px solid #e0e9e1}
.launcher{position:fixed;bottom:22px;right:20px;pointer-events:auto;box-shadow:0 8px 24px #193f3845;background:#194736;color:white;border-color:#194736}.launcher:hover{background:#27684f}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
`;
