// Radix Slate, Blue, Grass, Amber and Red. Keep this CSS inside the offline file.
export const reportStyle = `
:root{
 color-scheme:light dark;
 --paper:#fcfcfd;--ink:#1c2024;--muted:#60646c;--edge:#d9d9e0;--surface:#f0f0f3;--hover:#e8e8ec;
 --link:#0d74ce;--positive:#218358;--warning:#ab6400;--negative:#ce2c31;--radius:12px;
 --caption:13px;--body:16px;--section:20px;--title:28px;
}
@media(prefers-color-scheme:dark){:root{
 --paper:#111113;--ink:#edeef0;--muted:#b0b4ba;--edge:#363a3f;--surface:#212225;--hover:#272a2d;
 --link:#70b8ff;--positive:#71d083;--warning:#ffca16;--negative:#ff9592
}}
*{box-sizing:border-box}
body{max-width:1184px;padding:0 clamp(18px,4vw,52px) 48px;margin:auto;background:var(--paper);color:var(--ink);
 font:var(--body)/1.55 system-ui,"Segoe UI",sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
a{color:var(--link);text-underline-offset:4px}a:hover{text-decoration-thickness:2px}
:focus-visible{outline:2px solid var(--link);outline-offset:3px}
header{padding:24px 0 0}
.signature,.meta,.view-bar,.mast,figcaption{display:flex;flex-wrap:wrap;align-items:center;gap:8px 18px}
.signature,.meta,figcaption,footer,code,.jump,summary{font-size:var(--caption)}
.signature{justify-content:space-between;border-bottom:.5px solid var(--edge);padding-bottom:16px}
.signature strong{color:var(--ink);font-size:var(--body);letter-spacing:-.035em}
.signature,.muted,.meta,figcaption,footer{color:var(--muted)}
.meta{gap:6px 22px}
h1,h2,h3{font-weight:650;text-wrap:balance;line-height:1.25;letter-spacing:-.02em}
h1{font-size:var(--title);margin:28px 0 8px;max-width:51ch}
h2{font-size:var(--section);margin:36px 0 12px}
h3{font-size:var(--body);margin:22px 0 8px;letter-spacing:0}
p,dd{max-width:76ch;text-wrap:pretty}p{margin:6px 0 12px}
dt{font-weight:600}dd{margin:2px 0 14px}
pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:var(--caption)}
table{width:100%;border-collapse:collapse;text-align:left}
th,td{vertical-align:top;padding:10px 14px 10px 0;border-bottom:.5px solid var(--edge)}
th{font-weight:600}table.gates th{width:min(33%,220px)}
th:last-child,td:last-child{padding-right:0}
.result{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.result small{font-size:var(--caption);font-weight:500;letter-spacing:0;color:var(--muted)}
.status{display:inline-flex;gap:7px;align-items:center;font-weight:600}
.status svg{width:1.15em;height:1.15em;flex:none}
[data-verdict="not-issue"]{color:var(--positive)}
[data-verdict="defect"]{color:var(--negative)}
[data-verdict="needs-evidence"]{color:var(--warning)}
.observation{display:grid;grid-template-columns:minmax(140px,1fr) minmax(0,3fr) auto;gap:8px 24px;
 align-items:baseline;padding:16px 0;border-bottom:.5px solid var(--edge)}
.observation h3,.view-bar h3{margin:0}
.observation p{margin:0}
.observation a,.jump,summary,.actual{min-height:44px;align-content:center}
.observation .status{font-size:var(--caption);margin-top:4px}
.observation .muted{font-size:var(--caption);margin-top:6px}
.observation a{font-weight:600}
.coverage{font-size:var(--caption);color:var(--muted);margin-top:16px}
.coverage h3{color:var(--ink);margin:0 0 4px}
.coverage p{max-width:90ch;margin:3px 0}
.capture{padding-top:18px;scroll-margin-top:12px}
.view-bar{justify-content:space-between;margin-bottom:12px}
.capture:target .view-bar h3{color:var(--link)}
.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}
.pair> :only-child{grid-column:1/-1}
figure{margin:0;min-width:0}
figcaption{justify-content:space-between}
figcaption strong{color:var(--ink);font-weight:600}
.actual{display:inline-flex;cursor:pointer;gap:7px;align-items:center;color:var(--link);user-select:none}
.actual input{margin:0;width:16px;height:16px;accent-color:var(--link);font:inherit}
.frame{max-width:100%;overflow:auto;overscroll-behavior-inline:contain}
img{display:block;width:auto;max-width:100%;height:auto;border:.5px solid var(--edge);margin-inline:auto}
figure:has(input:checked) .frame{max-height:78vh}
figure:has(input:checked) img{max-width:none;box-sizing:content-box}
.missing{background:var(--surface);padding:22px;color:var(--muted)}
details{margin:12px 0}
summary{cursor:pointer;font-weight:600;color:var(--ink);width:fit-content}
summary:hover{color:var(--link)}
.file{font-size:var(--caption);color:var(--muted);margin:0}
.file summary{font-weight:500;color:var(--muted)}
.ledger{margin-top:38px;border-top:.5px solid var(--edge)}
.ledger summary{font-size:var(--body);padding:12px 0}
footer{padding-top:16px;max-width:85ch}
@media(max-width:760px){
 .pair{grid-template-columns:minmax(0,1fr)}
 .observation{grid-template-columns:minmax(0,1fr) auto;gap:6px 12px}
 .observation div{grid-column:1/-1}
 .observation>p{grid-column:1/-1;grid-row:2}
 .observation>strong{grid-column:2;grid-row:1}
 .observation a{grid-column:2;grid-row:1}
 .observation .status{margin:0}
 .observation h3 span{display:block}
 .meta{gap:4px 14px}
 .signature{align-items:baseline}
 table:not(.gates) thead{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
 table:not(.gates) tr{display:block;padding:10px 0;border-bottom:.5px solid var(--edge)}
 table:not(.gates) td{display:block;border:none;padding:3px 0}
 td[data-label]::before{content:attr(data-label) " ";font-weight:600}
}
@media print{
 .actual,.jump,summary{display:none}
 .pair{break-inside:avoid}
 .frame{max-height:none!important;overflow:visible}
 .frame img{max-width:100%!important}
}
`;
