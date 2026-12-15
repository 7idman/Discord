export function esc(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const ICONS = {
  overview:
    '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  servers:
    '<rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/><path d="M7 7h.01M7 17h.01"/>',
  logs:
    '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  settings:
    '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  guide:
    '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  bolt: '<path d="M13 3L5 13h6l-1 8 8-10h-6z"/>',
  logout:
    '<path d="M9 4H6a2 2 0 00-2 2v12a2 2 0 002 2h3"/><path d="M16 8l4 4-4 4M20 12H9"/>',
  refresh:
    '<path d="M20 11a8 8 0 10-2.3 5.7"/><path d="M20 4v7h-7"/>',
  search:
    '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4-4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17h.01"/>',
  external:
    '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v4a2 2 0 01-2 2H6a2 2 0 01-2-2V8a2 2 0 012-2h4"/>',
  shield:
    '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/>',
  bell:
    '<path d="M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 01-3.46 0"/>',
};

export function icon(name, extraClass = "") {
  return `<svg class="i${extraClass ? ` ${esc(extraClass)}` : ""}" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name] || ""}</svg>`;
}

const FONT_LINKS =
  '<link rel="preconnect" href="https://fonts.googleapis.com">' +
  '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>' +
  '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600&display=swap">';

export const CSS = `
:root{
  --font:Poppins,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;
  --mono:ui-monospace,SFMono-Regular,"SF Mono",Menlo,Consolas,"Liberation Mono",monospace;
  --paper:#f2f0e8;--card:#fbfaf6;--well:#f5f3eb;--white:#fff;
  --ink:#0d1310;--ink-2:#38413b;--ink-3:#5a645d;
  --line:rgba(13,19,16,.1);--line-2:rgba(13,19,16,.2);
  --night:#0d1310;--night-2:#151d18;--night-3:#1d2721;--night-line:rgba(255,255,255,.09);--night-ink:#eef0e9;--night-mute:#9ca89f;
  --ev:#1b5e3a;--ev-deep:#124428;--ev-tint:#e1eee6;--ev-soft:#edf5f0;--ev-bright:#53b985;
  --amber:#92560a;--amber-tint:#f8e9c8;--amber-bright:#eab04a;
  --red:#a3372a;--red-tint:#f7dfda;--red-bright:#ee8a7b;
  --r1:6px;--r2:10px;--r3:14px;--r4:20px;--r5:24px;
  --ring:0 0 0 1px rgba(0,0,0,.06),0 1px 2px -1px rgba(0,0,0,.06),0 2px 4px rgba(0,0,0,.04);
  --rail:15rem;--bar-h:4.5rem;
  --ease:cubic-bezier(.2,.7,.2,1);
}
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%;scroll-padding-top:5rem;overflow-x:clip}
body{margin:0;background:var(--paper);color:var(--ink);font:400 14px/1.6 var(--font);-webkit-font-smoothing:antialiased;overflow-wrap:anywhere;overflow-x:clip;min-width:0}
h1,h2,h3,h4,p,dl,dd,figure,ul,ol{margin:0}
ul,ol{padding:0;list-style:none}
button,input,select,textarea{font:inherit;color:inherit}
a{color:var(--ev);text-underline-offset:3px}
code,.mono{font-family:var(--mono);font-size:.92em}
.num{font-variant-numeric:tabular-nums}
[hidden]{display:none!important}
.sr-only,.visually-hidden:where(:not(:focus-within,:active)){position:absolute!important;width:1px!important;height:1px!important;margin:-1px!important;padding:0!important;overflow:hidden!important;clip-path:inset(50%)!important;white-space:nowrap!important;border:0!important}
.skip{position:fixed;left:12px;top:-60px;z-index:100;background:var(--night);color:var(--night-ink);padding:10px 16px;border-radius:var(--r2);text-decoration:none;transition:top .15s var(--ease)}
.skip:focus{top:12px}
:focus-visible{outline:2px solid var(--ev);outline-offset:2px;border-radius:var(--r1)}
.rail :focus-visible,.band :focus-visible,.auth-side :focus-visible,.dlg :focus-visible{outline-color:var(--ev-bright)}
.i{flex:none;stroke-width:1.5}
.i-sm{width:16px;height:16px}
.is-on .i,.btn-primary .i,.btn-dark .i,[aria-current="page"] .i{stroke-width:2}

/* ── Shell ─────────────────────────────────────────── */
.cc{display:grid;grid-template-columns:var(--rail) minmax(0,1fr);min-height:100vh;min-height:100dvh}
.rail{position:sticky;top:0;height:100vh;height:100dvh;background:var(--night);color:var(--night-ink);display:flex;flex-direction:column;padding:18px 12px 14px;gap:18px;z-index:30}
.rail-brand{display:flex;align-items:center;gap:12px;padding:2px 8px}
.mark{display:grid;place-items:center;width:36px;height:36px;border-radius:var(--r2);background:var(--ev);color:#fff;flex:none}
.rail-brand b{display:block;font-weight:600;font-size:15px;line-height:1.2;letter-spacing:.01em}
.rail-brand small{display:block;color:var(--night-mute);font-size:12px;line-height:1.3}
.rail-nav{display:grid;gap:2px;align-content:start;flex:1;overflow-y:auto;overscroll-behavior:contain}
.nav{position:relative;display:flex;align-items:center;gap:12px;min-height:44px;padding:0 12px;border-radius:var(--r2);color:#c9d1ca;text-decoration:none;font-weight:400;transition:background-color .15s var(--ease),color .15s var(--ease)}
.nav[aria-current="page"]{background:var(--night-3);color:#fff;font-weight:500}
.nav[aria-current="page"]::before{content:"";position:absolute;left:-12px;top:10px;bottom:10px;width:3px;border-radius:0 3px 3px 0;background:var(--ev-bright)}
@media (hover:hover){.nav:hover{background:rgba(255,255,255,.06);color:#fff}}
.rail-foot{border-top:1px solid var(--night-line);padding:14px 8px 0;display:grid;gap:10px}
.who{display:flex;align-items:center;gap:10px;min-width:0}
.who img{width:32px;height:32px;border-radius:50%;object-fit:cover;flex:none;background:var(--night-3)}
.who-text{display:grid;gap:1px;min-width:0}
.who-text b{font-weight:500;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.who-text span{font-size:11.5px;color:var(--night-mute);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

.main{min-width:0;display:flex;flex-direction:column}
.top{position:sticky;top:0;z-index:20;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px 16px;padding:14px clamp(16px,3vw,32px);background:var(--paper);border-bottom:1px solid var(--line)}
.top-id{display:flex;align-items:center;gap:12px;flex:1 1 0;min-width:0}
.top-id .mark{display:none;width:34px;height:34px}
.eyebrow{font-size:11px;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3);line-height:1.3}
.top h1{font-size:19px;font-weight:600;line-height:1.25;letter-spacing:-.005em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.top-tools{display:flex;align-items:center;gap:8px;flex:0 1 auto;flex-wrap:wrap;max-width:100%}
.content{padding:clamp(16px,3vw,32px);padding-top:clamp(18px,2.4vw,28px);width:100%;max-width:1280px;display:grid;gap:clamp(16px,2vw,24px);align-content:start;min-width:0}
.view{display:grid;grid-template-columns:minmax(0,1fr);gap:clamp(16px,2vw,24px);align-content:start;min-width:0;animation:view-in .22s var(--ease)}
.view:focus{outline:none}
.view-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;min-width:0}
.view-head h2{font-size:22px;font-weight:600;line-height:1.25;letter-spacing:-.01em}
.view-head p{color:var(--ink-3);max-width:65ch;margin-top:4px}

/* ── Surfaces ──────────────────────────────────────── */
.panel{background:var(--card);border:1px solid transparent;border-radius:var(--r4);box-shadow:var(--ring);padding:clamp(16px,2vw,22px);min-width:0;max-width:100%}
.panel-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:14px;flex-wrap:wrap;min-width:0}
.panel h3{font-size:15px;font-weight:600;line-height:1.35}
.panel .sub{color:var(--ink-3);font-size:13px;margin-top:2px}
.grid{display:grid;gap:clamp(16px,2vw,24px);min-width:0}
.cols-2{grid-template-columns:repeat(2,minmax(0,1fr))}
.cols-main{grid-template-columns:minmax(0,1.45fr) minmax(0,1fr)}
.cols-2>*,.cols-main>*{min-width:0}
.stack{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;align-content:start;min-width:0}
.rule{border:0;border-top:1px solid var(--line);margin:16px 0}
.note{font-size:13px;color:var(--ink-3)}
.well{background:var(--well);border-radius:var(--r3);padding:14px 16px;font-size:13px}
.well.amber{background:var(--amber-tint);color:#5c3606}
.well.ev{background:var(--ev-soft);color:var(--ev-deep)}
.well.red{background:var(--red-tint);color:var(--red)}
.banner{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;padding:14px 18px;border-radius:var(--r4);background:var(--amber-tint);color:#5c3606;box-shadow:var(--ring);font-size:13.5px}
.banner b{display:block;font-weight:600}
.banner.err{background:var(--red-tint);color:var(--red)}

/* ── Status band (dark instrument panel) ───────────── */
.band{container-type:inline-size;background:var(--night);color:var(--night-ink);border-radius:var(--r5);padding:8px}
.band-in{background:var(--night-2);border-radius:16px;display:grid;grid-template-columns:minmax(0,1fr);overflow:hidden}
.readouts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
.ro{padding:16px 18px;border-bottom:1px solid var(--night-line);min-width:0}
.ro:nth-child(odd){border-right:1px solid var(--night-line)}
.ro:nth-last-child(-n+2){border-bottom:0}
.ro dt{font-size:11px;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--night-mute)}
.ro dd{font-size:20px;font-weight:500;line-height:1.3;margin-top:4px;display:flex;align-items:center;gap:10px;min-width:0}
.ro small{display:block;color:var(--night-mute);font-size:12px;margin-top:2px;line-height:1.4}
.ro dd span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.spark{padding:16px 18px 14px;border-top:1px solid var(--night-line);min-width:0}
.spark figcaption{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;font-size:12px;color:var(--night-mute);margin-bottom:10px}
.spark figcaption b{color:var(--night-ink);font-weight:500}
@container (min-width:720px){
  .band-in{grid-template-columns:minmax(0,1fr) minmax(0,1.15fr)}
  .spark{border-top:0;border-left:1px solid var(--night-line)}
}
.dot{position:relative;display:inline-block;width:10px;height:10px;border-radius:50%;background:var(--night-mute);flex:none}
[data-state="online"] .dot,.dot[data-state="online"]{background:var(--ev-bright)}
[data-state="connecting"] .dot,.dot[data-state="connecting"]{background:var(--amber-bright)}
[data-state="offline"] .dot,.dot[data-state="offline"],[data-state="error"] .dot,.dot[data-state="error"]{background:var(--red-bright)}
[data-state="online"] .dot::after{content:"";position:absolute;inset:0;border-radius:50%;background:inherit;animation:ping 2.2s var(--ease) infinite}
.bars{display:flex;align-items:flex-end;gap:3px;height:88px}
.bars>i{position:relative;flex:1 1 0;min-width:2px;height:var(--h,0%);border-radius:3px 3px 1px 1px;background:var(--ev-bright);transform-origin:bottom;animation:rise .45s var(--ease) both;animation-delay:calc(var(--i,0)*14ms)}
.bars>i[data-k="zero"]{height:3px;background:var(--night-3);opacity:.9}
.axis{display:flex;justify-content:space-between;font-size:11px;color:var(--night-mute);margin-top:6px;font-variant-numeric:tabular-nums}

/* ── Controls & Forms ──────────────────────────────── */
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:42px;padding:0 16px;max-width:100%;border-radius:var(--r2);border:1px solid transparent;background:var(--card);color:var(--ink);font-weight:500;font-size:14px;line-height:1.2;cursor:pointer;text-decoration:none;white-space:nowrap;box-shadow:var(--ring);transition:background-color .15s var(--ease),color .15s var(--ease),border-color .15s var(--ease),opacity .15s var(--ease)}
.btn-primary{background:var(--ev);color:#fff;box-shadow:none}
.btn-dark{background:var(--night);color:var(--night-ink);box-shadow:none}
.btn-quiet{background:transparent;box-shadow:none;border-color:var(--line-2)}
.btn-danger{background:var(--red-tint);color:var(--red);box-shadow:none}
.btn-sm{min-height:36px;padding:0 12px;font-size:13px}
@media (hover:hover){
  .btn:hover:not(:disabled){border-color:var(--line-2)}
  .btn-primary:hover:not(:disabled){background:var(--ev-deep)}
  .btn-dark:hover:not(:disabled){background:var(--night-3)}
  .btn-danger:hover:not(:disabled){background:#f1cbc4}
  .btn-quiet:hover:not(:disabled){background:rgba(13,19,16,.04)}
}
.btn:active:not(:disabled){transform:translateY(1px)}
.btn:disabled{opacity:.5;cursor:not-allowed;transform:none}
.btn.is-busy{pointer-events:none;opacity:.8}
.btn.is-busy::before{content:"";width:14px;height:14px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:spin .7s linear infinite}
.actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}

.field{display:grid;gap:6px}
.field>label{font-size:13px;font-weight:500}
.hint{font-size:12px;color:var(--ink-3);line-height:1.45}
.input,.select{width:100%;min-height:46px;padding:0 14px;font-size:max(1rem,1em);border-radius:var(--r2);border:1px solid var(--line-2);background:var(--white);color:var(--ink);transition:border-color .15s var(--ease),box-shadow .15s var(--ease)}
.input::placeholder{color:#7b857e}
.input:focus,.select:focus{outline:none;border-color:var(--ev);box-shadow:0 0 0 3px rgba(27,94,58,.18)}
.input:user-invalid,.input[aria-invalid="true"],.select[aria-invalid="true"]{border-color:var(--red)}
.input.mono{font-family:var(--mono)}
.input-row{display:flex;gap:8px;align-items:stretch}
.input-row .input{flex:1 1 auto;min-width:0}
.input-row .btn{flex:none}
.error-msg{display:none;color:var(--red);font-size:12.5px}
.field:has(:is(:user-invalid,.user-invalid-fallback,[aria-invalid="true"])) .error-msg{display:block}
.field:has(:is(:user-invalid,.user-invalid-fallback,[aria-invalid="true"])) .input{border-color:var(--red)}
.select{appearance:none;background-image:linear-gradient(45deg,transparent 50%,var(--ink-3) 50%),linear-gradient(135deg,var(--ink-3) 50%,transparent 50%);background-position:calc(100% - 20px) 50%,calc(100% - 15px) 50%;background-size:5px 5px;background-repeat:no-repeat;padding-right:36px}
.form-grid{display:grid;gap:14px;grid-template-columns:repeat(2,minmax(0,1fr))}
.form-grid .wide{grid-column:1/-1}
.form-msg{font-size:13px;min-height:20px}
.form-msg.err{color:var(--red)}
.form-msg.ok{color:var(--ev)}
@media (pointer:coarse){.input,.select{min-height:50px}}

.toggles{display:grid}
.toggle{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:14px 0;border-top:1px solid var(--line);cursor:pointer}
.toggle:first-child{border-top:0}
.toggle b{display:block;font-weight:500;font-size:14px}
.toggle small{display:block;color:var(--ink-3);font-size:12.5px;line-height:1.45;margin-top:2px;max-width:60ch}
.sw{appearance:none;-webkit-appearance:none;flex:none;position:relative;width:44px;height:26px;border-radius:13px;background:#c9cdc6;border:0;cursor:pointer;transition:background-color .18s var(--ease);margin:0}
.sw::after{content:"";position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.3);transition:transform .18s var(--ease)}
.sw:checked{background:var(--ev)}
.sw:checked::after{transform:translateX(18px)}
.sw:focus-visible{outline:2px solid var(--ev);outline-offset:3px}

/* ── Chips, Pills, Progress, Lists ─────────────────── */
.chip{display:inline-flex;align-items:center;gap:6px;min-height:28px;padding:0 10px;border-radius:999px;background:var(--well);border:1px solid var(--line);font-size:12px;font-weight:500;white-space:nowrap;line-height:1}
.chip.mono{font-family:var(--mono)}
.chip.ev{background:var(--ev-tint);border-color:transparent;color:var(--ev-deep)}
.chip.amber{background:var(--amber-tint);border-color:transparent;color:#5c3606}
.chip.red{background:var(--red-tint);border-color:transparent;color:var(--red)}
.pill{display:inline-flex;align-items:center;gap:8px;min-height:34px;padding:0 12px 0 10px;border-radius:999px;background:var(--night);color:var(--night-ink);font-size:12.5px;font-weight:500;white-space:nowrap;line-height:1}
.pill .dot{width:9px;height:9px}
.progress{height:8px;border-radius:4px;background:var(--well);overflow:hidden}
.progress i{display:block;height:100%;width:0;background:var(--ev);border-radius:4px;transition:width .35s var(--ease)}
.progress-row{display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px 12px;font-size:12.5px;color:var(--ink-3);margin-bottom:6px;font-variant-numeric:tabular-nums}

.server-list{display:grid;grid-template-columns:minmax(0,1fr);min-width:0;width:100%}
.server-row{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px 12px;padding:12px 0;border-top:1px solid var(--line);min-width:0;max-width:100%}
.server-row:first-child{border-top:0}
.server-meta{display:flex;align-items:center;gap:12px;flex:1 1 min(100%,200px);min-width:0;max-width:100%}
.server-icon{width:38px;height:38px;border-radius:var(--r2);background:var(--well);display:grid;place-items:center;font-weight:600;color:var(--ink-2);flex:none;overflow:hidden;border:1px solid var(--line)}
.server-icon img{width:100%;height:100%;object-fit:cover;display:block}
.server-name{flex:1 1 0;min-width:0}
.server-name b{display:block;font-weight:500;font-size:14px;line-height:1.35;overflow-wrap:anywhere;word-break:break-word}
.server-name span{display:block;font-size:12px;color:var(--ink-3);font-family:var(--mono);overflow-wrap:anywhere;word-break:break-word}
.server-acts{display:flex;align-items:center;gap:8px;flex:0 1 auto;flex-wrap:wrap;max-width:100%}

.toolbar{display:grid;gap:12px}
.search{position:relative}
.search .i{position:absolute;left:14px;top:50%;transform:translateY(-50%);color:var(--ink-3);pointer-events:none}
.search .input{padding-left:44px}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chips button{min-height:36px;padding:0 14px;border-radius:999px;border:1px solid var(--line-2);background:var(--white);font-size:13px;cursor:pointer;transition:background-color .15s var(--ease),color .15s var(--ease),border-color .15s var(--ease)}
.chips button[aria-pressed="true"]{background:var(--night);color:var(--night-ink);border-color:var(--night);font-weight:500}
@media (hover:hover){.chips button:not([aria-pressed="true"]):hover{background:var(--ev-soft);border-color:var(--ev)}}

/* ── Responsive Table (container query -> stacked cards) ── */
.table-wrapper{overflow:auto;max-inline-size:100%;max-block-size:min(560px,72vh);container-type:inline-size;border-radius:var(--r2)}
.tbl{width:100%;border-collapse:separate;border-spacing:0;font-size:13px}
.tbl caption{text-align:left;font-size:12.5px;color:var(--ink-3);padding-bottom:8px}
.tbl thead{position:sticky;inset-block-start:0;z-index:2;background:var(--card)}
.tbl th{font-size:11px;font-weight:500;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-3);text-align:left;padding:10px 12px;border-bottom:1px solid var(--line-2);white-space:nowrap}
.tbl th:has(>button){padding:0}
.tbl th button{display:flex;align-items:center;justify-content:space-between;gap:6px;width:100%;min-height:36px;padding:10px 12px;border:0;background:transparent;font:inherit;text-transform:inherit;letter-spacing:inherit;color:inherit;text-align:left;cursor:pointer}
.tbl th button:focus-visible{outline:2px solid var(--ev);outline-offset:-2px;border-radius:var(--r1)}
.sort-ind::after{content:"↕";opacity:.4;font-size:11px}
th[aria-sort="ascending"] .sort-ind::after{content:"↑";opacity:1;color:var(--ev)}
th[aria-sort="descending"] .sort-ind::after{content:"↓";opacity:1;color:var(--ev)}
.tbl td,.tbl tbody th{padding:12px;border-bottom:1px solid var(--line);vertical-align:middle;font-weight:400;text-align:left}
.tbl tbody th{font-weight:500;position:sticky;inset-inline-start:0;background:var(--card);z-index:1}
.tbl tr:last-child td,.tbl tr:last-child th{border-bottom:0}
@container (width < 600px){
  .table-wrapper{max-block-size:none}
  .tbl,.tbl thead,.tbl tbody,.tbl tr,.tbl th,.tbl td{display:block;width:100%}
  .tbl thead{display:none}
  .tbl tbody tr{padding:12px;margin-block-end:12px;border:1px solid var(--line);border-radius:var(--r3);background:var(--white)}
  .tbl tbody th{position:static;padding:0 0 8px;border-bottom:1px solid var(--line);background:transparent}
  .tbl tbody td{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:6px 0;border:0;text-align:right}
  .tbl tbody td::before{content:attr(data-label);color:var(--ink-3);font-size:12px;text-align:left;flex:none}
}

.state{display:grid;gap:8px;place-items:start;padding:18px;border:1px dashed var(--line-2);border-radius:var(--r3);color:var(--ink-3);font-size:13px}
.state b{color:var(--ink);font-weight:500}
.state.err{border-color:var(--red);color:var(--red);background:var(--red-tint)}

/* ── Feedback & Dialogs ────────────────────────────── */
.toasts{position:fixed;right:16px;bottom:16px;z-index:60;display:grid;gap:8px;justify-items:end;pointer-events:none;max-width:calc(100vw - 32px)}
.toast{pointer-events:auto;display:flex;align-items:center;gap:10px;padding:11px 16px;border-radius:var(--r3);background:var(--night);color:var(--night-ink);font-size:13.5px;border-left:3px solid var(--ev-bright);box-shadow:0 8px 24px rgba(13,19,16,.25);animation:toast-in .22s var(--ease)}
.toast-error{border-left-color:var(--red-bright)}
.toast-warning{border-left-color:var(--amber-bright)}
.toast.out{opacity:0;transform:translateY(6px);transition:opacity .2s var(--ease),transform .2s var(--ease)}
.dlg{border:0;border-radius:var(--r4);padding:0;width:min(420px,calc(100vw - 32px));background:var(--card);color:var(--ink);box-shadow:0 24px 60px rgba(13,19,16,.35);overscroll-behavior:contain;animation:dlg-in .2s var(--ease)}
.dlg::backdrop{background:rgba(13,19,16,.55);animation:fade .2s var(--ease)}
.dlg form{display:grid;gap:14px;padding:22px}
.dlg h3{font-size:17px;font-weight:600}
.dlg p{color:var(--ink-2);font-size:13.5px}
.dlg-actions{display:flex;flex-direction:row-reverse;justify-content:flex-start;gap:8px;margin-top:4px;flex-wrap:wrap}

/* ── Auth / Landing / Guide ────────────────────────── */
.auth{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,6fr);min-height:100vh;min-height:100dvh}
.auth-side{background:var(--night);color:var(--night-ink);padding:clamp(24px,4vw,48px);display:flex;flex-direction:column;gap:28px;justify-content:space-between}
.auth-side .mark{width:40px;height:40px}
.auth-brand{display:flex;align-items:center;gap:12px;font-weight:600;font-size:16px}
.auth-side h2{font-size:clamp(24px,3vw,34px);font-weight:600;line-height:1.2;letter-spacing:-.015em;max-width:17ch}
.auth-side p{color:var(--night-mute);max-width:46ch}
.cap-list{display:grid;gap:0;border-top:1px solid var(--night-line)}
.cap-list li{display:grid;grid-template-columns:1fr auto;gap:12px;padding:12px 0;border-bottom:1px solid var(--night-line);font-size:13.5px;align-items:baseline}
.cap-list span{color:var(--night-mute);font-size:12.5px}
.auth-main{display:flex;flex-direction:column;justify-content:center;padding:clamp(24px,5vw,64px);gap:24px}
.auth-card{width:100%;max-width:480px;display:grid;gap:20px}
.auth-card h1{font-size:26px;font-weight:600;line-height:1.25;letter-spacing:-.01em}
.auth-card .lead{color:var(--ink-3)}
.auth-links{display:flex;flex-wrap:wrap;gap:8px 18px;font-size:13px}
.auth-links a{color:var(--ink-2)}
.steps{display:grid;gap:12px;counter-reset:s}
.steps li{display:grid;grid-template-columns:28px minmax(0,1fr);gap:12px;align-items:start;counter-increment:s;font-size:13.5px;color:var(--ink-2)}
.steps li::before{content:counter(s);display:grid;place-items:center;width:28px;height:28px;border-radius:50%;border:1px solid var(--line-2);font-size:12px;font-weight:600;background:var(--white);color:var(--ink)}
.guide-wrap{max-width:860px;margin:0 auto;padding:clamp(20px,4vw,44px);display:grid;gap:20px}

/* ── Motion ────────────────────────────────────────── */
@keyframes view-in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@keyframes rise{from{opacity:0;transform:scaleY(.4)}to{opacity:1;transform:none}}
@keyframes ping{0%{opacity:.55;transform:scale(.9)}80%,100%{opacity:0;transform:scale(2.4)}}
@keyframes spin{to{transform:rotate(360deg)}}
@keyframes toast-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes dlg-in{from{opacity:0;transform:translateY(8px) scale(.98)}to{opacity:1;transform:none}}
@keyframes fade{from{opacity:0}to{opacity:1}}
@media (prefers-reduced-motion:reduce){
  *,*::before,*::after{animation-duration:.001ms!important;animation-iteration-count:1!important;transition-duration:.001ms!important;scroll-behavior:auto!important}
}

/* ── Responsive ────────────────────────────────────── */
@media (max-width:1099px){
  :root{--rail:4.75rem}
  .rail{padding:16px 10px 12px;align-items:center}
  .rail-brand{padding:0}
  .rail-brand div,.nav .label,.who-text{display:none}
  .nav{width:48px;min-height:46px;justify-content:center;padding:0}
  .nav[aria-current="page"]::before{left:-10px}
  .rail-foot{padding:12px 0 0;justify-items:center}
  .cols-main,.cols-2{grid-template-columns:minmax(0,1fr)}
}
@media (max-width:699px){
  .cc{grid-template-columns:minmax(0,1fr)}
  .rail{position:fixed;inset:auto 0 0 0;height:auto;flex-direction:row;padding:6px 8px calc(6px + env(safe-area-inset-bottom));gap:0;border-top:1px solid var(--night-line);align-items:stretch}
  .rail-brand,.rail-foot{display:none}
  .rail-nav{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:2px;overflow:visible}
  .nav{width:auto;min-height:52px;flex-direction:column;gap:3px;justify-content:center;font-size:11px;padding:0 2px;text-align:center}
  .nav .label{display:block;font-size:11px;line-height:1.1;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .nav[aria-current="page"]::before{left:18%;right:18%;top:0;bottom:auto;width:auto;height:3px;border-radius:0 0 3px 3px}
  .top-id .mark{display:grid}
  .top{padding:10px 16px;gap:10px}
  .top h1{font-size:17px}
  .top-tools .btn .btn-label{display:none}
  .content{padding-bottom:calc(var(--bar-h) + 28px + env(safe-area-inset-bottom))}
  .toasts{bottom:calc(var(--bar-h) + 12px + env(safe-area-inset-bottom));right:12px;left:12px;justify-items:stretch}
  .cols-2,.form-grid{grid-template-columns:minmax(0,1fr)}
  .auth{grid-template-columns:minmax(0,1fr)}
  .auth-side{padding:20px 20px 24px;gap:16px}
  .auth-side h2{max-width:none}
  .auth-side .cap-list{display:none}
  .auth-main{padding:24px 20px 32px}
}
`;

export function documentShell({
  title,
  bodyClass = "",
  body,
  script = "",
  nonce = "",
}) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="color-scheme" content="light">
<meta name="theme-color" content="#0d1310">
<title>${esc(title)}</title>
${FONT_LINKS}
<style>${CSS}</style>
</head>
<body class="${esc(bodyClass)}">
${body}
${script ? `<script nonce="${esc(nonce)}">${script}</script>` : ""}
</body>
</html>`;
}

export function authShell({
  title,
  heading,
  lead,
  formHtml,
  footerHtml = "",
  side = {},
  script = "",
  nonce = "",
}) {
  const caps = (side.items || [])
    .map(
      ([name, detail]) =>
        `<li>${esc(name)}<span>${esc(detail)}</span></li>`,
    )
    .join("");

  const body = `
<div class="auth">
  <aside class="auth-side">
    <div class="auth-brand"><span class="mark">${icon("bolt")}</span>${esc(side.brand || "JoinWatch")}</div>
    <div class="stack">
      <h2>${esc(side.headline || "Every member join, straight to your private channel.")}</h2>
      <p>${esc(side.copy || "")}</p>
    </div>
    ${caps ? `<ul class="cap-list" aria-label="Included features">${caps}</ul>` : "<div></div>"}
  </aside>
  <main class="auth-main" id="main">
    <div class="auth-card">
      <div class="stack"><h1>${esc(heading)}</h1>${lead ? `<p class="lead">${esc(lead)}</p>` : ""}</div>
      ${formHtml}
      ${footerHtml}
    </div>
  </main>
</div>
<div class="toasts" id="toasts" aria-live="polite"></div>`;

  return documentShell({
    title,
    bodyClass: "surface-auth",
    body,
    script,
    nonce,
  });
}

export function dashboardShell({
  title,
  nav,
  identity,
  status,
  topActions = "",
  views,
  script = "",
  nonce = "",
}) {
  const navHtml = nav
    .map(
      (item) =>
        `<a class="nav" href="#${esc(item.id)}" data-nav="${esc(item.id)}" aria-label="${esc(item.label)}">${icon(item.icon)}<span class="label">${esc(item.label)}</span></a>`,
    )
    .join("");

  const viewsHtml = views
    .map(
      (view, index) =>
        `<section class="view" id="view-${esc(view.id)}" data-view="${esc(view.id)}" data-title="${esc(view.title)}" tabindex="-1" aria-labelledby="h-${esc(view.id)}"${index > 0 ? " hidden" : ""}>${view.html}</section>`,
    )
    .join("\n");

  const avatarImg = identity.avatarUrl
    ? `<img src="${esc(identity.avatarUrl)}" alt="" width="32" height="32">`
    : "";

  const body = `
<a class="skip" href="#main">Skip to content</a>
<div class="cc">
  <aside class="rail" aria-label="Control Centre navigation">
    <div class="rail-brand"><span class="mark">${icon("bolt")}</span><div><b>JoinWatch</b><small>Control Centre</small></div></div>
    <nav class="rail-nav" aria-label="Dashboard sections">${navHtml}</nav>
    <div class="rail-foot">
      <div class="who">${avatarImg}<div class="who-text"><b>${esc(identity.name)}</b><span>${esc(identity.sub)}</span></div></div>
    </div>
  </aside>
  <div class="main">
    <header class="top">
      <div class="top-id"><span class="mark">${icon("bolt")}</span><div><p class="eyebrow">Multi-Tenant Control Centre</p><h1 id="viewTitle">${esc(views[0].title)}</h1></div></div>
      <div class="top-tools">
        <span class="pill" id="topStatus" data-state="${esc(status.state)}" role="status"><i class="dot" aria-hidden="true"></i><span id="topStatusText">${esc(status.label)}</span></span>
        ${topActions}
      </div>
    </header>
    <main class="content" id="main">
      ${viewsHtml}
    </main>
  </div>
</div>
<div class="toasts" id="toasts" aria-live="polite"></div>`;

  return documentShell({
    title,
    bodyClass: "surface-dashboard",
    body,
    script,
    nonce,
  });
}
