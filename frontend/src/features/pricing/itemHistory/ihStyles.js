// Item History Master — styles, scoped under `.ihm` so nothing leaks into the
// rest of the app. Clear, confident colour coding on light surfaces.
export const IHM_CSS = `
.ihm{--ink:#0f1f4d;--mut:#5b6b8f;--bd:#e2e8f0;--a1:#2563eb;--a1d:#1d4ed8;--a1b:#dbeafe;--a1e:#93c5fd;
  --ok:#15803d;--okb:#dcfce7;--oke:#22c55e;
  --warn:#b45309;--warnb:#fef3c7;--warne:#f59e0b;
  --bad:#b91c1c;--badb:#fee2e2;--bade:#ef4444;
  --info:#1d4ed8;--infob:#dbeafe;--infoe:#3b82f6;
  --idle:#64748b;--idleb:#f1f5f9;--idlee:#94a3b8;
  color:var(--ink);font-size:13px;font-family:inherit}
.ihm-page{min-height:100vh;padding:18px 22px 32px;background:#f4f6fb}
.ihm *{box-sizing:border-box}
.ihm button{font:inherit;color:inherit;cursor:pointer;border:0;background:none}
.ihm select,.ihm input{font:inherit;color:inherit}
.ihm :focus-visible{outline:2px solid #3b82f6;outline-offset:2px}
.ihm svg.ic{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;flex:none}

/* page header */
.ihm .ih-head{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px}
.ihm .ih-ttl{display:flex;align-items:center;gap:12px;min-width:0}
.ihm .ih-ttl .tic{width:44px;height:44px;border-radius:13px;display:grid;place-items:center;color:#fff;background:linear-gradient(135deg,#3b82f6,#1d4ed8);box-shadow:0 8px 20px rgba(37,99,235,.25);flex:none}
.ihm .ih-ttl h1{font-size:21px;font-weight:800;letter-spacing:-.02em;line-height:1.15;margin:0}
.ihm .ih-ttl p{font-size:12.5px;color:var(--mut);font-weight:600;margin:3px 0 0}
.ihm .crumb{font-size:12px;color:var(--mut);font-weight:700;display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.ihm .crumb button{color:#1d4ed8;font-weight:700;padding:0}
.ihm .crumb button:hover{text-decoration:underline}
.ihm .live{font-size:10px;font-weight:800;color:#fff;background:linear-gradient(135deg,#22c55e,#16a34a);border-radius:6px;padding:3px 8px;margin-left:8px;vertical-align:middle;letter-spacing:.04em;box-shadow:0 2px 6px rgba(22,163,74,.3)}
.ihm .hsp{margin-left:auto;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.ihm .btn{display:inline-flex;align-items:center;gap:6px;height:36px;padding:0 14px;border-radius:10px;font-weight:700;font-size:12.5px;white-space:nowrap;background:#fff;border:1px solid #d6deeb!important;color:#334155;box-shadow:0 1px 2px rgba(15,31,77,.05);transition:background .15s,box-shadow .15s,transform .15s}
.ihm .btn:hover{background:#f8fafc;box-shadow:0 4px 12px rgba(15,31,77,.08)}
.ihm .btn:disabled{opacity:.5;cursor:default}
.ihm .btn.pri{background:#2563eb;border-color:#2563eb!important;color:#fff;box-shadow:0 6px 14px rgba(37,99,235,.25)}
.ihm .btn.pri:hover{background:#1d4ed8}
.ihm .note{display:flex;align-items:center;gap:8px;padding:10px 14px;border-radius:12px;background:#eff6ff;border:1px solid #bfdbfe;border-left:4px solid #3b82f6;color:#1e40af;font-weight:600;font-size:12.5px;margin-bottom:14px}
.ihm .note.warn{background:#fffbeb;border-color:#fde68a;border-left-color:#f59e0b;color:#92400e}

/* KPI tiles */
.ihm .kpis{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:12px;margin-bottom:14px}
.ihm .kpi{position:relative;overflow:hidden;background:linear-gradient(135deg,#fff 0%,var(--tb) 100%);border:1px solid var(--tbd)!important;border-radius:16px;padding:9px 10px 9px 13px;display:flex;gap:10px;align-items:center;min-width:0;width:100%;text-align:left;transition:transform .15s,box-shadow .15s;min-height:62px;box-shadow:0 4px 14px rgba(15,31,77,.05)}
.ihm .kpi::before{content:"";position:absolute;left:0;top:0;bottom:0;width:4px;background:var(--tc)}
.ihm .kpi:hover{transform:translateY(-3px);box-shadow:0 14px 28px var(--tce)}
.ihm .kpi.on{box-shadow:0 0 0 2px var(--tc),0 14px 28px var(--tce)}
.ihm .kpi .ki{width:34px;height:34px;border-radius:10px;display:grid;place-items:center;flex:none;color:#fff;background:var(--tc);box-shadow:0 6px 14px var(--tce)}
.ihm .kpi .txt{min-width:0;flex:1}
.ihm .kpi .kv{display:block;font-size:19px;font-weight:800;letter-spacing:-.02em;line-height:1.1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--tk)}
.ihm .kpi .kl{display:block;font-size:12px;font-weight:800;margin-top:1px;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ihm .kpi .kn{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:10.5px;color:var(--mut);font-weight:600;margin-top:1px;line-height:1.25}
.ihm .kpi .arr{line-height:1;font-size:20px;font-weight:800;color:var(--tc);opacity:.55;flex:none}
.ihm .kpi:hover .arr{opacity:1}

/* tabs */
.ihm .tabs{display:flex;gap:4px;padding:5px;background:#fff;border:1px solid var(--bd);border-radius:14px;margin:0 0 14px;width:max-content;max-width:100%;overflow-x:auto;box-shadow:0 2px 8px rgba(15,31,77,.04)}
.ihm .tab{height:36px;padding:0 16px;border-radius:10px;font-weight:700;font-size:13px;color:#475569;white-space:nowrap;display:inline-flex;align-items:center;gap:8px;transition:background .15s}
.ihm .tab svg.ic{margin-right:-2px}
.ihm .tab em{font-style:normal;font-size:11px;font-weight:800;background:#e2e8f0;border-radius:7px;padding:2px 8px;color:#475569}
.ihm .tab:hover{background:#f1f5f9}
.ihm .tab.on{background:#2563eb;color:#fff;box-shadow:0 6px 14px rgba(37,99,235,.25)}
.ihm .tab.on em{background:rgba(255,255,255,.25);color:#fff}

/* cards & one-line filter bar */
.ihm .card{background:#fff;border:1px solid var(--bd);border-radius:16px;box-shadow:0 6px 22px rgba(15,31,77,.06);overflow:hidden;margin-bottom:14px}
.ihm .filters{display:flex;gap:8px;align-items:center;flex-wrap:nowrap;overflow-x:auto;padding:12px 14px;background:linear-gradient(180deg,#f8fbff,#f1f6fd);border-bottom:1px solid var(--bd);scrollbar-width:thin}
.ihm .filters>*{flex:none}
.ihm .fld{display:flex;align-items:center;gap:6px;height:36px;padding:0 10px;border:1px solid #dbe3ef;border-radius:10px;background:#fff;color:#64748b;min-width:0}
.ihm .fld:focus-within{border-color:#14b8a6;box-shadow:0 0 0 3px rgba(20,184,166,.15)}
.ihm .fld input{border:0;outline:0;background:none;font-weight:700;font-size:12.5px;min-width:0;width:100%;color:#0f1f4d}
.ihm .fld input::placeholder{color:#334155;font-weight:600}
.ihm .fld.sq{width:180px}
.ihm .fld.dt{width:152px;font-size:11.5px;font-weight:800}
.ihm .fld.dt input{width:100%;font-size:12px}
.ihm .fld .lbl{font-size:10.5px;font-weight:800;color:#64748b;text-transform:uppercase;letter-spacing:.04em;white-space:nowrap}
.ihm select.sel{height:36px;border:1px solid #dbe3ef;border-radius:10px;padding:0 8px;background:#fff;font-weight:700;font-size:12.5px;width:150px}
.ihm .fld.pick{padding-right:4px}
.ihm .fld.pick select.sel{border:0;height:32px;padding:0 4px;width:170px;box-shadow:none;background:transparent}
.ihm .fld.on{background:var(--a1b)!important;border-color:var(--a1e)!important;color:var(--a1d)}
.ihm .fld.on input{color:var(--a1d)}
.ihm .fsep{width:1px;height:24px;background:#d6deeb}
.ihm .clear{height:36px;padding:0 12px;border-radius:10px;font-weight:800;font-size:12px;color:#b91c1c;background:#fee2e2;white-space:nowrap}
.ihm .clear:hover{background:#fecaca}
.ihm .legend-row{display:flex;gap:16px;align-items:center;flex-wrap:wrap;padding:10px 16px;border-bottom:1px solid var(--bd);background:#fff;font-size:12px;font-weight:700;color:#334155}
.ihm .legend-row .d{display:inline-block;width:11px;height:11px;border-radius:3px;margin-right:6px;vertical-align:-1px}
.ihm .legend-row b{color:var(--ink);margin-left:2px}
.ihm .legend-row .grow{margin-left:auto;color:var(--mut)}

/* tables */
.ihm .tw{overflow-x:auto}
.ihm table{width:100%;border-collapse:collapse;font-size:12.5px}
.ihm th{font-size:11px;font-weight:800;color:#334155;text-align:left;padding:0;background:#f1f5fb;border-bottom:1px solid #dbe3ef;white-space:nowrap}
.ihm th.r,.ihm td.r{text-align:right}
.ihm th.pl{padding:10px 9px;text-transform:uppercase;letter-spacing:.04em}
.ihm th.w{white-space:normal;min-width:84px;line-height:1.25}
.ihm th.w button.sb{white-space:normal;text-align:right}
.ihm th button.sb{display:inline-flex;align-items:center;gap:5px;padding:10px 9px;font-weight:800;font-size:11px;color:#334155;text-transform:uppercase;letter-spacing:.04em;width:100%}
.ihm th.r button.sb{justify-content:flex-end}
.ihm th button.sb:hover{color:var(--a1)}
.ihm th button.sb .ar{font-size:9px;color:var(--a1)}
.ihm td{padding:10px 9px;border-bottom:1px solid #edf1f7;vertical-align:middle;white-space:nowrap}
.ihm tbody tr:last-child td{border-bottom:0}
.ihm tbody tr.click{cursor:pointer;transition:background .12s}
.ihm tbody tr.click:hover{box-shadow:inset 0 0 0 9999px rgba(37,99,235,.06)}
.ihm tbody tr:focus-visible{outline:2px solid #3b82f6;outline-offset:-2px}
.ihm tbody tr{background:#fff}
.ihm tbody tr:nth-child(even){background:#f8fafc}
.ihm tbody tr.row-idle td{color:#94a3b8}
.ihm tbody tr.row-cur{background:#eff6ff}
.ihm tbody tr.row-cur td:first-child{box-shadow:inset 3px 0 0 #2563eb}
.ihm td.nm{max-width:240px}
.ihm td.nm .m{max-width:230px}
.ihm td .s.more{color:#2563eb;font-weight:700}
.ihm td.num .s{font-size:10.5px;font-weight:600;font-variant-numeric:normal}
.ihm th.sn-h,.ihm td.sn{width:48px}
.ihm td.num b{font-weight:800}
.ihm td .m{font-weight:700;display:block;max-width:340px;overflow:hidden;text-overflow:ellipsis}
.ihm tbody tr.row-idle td .m{color:#64748b}
.ihm td .s{font-size:11px;color:var(--mut);display:block;margin-top:2px}
.ihm td.num{font-variant-numeric:tabular-nums;font-weight:700}
.ihm td.num small{font-weight:600;color:var(--mut);font-size:10.5px;margin-left:3px}
.ihm .code{font-family:ui-monospace,Consolas,monospace;font-size:11.5px;color:#1e40af;font-weight:700}
.ihm .cat{display:inline-block;font-size:10.5px;font-weight:800;border-radius:6px;padding:1px 8px;margin-top:4px;color:#6d28d9;background:#ede9fe}
.ihm .pill{display:inline-block;font-size:11px;font-weight:800;border-radius:7px;padding:3px 9px;white-space:nowrap}
.ihm .pill.ok{background:var(--okb);color:var(--ok);box-shadow:inset 0 0 0 1px #86efac}
.ihm .pill.warn{background:var(--warnb);color:var(--warn);box-shadow:inset 0 0 0 1px #fcd34d}
.ihm .pill.bad{background:var(--badb);color:var(--bad);box-shadow:inset 0 0 0 1px #fca5a5}
.ihm .pill.info{background:var(--infob);color:var(--info);box-shadow:inset 0 0 0 1px #93c5fd}
.ihm .pill.muted{background:#f1f5f9;color:#475569;box-shadow:inset 0 0 0 1px #cbd5e1}
.ihm .up{color:var(--bad)}.ihm .down{color:var(--ok)}
.ihm .tone-ok{color:var(--ok)}.ihm .tone-warn{color:var(--warn)}.ihm .tone-bad{color:var(--bad)}
.ihm .ih-empty{padding:26px 18px;text-align:center;color:var(--mut);font-weight:600;display:flex;align-items:center;justify-content:center}
.ihm .pager{display:flex;align-items:center;gap:10px;padding:10px 16px;border-top:1px solid var(--bd);flex-wrap:wrap;font-size:12px;color:var(--mut);font-weight:700;background:#f8fafc}
.ihm .pager .pg{margin-left:auto;display:flex;gap:6px;align-items:center}
.ihm .rpp{display:inline-flex;align-items:center;gap:7px;margin-left:12px;font-size:12px;font-weight:700;color:#475569}
.ihm .rpp select,.ihm .rpp input{height:30px;border:1px solid #d6deeb;border-radius:9px;background:#fff;padding:0 8px;font-weight:700;font-size:12px;color:#0f1f4d}
.ihm .rpp select{cursor:pointer}
.ihm .rpp input{width:72px}
.ihm .rpp select:focus,.ihm .rpp input:focus{outline:2px solid #93c5fd;outline-offset:1px}
.ihm .pager button{height:30px;min-width:30px;padding:0 12px;border-radius:9px;border:1px solid #d6deeb!important;background:#fff;font-weight:700;font-size:12px;color:#334155}
.ihm .pager button:hover:not(:disabled){background:var(--a1b);color:var(--a1d)}
.ihm .pager button:disabled{opacity:.45;cursor:default}

/* full-page detail */
.ihm .dhero{position:relative;display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 14px;margin-bottom:12px;border-radius:14px;color:#3f3423;background:#fdf8ee;border:1px solid #f0e2c4;box-shadow:0 4px 14px rgba(120,90,30,.06)}
.ihm .dhero .av{width:38px;height:38px;border-radius:11px;display:grid;place-items:center;background:#fff;border:1px solid #efdcb4;color:#b45309;flex:none}
.ihm .dhero .dt{font-size:17px;font-weight:800;letter-spacing:-.01em;line-height:1.2;color:#1f2937}
.ihm .dhero .ds{display:flex;gap:6px;flex-wrap:wrap;margin-top:4px}
.ihm .dhero .btn{height:32px;padding:0 12px}
.ihm .dhero .btn.ghost{background:#fff;border-color:#e8d9b8!important;color:#5b4a2a;box-shadow:none}
.ihm .dhero .btn.ghost:hover{background:#fffaf0}
.ihm .dhero .btn.pri{background:#2563eb;color:#fff;border-color:#2563eb!important}
.ihm .tgl{display:inline-flex;align-items:center;gap:8px;height:32px;padding:0 10px 0 8px;border-radius:10px;font-weight:700;font-size:12.5px;white-space:nowrap;background:#fff;border:1px solid #e8d9b8!important;color:#5b4a2a;cursor:pointer;transition:background .15s,border-color .15s}
.ihm .tgl:hover{background:#fffaf0}
.ihm .tgl .trk{position:relative;width:34px;height:20px;border-radius:999px;background:#cbd5e1;flex:none;transition:background .15s}
.ihm .tgl .trk::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(15,31,77,.3);transition:transform .15s}
.ihm .tgl .st{font-size:10.5px;font-weight:800;letter-spacing:.04em;color:#94a3b8;min-width:24px}
.ihm .tgl.on{background:#eff6ff;border-color:#93b4f5!important;color:#1d4ed8}
.ihm .tgl.on .trk{background:#2563eb}
.ihm .tgl.on .trk::after{transform:translateX(14px)}
.ihm .tgl.on .st{color:#2563eb}
.ihm .tgl:focus-visible{outline:2px solid #2563eb;outline-offset:2px}
.ihm .chip{display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:700;color:#6b5a3a;background:#fff;border:1px solid #ecdcb9;border-radius:999px;padding:2px 10px;white-space:nowrap}
.ihm .chip.t{background:#fef3c7;color:#92400e;border-color:#fcd34d}
.ihm .minis{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:12px;margin-bottom:14px}
.ihm .mini{position:relative;overflow:hidden;display:flex;flex-direction:column;align-items:stretch;gap:2px;text-align:left;width:100%;border:1px solid var(--mbd)!important;border-radius:14px;padding:7px 10px 8px 13px;background:linear-gradient(135deg,#fff 0%,var(--mb) 100%);min-width:0;box-shadow:0 4px 14px rgba(15,31,77,.05);transition:transform .15s,box-shadow .15s}
.ihm .mini::before{content:"";position:absolute;left:0;top:0;bottom:0;width:4px;background:var(--mc)}
.ihm .mini:hover{transform:translateY(-3px);box-shadow:0 14px 28px var(--mg)}
.ihm .mini .mh{display:flex;align-items:center;gap:9px;min-width:0}
.ihm .mini .mi{width:24px;height:24px;border-radius:7px;display:grid;place-items:center;flex:none;background:var(--mc);color:#fff;box-shadow:0 6px 14px var(--mg)}
.ihm .mini .l{flex:1;min-width:0;line-height:1.2;font-size:11px;color:#334155;font-weight:800;text-transform:uppercase;letter-spacing:.04em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ihm .mini .v{display:block;line-height:1.2;font-size:18px;font-weight:800;letter-spacing:-.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:1px;color:var(--mk)}
.ihm .mini .v.tone-bad{color:var(--bad)}.ihm .mini .v.tone-warn{color:var(--warn)}.ihm .mini .v.tone-ok{color:var(--ok)}
.ihm .mini .sbt{display:block;line-height:1.3;font-size:11px;color:#475569;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ihm .mini .go{line-height:1;font-size:17px;font-weight:800;color:var(--mc);opacity:.55;flex:none}
.ihm .mini:hover .go{opacity:1}
.ihm .dgrid{display:grid;gap:14px;margin-bottom:14px}
.ihm .dgrid.g21{grid-template-columns:minmax(0,2fr) minmax(0,1fr)}
.ihm .dgrid.g11{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
.ihm .panel{background:#fff;border:1px solid var(--bd);border-radius:16px;box-shadow:0 6px 22px rgba(15,31,77,.06);min-width:0;display:flex;flex-direction:column;overflow:hidden;scroll-margin-top:16px}
.ihm .panel .ph{display:flex;align-items:center;gap:10px;padding:12px 16px;border-bottom:1px solid #edf1f7;background:linear-gradient(180deg,#fbfcff,#fff)}
.ihm .panel .ph .pi{width:30px;height:30px;border-radius:9px;display:grid;place-items:center;flex:none;color:#fff;box-shadow:0 4px 10px rgba(15,31,77,.12)}
.ihm .panel .ph h3{font-size:13.5px;font-weight:800;margin:0;letter-spacing:-.01em}
.ihm .panel .ph .sub{font-size:11.5px;color:var(--mut);font-weight:600}
.ihm .panel .ph .r{margin-left:auto}
.ihm .panel .pb{padding:12px 16px;flex:1;min-height:0}
.ihm .panel .pb.flush{padding:0}
.ihm .panel .pb.scroll{max-height:300px;overflow:auto}
.ihm .tcard{scroll-margin-top:16px}
.ihm .tcard .th{display:flex;align-items:center;gap:10px;padding:12px 16px;border-bottom:1px solid #edf1f7}
.ihm .tcard .th h3{font-size:13.5px;font-weight:800;margin:0}
.ihm .tcard .th .sub{margin-left:auto;font-size:11.5px;color:var(--mut);font-weight:600}

.ihm .sec-title{display:flex;align-items:center;gap:10px;margin:22px 0 12px;font-size:12px;font-weight:800;color:#475569;text-transform:uppercase;letter-spacing:.06em}
.ihm .sec-title::after{content:"";flex:1;height:1px;background:#dbe3ef}
.ihm .sec-title .btn{height:28px;padding:0 10px;font-size:11.5px;text-transform:none;letter-spacing:0;order:2}
.ihm td.sn{color:#64748b;font-weight:700;width:54px}
.ihm .unit{display:inline-block;font-size:11px;font-weight:800;color:#475569;background:#f1f5f9;border:1px solid #e2e8f0;border-radius:7px;padding:2px 8px}
.ihm b.cur{color:#1e3a8a;font-weight:800}

/* charts */
.ihm .ih-chart .lg{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;font-size:11.5px;font-weight:700;color:#334155}
.ihm .ih-chart .lg>span:not(.hint){display:inline-flex;align-items:center;gap:6px;padding:3px 9px;border-radius:999px;background:#f1f5f9}
.ihm .ih-chart .lg>button{display:inline-flex;align-items:center;gap:6px;padding:3px 9px;border-radius:999px;background:#f1f5f9;font-weight:700;font-size:11.5px;color:#334155}
.ihm .ih-chart .lg>button:hover{background:var(--a1b);color:var(--a1d)}
.ihm .ih-chart .lg i{display:inline-block;width:10px;height:10px;border-radius:3px}
.ihm .ih-chart .lg .hint{color:var(--mut);font-weight:600;font-style:italic;padding:3px 0}
.ihm .ih-chart .recharts-bar-rectangle{cursor:pointer}
.ihm .ih-donut{display:flex;gap:18px;align-items:center;flex-wrap:wrap}
.ihm .ih-donut .dz{position:relative;width:190px;height:190px;flex:none}
.ihm .ih-donut .dc{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;pointer-events:none}
.ihm .ih-donut .dc span{font-size:11px;color:var(--mut);font-weight:800;text-transform:uppercase;letter-spacing:.05em}
.ihm .ih-donut .dc b{font-size:16px;font-weight:800}
.ihm .ih-legend{list-style:none;display:flex;flex-direction:column;gap:3px;flex:1;min-width:200px;font-size:12px;margin:0;padding:0;max-height:230px;overflow:auto}
.ihm .ih-legend li{display:grid;grid-template-columns:12px minmax(0,1fr) auto 52px 12px;gap:8px;align-items:center;padding:7px 9px;border-radius:9px;background:#f8fafc;border:1px solid transparent}
.ihm .ih-legend li.click{cursor:pointer}
.ihm .ih-legend li.click:hover{background:var(--a1b);border-color:var(--a1e)}
.ihm .ih-legend .sw{width:12px;height:12px;border-radius:4px}
.ihm .ih-legend .ln{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:700}
.ihm .ih-legend .lv{color:var(--mut);font-weight:700;font-variant-numeric:tabular-nums}
.ihm .ih-legend b{font-variant-numeric:tabular-nums;text-align:right}
.ihm .ih-legend .ch{color:var(--a1);font-weight:800;opacity:.5}
.ih-tip{background:#0f1f4d;border-radius:10px;box-shadow:0 12px 28px rgba(15,31,77,.3);padding:9px 11px;font-size:12px;color:#fff;min-width:160px}
.ih-tip .tt{font-weight:800;margin-bottom:5px}
.ih-tip .tr{display:flex;align-items:center;gap:6px;color:#cbd5e1;font-weight:600}
.ih-tip .tr i{width:8px;height:8px;border-radius:2px;display:inline-block}
.ih-tip .tr b{margin-left:auto;color:#fff;padding-left:12px}
.ihm .ih-ins{list-style:none;display:flex;flex-direction:column;gap:8px;margin:0;padding:0}
.ihm .ih-ins li{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:11px;background:#eff6ff;border:1px solid #bfdbfe;border-left:4px solid var(--infoe)}
.ihm .ih-ins li.ok{background:#f0fdf4;border-color:#bbf7d0;border-left-color:var(--oke)}
.ihm .ih-ins li.warn{background:#fffbeb;border-color:#fde68a;border-left-color:var(--warne)}
.ihm .ih-ins li.bad{background:#fef2f2;border-color:#fecaca;border-left-color:var(--bade)}
.ihm .ih-ins li.click{cursor:pointer;transition:transform .12s,box-shadow .12s}
.ihm .ih-ins li.click:hover{transform:translateX(2px);box-shadow:0 6px 14px rgba(15,31,77,.08)}
.ihm .ih-ins .tx{flex:1;min-width:0}
.ihm .ih-ins b{display:block;font-size:12.5px}
.ihm .ih-ins span.v{display:block;font-size:12px;color:#475569;font-weight:600;margin-top:1px}
.ihm .ih-ins .go{font-size:17px;font-weight:800;color:#475569;opacity:.5}
.ihm .ih-ins li.click:hover .go{opacity:1}

/* receipts list */
.ihm .rgrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
.ihm .rrow{display:grid;grid-template-columns:auto 1fr auto;gap:12px;align-items:center;text-align:left;padding:11px 16px;border-bottom:1px solid #edf1f7!important;width:100%;transition:background .12s}
.ihm .rgrid .rrow:nth-child(odd){border-right:1px solid #edf1f7!important}
.ihm .rrow:hover{background:#eff6ff}
.ihm .rrow .d{width:48px;text-align:center;border-radius:11px;background:#dbeafe;padding:6px 0;color:#1d4ed8}
.ihm .rrow .d b{display:block;font-size:16px;line-height:1}
.ihm .rrow .d span{font-size:9.5px;font-weight:800;text-transform:uppercase}
.ihm .rrow .t{min-width:0}
.ihm .rrow .t b{display:block;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ihm .rrow .t span{font-size:11px;color:var(--mut);font-weight:600}

/* receipt drawer */
.ihm dl.kv{display:grid;grid-template-columns:1fr 1fr;gap:0;margin:0 0 14px;border:1px solid var(--bd);border-radius:12px;overflow:hidden}
.ihm dl.kv div{min-width:0;padding:9px 12px;border-bottom:1px solid #edf1f7}
.ihm dl.kv div:nth-child(odd){border-right:1px solid #edf1f7}
.ihm dl.kv div:nth-child(4n+1),.ihm dl.kv div:nth-child(4n+2){background:#f8fafc}
.ihm dl.kv dt{font-size:10.5px;color:var(--mut);font-weight:800;text-transform:uppercase;letter-spacing:.04em}
.ihm dl.kv dd{font-size:13px;font-weight:700;margin:2px 0 0;word-break:break-word}
.ihm h4{font-size:12px;font-weight:800;color:#334155;text-transform:uppercase;letter-spacing:.04em;margin:14px 0 8px}
.ihm .drw-box{margin-bottom:12px}
.ihm .drw-head{display:flex;align-items:center;gap:10px;padding:16px 18px;color:#fff;background:linear-gradient(120deg,#1e3a8a,#1d4ed8 55%,#3b82f6)}
.ihm .drw-head h3{font-size:17px;font-weight:800;margin:0}
.ihm .drw-head .x{margin-left:auto;width:34px;height:34px;border-radius:10px;display:grid;place-items:center;color:#fff;background:rgba(255,255,255,.18);border:1px solid rgba(255,255,255,.35)!important}
.ihm .drw-body{flex:1;overflow:auto;padding:16px 18px;background:#f8fafc}
.ihm .drw-foot{display:flex;gap:8px;padding:12px 18px;border-top:1px solid var(--bd);flex-wrap:wrap;background:#fff}

.ihm .kpi .ki svg{width:17px!important;height:17px!important}
@media(max-width:1500px){.ihm .kpi .arr{display:none}.ihm .kpi .kv{font-size:18px}}
@media(max-width:1250px){.ihm .kpis{grid-template-columns:repeat(3,minmax(0,1fr))}.ihm .minis{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:1150px){.ihm .dgrid.g21,.ihm .dgrid.g11{grid-template-columns:minmax(0,1fr)}.ihm .rgrid{grid-template-columns:minmax(0,1fr)}.ihm .rgrid .rrow:nth-child(odd){border-right:0!important}}
@media(max-width:700px){.ihm-page{padding:12px 12px 24px}.ihm .kpis,.ihm .minis{grid-template-columns:repeat(2,minmax(0,1fr))}.ihm dl.kv{grid-template-columns:1fr}}
`;

// KPI tile tones: [tint, border, (unused), accent, glow, value ink].
export const KPI_TONES = {
  items:    ['#dbeafe', '#bfdbfe', '', '#2563eb', 'rgba(37,99,235,.22)', '#1e3a8a'],
  vendors:  ['#ccfbf1', '#99f6e4', '', '#0d9488', 'rgba(13,148,136,.22)', '#134e4a'],
  receipts: ['#ede9fe', '#ddd6fe', '', '#7c3aed', 'rgba(124,58,237,.22)', '#4c1d95'],
  value:    ['#dcfce7', '#bbf7d0', '', '#16a34a', 'rgba(22,163,74,.22)', '#14532d'],
  pending:  ['#fef3c7', '#fde68a', '', '#d97706', 'rgba(217,119,6,.22)', '#78350f'],
  rejected: ['#fee2e2', '#fecaca', '', '#dc2626', 'rgba(220,38,38,.22)', '#7f1d1d'],
};
// Detail-page stat tones: [accent, soft background].
export const MINI_TONES = [
  // [accent, tint, border, glow, value ink] — same family as the KPI tiles.
  ['#2563eb', '#dbeafe', '#bfdbfe', 'rgba(37,99,235,.22)', '#1e3a8a'],
  ['#7c3aed', '#ede9fe', '#ddd6fe', 'rgba(124,58,237,.22)', '#4c1d95'],
  ['#16a34a', '#dcfce7', '#bbf7d0', 'rgba(22,163,74,.22)', '#14532d'],
  ['#0d9488', '#ccfbf1', '#99f6e4', 'rgba(13,148,136,.22)', '#134e4a'],
  ['#d97706', '#fef3c7', '#fde68a', 'rgba(217,119,6,.22)', '#78350f'],
  ['#dc2626', '#fee2e2', '#fecaca', 'rgba(220,38,38,.22)', '#7f1d1d'],
]
// Chart series palette — clear, saturated, still friendly on white.
export const PAL = ['#3b82f6', '#f59e0b', '#8b5cf6', '#ec4899', '#14b8a6', '#6366f1', '#06b6d4', '#eab308', '#22c55e', '#f43f5e'];
export const QC_COL = { PASSED: '#22c55e', PENDING: '#f59e0b', REJECTED: '#ef4444' };
export const TONE_COL = { 'row-ok': '#22c55e', 'row-warn': '#f59e0b', 'row-bad': '#ef4444', 'row-info': '#3b82f6', 'row-idle': '#94a3b8' };
// Panel header icon gradients.
export const PANEL_TONES = {
  teal: 'linear-gradient(135deg,#14b8a6,#0d9488)',
  blue: 'linear-gradient(135deg,#3b82f6,#2563eb)',
  violet: 'linear-gradient(135deg,#8b5cf6,#7c3aed)',
  amber: 'linear-gradient(135deg,#f59e0b,#d97706)',
};
