// FMS Doer Tracker — styles from the approved Doer Pulse layout, scoped under
// `.pcd` so nothing leaks into the rest of the app.
export const PCD_CSS = `
.pcd{--a1:#0f766e;--ink:#0f1f4d;--mut:#6b7aa8;--bd:#e2eaf8;--bg:#f2f6fd;
  --ok:#15803d;--okb:#e8f7ee;--bad:#be123c;--badb:#fff0f3;--warn:#a16207;
  --late:#c2410c;--lateb:#fff1e6;--pend:#2b4fb5;--pendb:#eef3ff;--tbl:#f8fafc;
  --pf:#2b4fb5;--pfb:#eef3ff;--o2:#6d28d9;--o2b:#f3eeff;
  color:var(--ink);font-size:13px}
.pcd[data-testid="pc-dashboard"]{min-height:100vh;padding:14px 20px 30px;background:var(--bg)}
.pcd *{box-sizing:border-box}
.pcd button,.pcd input,.pcd select{font:inherit;color:inherit}
.pcd button{cursor:pointer;border:0;background:none}
.pcd :focus-visible{outline:2px solid #3b8cf0;outline-offset:2px}
.pcd svg.ic{fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}

.pcd .topbar{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:10px}
.pcd .tic{width:40px;height:40px;border-radius:12px;display:grid;place-items:center;color:#fff;background:linear-gradient(135deg,#3b82f6,#1d4ed8);box-shadow:0 8px 18px rgba(37,99,235,.22);flex:none}
.pcd .topbar h1{font-size:20px;font-weight:800;letter-spacing:-.02em;line-height:1.1;margin:0}
.pcd .topbar p{font-size:12px;color:var(--mut);font-weight:600;margin:2px 0 0}
.pcd .ttlblock{min-width:200px;flex:1 1 260px}
.pcd .search{display:flex;align-items:center;gap:8px;height:38px;padding:0 14px;min-width:260px;max-width:380px;flex:1 1 260px;background:#fff;border:1px solid var(--bd);border-radius:12px;color:var(--mut)}
.pcd .search:focus-within{border-color:#3b8cf0;box-shadow:0 0 0 3px rgba(59,140,240,.15)}
.pcd .search input{border:0;outline:0;background:none;width:100%;font-weight:600;font-size:12.5px;color:var(--ink)}
.pcd .note{padding:9px 13px;border-radius:12px;background:#fffbeb;border:1px solid #fde68a;color:#92400e;font-weight:600;font-size:12.5px;margin-bottom:10px}

.pcd .kpis{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px;margin-bottom:10px}
.pcd .kpi{--t:#fff;--tb:var(--bd);--c:var(--ink);--d:var(--mut);background:var(--t);border:1px solid var(--tb)!important;border-radius:14px;padding:9px 12px;text-align:left;min-width:0;width:100%;transition:transform .15s,box-shadow .15s}
.pcd .kpi:hover{transform:translateY(-2px);box-shadow:0 8px 20px rgba(28,92,204,.12)}
.pcd .kpi.on{box-shadow:0 0 0 2px var(--c)}
.pcd .kpi .lb{display:flex;align-items:center;gap:7px;font-size:12px;font-weight:700;color:var(--ink)}
.pcd .kpi .lt{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pcd .kpi .dot{width:8px;height:8px;border-radius:50%;background:var(--d);flex:none}
.pcd .kpi .row{display:flex;align-items:baseline;gap:8px;margin-top:4px;flex-wrap:nowrap;min-width:0}
.pcd .kpi .nv{flex:none;font-size:22px;font-weight:800;color:var(--c);letter-spacing:-.02em;line-height:1.1}
.pcd .kpi .sb{font-size:11px;font-weight:700;color:var(--c);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;min-width:0}
.pcd .k-blue{--t:#eef5ff;--tb:#cfe0ff;--c:#1d4ed8;--d:#2563eb}
.pcd .k-amber{--t:#fff8ec;--tb:#f8dfb0;--c:#b45309;--d:#f59e0b}
.pcd .k-green{--t:#effaf4;--tb:#bfe9d0;--c:#15803d;--d:#16a34a}
.pcd .k-rose{--t:#fff1f4;--tb:#fbc9d3;--c:#be123c;--d:#e11d48}
.pcd .k-yellow{--t:#fffbe6;--tb:#f5e6a0;--c:#a16207;--d:#eab308}
.pcd .k-orange{--t:#fff3ea;--tb:#fed7b8;--c:#c2410c;--d:#ea580c}

.pcd .card{background:#fff;border:1px solid var(--bd);border-radius:16px;box-shadow:0 6px 20px rgba(28,92,204,.06);overflow:hidden}
.pcd .filters{display:flex;align-items:center;gap:6px;flex-wrap:nowrap;overflow:hidden;padding:8px 10px}
.pcd .filters>*{flex:1 1 0;min-width:0}
.pcd .filters>.fld.wide{flex-grow:1.6}
.pcd .filters>.clear{flex:none}
.pcd .fld{display:flex;align-items:center;gap:6px;height:36px;padding:0 6px 0 10px;border:1px solid var(--bd);border-radius:10px;background:#fff;min-width:0}
.pcd .fld:focus-within{border-color:#3b8cf0;box-shadow:0 0 0 3px rgba(59,140,240,.15)}
.pcd .fld .lbl{font-size:10px;font-weight:800;color:var(--mut);text-transform:uppercase;letter-spacing:.05em;white-space:nowrap}
.pcd .fld select{border:0;outline:0;background:none;font-weight:700;font-size:12.5px;color:var(--ink);width:100%;min-width:0;cursor:pointer;text-overflow:ellipsis}
.pcd .fld .lbl{flex:none}
.pcd .fld.sys{border-color:#c9d6f5;background:#f7f9ff}
.pcd .clear{height:36px;padding:0 12px;border-radius:10px;font-weight:700;font-size:12px;color:var(--a1)}
.pcd .clear:hover{background:#eef8f6}
.pcd .step{font-family:ui-monospace,Consolas,monospace;font-weight:800;font-size:11.5px;color:#2f5fbf;background:#eef3ff;border-radius:7px;padding:3px 8px;display:inline-block}

.pcd .lhead{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 14px;border-top:1px solid var(--bd);border-bottom:1px solid var(--bd);background:#fbfdff}
.pcd .lhead h2{font-size:14px;font-weight:800;margin:0}
.pcd .lhead .sub{font-size:11.5px;color:var(--mut);font-weight:600;margin-top:1px}
.pcd .lhead .r{margin-left:auto;display:flex;align-items:center;gap:10px}
.pcd .cnt-txt{font-size:12px;color:var(--mut);font-weight:700}
.pcd .btn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border-radius:10px;font-weight:700;font-size:12px;white-space:nowrap;background:#effaf7;color:var(--a1);border:1px solid #cfeae3!important}
.pcd .btn:hover{background:#e0f5ef}
.pcd .btn:disabled{opacity:.5;cursor:default}
.pcd .btn.out{background:#fff;color:#4b5a8a;border-color:#d7e1f3!important}

.pcd .tw{overflow-x:auto}
.pcd table{width:100%;border-collapse:collapse;font-size:12.5px}
.pcd thead th{font-size:11px;font-weight:700;color:#4b5a8a;text-align:left;padding:8px 9px;background:var(--tbl);border-bottom:1px solid var(--bd);white-space:nowrap}
.pcd tbody+tbody{border-top:1px solid #dfe8f5}
.pcd td{padding:8px 9px;border-bottom:1px solid #eef2fa;vertical-align:middle;white-space:nowrap}
.pcd td.c{color:var(--mut);font-weight:700;width:44px}
.pcd td.tt{white-space:normal;min-width:210px;max-width:300px}
.pcd .tid{font-family:ui-monospace,Consolas,monospace;font-weight:700;font-size:11.5px;color:#2f5fbf}
.pcd .ttl{display:block;font-weight:700;color:var(--ink);line-height:1.3}
.pcd .note-s{display:block;font-size:11px;color:var(--mut);font-weight:600;margin-top:2px}
.pcd td b{font-weight:700}
.pcd .txt-bad{color:var(--bad);font-weight:700}
.pcd .txt-late{color:var(--late);font-weight:700}
.pcd tr.r-od td:first-child{box-shadow:inset 3px 0 0 var(--bad)}
.pcd tr.r-today td:first-child{box-shadow:inset 3px 0 0 #94a3b8}
.pcd tr.r-late td:first-child{box-shadow:inset 3px 0 0 var(--late)}
.pcd tbody tr:not(.ghead):hover td{background:#f7fbfa}
.pcd tr.ghead td{background:#f8fafc;padding:7px 12px;border-bottom:1px solid #e2eaf8}
.pcd .gh{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.pcd .gh .av{width:28px;height:28px;border-radius:50%;background:#d5f3ed;color:var(--a1);display:grid;place-items:center;font-weight:800;font-size:10.5px;flex:none}
.pcd .gname b{font-size:13px;font-weight:800}
.pcd .gpills{margin-left:auto;display:flex;gap:6px;flex-wrap:wrap}
.pcd .pill{display:inline-block;font-size:11px;font-weight:800;border-radius:999px;padding:3px 9px;white-space:nowrap;border:1px solid transparent}
.pcd .pill.cnt{background:#fff;border-color:#d6e0f2;color:var(--ink)}
.pcd .p-pend{background:var(--pendb);color:var(--pend)}
.pcd .p-bad{background:var(--badb);color:var(--bad)}
.pcd .p-today{background:#f1f5f9;color:#334155}
.pcd .p-ok{background:var(--okb);color:var(--ok)}
.pcd .p-late{background:var(--lateb);color:var(--late)}
.pcd .p-pfms{background:var(--pfb);color:var(--pf)}
.pcd .p-o2d{background:var(--o2b);color:var(--o2)}
.pcd .viewbtn{height:28px;padding:0 11px;border-radius:9px;border:1px solid #cfeae3!important;background:#effaf7;color:var(--a1);font-weight:700;font-size:12px}
.pcd .viewbtn:hover{background:#e0f5ef}
.pcd .linkbtn{width:100%;text-align:left;padding:8px 14px;font-weight:700;font-size:12px;color:var(--a1);border-top:1px solid #eef2fa}
.pcd .linkbtn:hover{background:#f7fbfa}
.pcd .linkbtn.inline{width:auto;border:0;padding:0 6px;display:inline}
.pcd .empty{padding:24px 18px;text-align:center;color:var(--mut);font-weight:600}

.pcd .pager{display:flex;align-items:center;gap:12px;padding:10px 14px;border-top:1px solid var(--bd);flex-wrap:wrap;font-size:12px;color:var(--mut);font-weight:600}
.pcd .pager .pg{margin-left:auto;display:flex;gap:8px;align-items:center}
.pcd .pager .pgt{font-weight:700;color:#4b5a8a}
.pcd .rpp{display:inline-flex;align-items:center;gap:7px;font-weight:700;color:#4b5a8a}
.pcd tbody tr.click{cursor:pointer}
.pcd tbody tr.click:focus-visible{outline:2px solid #3b8cf0;outline-offset:-2px}
.pcd .gname{display:flex;align-items:baseline;gap:8px}
.pcd .gname span{font-size:11.5px;color:var(--mut);font-weight:600}
.pcd .rpp input{height:30px;width:72px;border:1px solid var(--bd);border-radius:9px;background:#fff;padding:0 8px;font-weight:700;font-size:12px}
.pcd .rpp select{height:30px;border:1px solid var(--bd);border-radius:9px;background:#fff;padding:0 8px;font-weight:700;font-size:12px}
.pcd .pbtn{height:32px;padding:0 13px;border-radius:10px;border:1px solid var(--bd)!important;background:#fff;font-weight:700;font-size:12px;color:#4b5a8a}
.pcd .pbtn:disabled{opacity:.45;cursor:default}
.pcd .pbtn.primary{background:var(--a1);border-color:var(--a1)!important;color:#fff}
.pcd .pbtn.primary:disabled{background:#9ccfc7;border-color:#9ccfc7!important}

/* task panel */
.pcd.drw{display:flex;flex-direction:column;height:100%;background:#fff}
.pcd.drw .dh{display:flex;align-items:center;gap:10px;padding:16px 18px;border-bottom:1px solid var(--bd)}
.pcd.drw .dh h3{font-size:16px;font-weight:800;margin:0;font-family:ui-monospace,Consolas,monospace}
.pcd.drw .dh .x{margin-left:auto;width:34px;height:34px;border-radius:10px;border:1px solid var(--bd)!important;display:grid;place-items:center;color:#4b5a8a;background:#fff}
.pcd.drw .db{flex:1;overflow:auto;padding:16px 18px}
.pcd.drw .df{display:flex;gap:8px;padding:12px 18px;border-top:1px solid var(--bd);justify-content:flex-end}
.pcd .dtitle{font-size:17px;font-weight:800;letter-spacing:-.01em;line-height:1.3}
.pcd .dpills{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0 14px;align-items:center}
.pcd .nextbox{border:1px solid #cfeae3;background:#f1fbf8;border-radius:12px;padding:10px 12px;margin-bottom:14px}
.pcd .nextbox b{display:block;font-size:11px;font-weight:800;color:var(--a1);text-transform:uppercase;letter-spacing:.04em;margin-bottom:3px}
.pcd .nextbox span{font-size:12.5px;font-weight:600}
.pcd dl.kv{display:grid;grid-template-columns:1fr 1fr;gap:10px 14px;margin:0 0 6px}
.pcd dl.kv div{min-width:0}
.pcd dl.kv dt{font-size:11px;color:var(--mut);font-weight:700}
.pcd dl.kv dd{font-size:13px;font-weight:700;margin:2px 0 0;word-break:break-word}
.pcd h4{font-size:12px;font-weight:800;color:#4b5a8a;text-transform:uppercase;letter-spacing:.03em;margin:16px 0 8px}
.pcd ul.tl{list-style:none;display:flex;flex-direction:column;border-left:2px solid #dbe5f6;margin:0 0 0 6px;padding:0 0 0 14px}
.pcd ul.tl li{position:relative;padding:0 0 12px}
.pcd ul.tl li .tdot{position:absolute;left:-21px;top:4px;width:10px;height:10px;border-radius:50%;background:#fff;border:2px solid var(--a1)}
.pcd ul.tl b{display:block;font-size:11.5px;color:var(--mut);font-weight:700}
.pcd ul.tl span{display:block;font-size:12.5px;font-weight:600;margin-top:1px}

@media(max-width:1280px){.pcd .kpis{gap:8px}.pcd .kpi{padding:8px 10px;border-radius:12px}.pcd .kpi .lb{font-size:11.5px;gap:6px}.pcd .kpi .nv{font-size:20px}.pcd .kpi .sb{font-size:10.5px}.pcd .kpi .row{gap:6px}}
@media(max-width:760px){.pcd .kpis{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:480px){.pcd .kpis{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:900px){.pcd[data-testid="pc-dashboard"]{padding:12px}.pcd .search{min-width:0;width:100%;max-width:none}.pcd dl.kv{grid-template-columns:1fr}}
`;
