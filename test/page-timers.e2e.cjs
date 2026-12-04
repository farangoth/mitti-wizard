// Browser test: reset button on the file step, and timers with an estimate (context, file, structure). Needs Playwright: node test/page-timers.e2e.cjs
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path');
const DIR=fs.mkdtempSync(path.join(require('os').tmpdir(),'page-'));
fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve(__dirname,'../docs/mitti-onboarding-wizard.html'),'utf8').replace(/^[\s\S]*?<body[^>]*>/i,'').replace(/<\/body>[\s\S]*$/i,'')+'</body></html>');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
(async()=>{
 const b=await chromium.launch(); const ctx=await b.newContext({viewport:{width:1200,height:1000}});
 const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 // The spreadsheet reader normally comes from a CDN; this test only reads a plain CSV, so a stand-in with the same calls keeps it independent of the network.
 await p.addInitScript(()=>{ window.XLSX={read:(txt)=>({SheetNames:['Sheet1'],Sheets:{Sheet1:{aoa:String(txt).split(/\r?\n/).filter(Boolean).map(l=>l.split(','))}}}),utils:{sheet_to_json:(ws)=>ws.aoa}}; });
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(600);
 await p.evaluate(()=>{ localStorage.clear(); S.step=2; render(); });
 ok(await p.evaluate(()=>!document.querySelector('[data-act=resetfile]')),'no reset button before a file is loaded');
 // reset, nothing edited: one click
 await p.click('[data-act=sample]'); await p.waitForTimeout(200);
 ok(await p.evaluate(()=>S.sheets.length>0&&!!S.plan),'a sample is loaded');
 await p.click('[data-act=resetfile]'); await p.waitForTimeout(200);
 ok(await p.evaluate(()=>S.sheets.length===0&&S.plan===null&&S.mapping===null&&!S.cleanOk&&!S.inferred),'one click clears the file, the plan and the mapping when nothing was edited');
 ok(await p.evaluate(()=>!document.querySelector('[data-act=resetfile]')&&!!document.getElementById('files')),'the drop zone is back and the reset button is gone');
 // reset after work: two clicks
 await p.click('[data-act=sample]'); await p.waitForTimeout(200);
 await p.evaluate(()=>{ S.cleanOk=true; S.inferred=true; render(); });
 await p.click('[data-act=resetfile]'); await p.waitForTimeout(100);
 ok(await p.evaluate(()=>S.sheets.length>0&&/Click again/.test(document.querySelector('[data-act=resetfile]').textContent)),'after cleaning/inferring, the first click only asks for a second click');
 await p.click('[data-act=resetfile]'); await p.waitForTimeout(100);
 ok(await p.evaluate(()=>S.sheets.length===0&&!S.cleanOk&&!S.inferred&&!S.resetAsk),'the second click clears everything');
 // timers
 ok(await p.evaluate(()=>estGet('ctx')===60&&estGet('infer')===60&&estGet('file')===1000000),'defaults: 60 s for context and structure, 1 MB/s for files');
 await p.evaluate(()=>{ estSet('ctx',42); }); ok(await p.evaluate(()=>estGet('ctx')===42),'the last duration is remembered for the next estimate');
 await p.evaluate(()=>{ S.step=2; S.busy='file'; clockStart('file',30,{note:'file 1 of 2'}); render(); });
 let t=await p.evaluate(()=>document.getElementById('busyclock')&&document.getElementById('busyclock').textContent);
 ok(/^file 1 of 2 · \d+:\d\d elapsed, about \d+:\d\d left$/.test(t||''),'file step shows progress, elapsed time and an estimate: '+t);
 ok(await p.evaluate(()=>document.getElementById('busyclock').className==='timer'),'the file timer uses the one timer chip (timer)');
 await p.waitForTimeout(1300); let t2=await p.evaluate(()=>document.getElementById('busyclock').textContent);
 ok(t2!==t,'the file timer ticks: '+t2);
 await p.evaluate(()=>{ S.clock.t0-=60000; }); await p.waitForTimeout(700);
 ok(/taking longer than the estimate/.test(await p.evaluate(()=>document.getElementById('busyclock').textContent)),'past the estimate it says so instead of a negative time');
 await p.evaluate(()=>{ S.busy=''; clockStop(); S.step=0; S.busy='ctx'; clockStart('ctx',estGet('ctx')); render(); });
 ok(await p.evaluate(()=>/about \d+:\d\d left/.test((document.getElementById('busyclock')||{}).textContent||'')),'context step shows elapsed time and an estimate');
 await p.evaluate(()=>{ S.busy=''; clockStop(); S.step=2; render(); }); await p.click('[data-act=sample]'); await p.waitForTimeout(200);
 await p.evaluate(()=>{ S.busy='infer'; S.infer={stage:'ask',t0:Date.now()}; S.step=3; clockStart('infer',estGet('infer')); render(); });
 ok(await p.evaluate(()=>/about \d+:\d\d left/.test((document.getElementById('inferclock')||{}).textContent||'')),'"Claude is shaping the structure" shows elapsed time and an estimate');
 await p.waitForTimeout(1200); ok(await p.evaluate(()=>/^\d+:\d\d elapsed/.test(document.getElementById('inferclock').textContent)),'the structure timer ticks');
 ok(await p.evaluate(()=>{ const a=document.getElementById('inferclock'); return !!a&&a.className==='timer'; }),'the structure timer uses the shared timer chip');
 // real file load with a CSV: timer is cleared at the end
 await p.evaluate(()=>{ S.busy=''; S.clock=null; S.sheets=[]; S.plan=null; S.mapping=null; S.step=2; render(); }); // empty first: the sample loaded above must not satisfy the check
 await p.setInputFiles('#files',{name:'acme.csv',mimeType:'text/csv',buffer:Buffer.from('Email,First name,Last name,Site\na@example.com,A,One,Depot 1\nb@example.com,B,Two,Depot 2\n')}); await p.waitForTimeout(800);
 ok(await p.evaluate(()=>S.sheets.length===1&&S.sheets[0].file==='acme.csv'&&S.sheets[0].rows.length===2&&S.clock===null&&S.busy===''),'after a real file load the timer is stopped and the page is not busy');
 ok(errs.length===0,'no page errors'+(errs.length?': '+errs[0]:''));
 console.log(fails?('\n'+fails+' FAILED'):'\nALL PASSED'); await b.close(); process.exit(fails?1:0);
})();
