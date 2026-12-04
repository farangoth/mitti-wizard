// Browser tests: Feedback mode of the TEST page (verdicts saved to the page database, test-organisation lock),
// and the live page staying clean. Fictional values only. Needs Playwright.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const wrap=(h)=>'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+h+'</body></html>';
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'fb-')); const LIVE=fs.readFileSync(path.resolve('docs/mitti-onboarding-wizard.html'),'utf8');
const STUB=`(()=>{ const store=new Map(); const subs=new Map(); window.__store=store;
 const notify=(p)=>{ (subs.get(p)||[]).forEach(f=>f()); };
 const snapOf=(p)=>({id:p.split('/').pop(),exists:store.has(p),data:()=>store.has(p)?JSON.parse(JSON.stringify(store.get(p))):undefined});
 const doc=(p)=>({set:async(d)=>{store.set(p,JSON.parse(JSON.stringify(d)));notify(p);},delete:async()=>{store.delete(p);notify(p);},get:async()=>snapOf(p),onSnapshot:(next)=>{const f=()=>next(snapOf(p)); if(!subs.has(p)) subs.set(p,[]); subs.get(p).push(f); setTimeout(f,0); return ()=>{};}});
 window.claude={use:async(n)=>n==='db'?{doc}:n==='comments'?{canSendToClaude:async()=>'available',anchorFor:async()=>({path:'x'}),sendToClaude:async()=>({})}:null};})();`;
const FIXTURE=()=>{ const H=['Email','Nom','Prénom','SITE D\'INTERVENTION','TOUS SITES','Départements']; const rows=[]; const sites=['Lyon','Paris','Nice']; let i=0;
  for(let reg=0;reg<10;reg++) for(let t=0;t<20;t++){ i++; rows.push(['p'+i+'@ex.fr','Nom'+i,'Prenom'+i,sites[i%3],'','EMEA'+reg+'[TEAM '+String.fromCharCode(65+t)+']']); }
  rows.push(['boss@ex.fr','Chef','Big','ALL','','EMEA0[TEAM A]']);
  S.sheets=[{file:'f.xlsx',name:'Export',headers:H,rows}]; S.ctx.sel={id:'1',ac:'AC-1',team:'Acme Corp',owner:'x',status:'Plan'}; S.mapping=profileSheets(); buildPlan(); S.step=3; render(); };
(async()=>{
 const {makeTestPage}=await import(path.resolve('build-test.mjs'));
 fs.writeFileSync(path.join(DIR,'test.html'),wrap(makeTestPage(LIVE))); fs.writeFileSync(path.join(DIR,'live.html'),wrap(LIVE));
 const b=await chromium.launch();
 const open=async(f)=>{ const p=await (await b.newContext({viewport:{width:1200,height:1000}})).newPage(); p.errs=[]; p.on('pageerror',e=>p.errs.push(e.message)); await p.addInitScript(STUB); await p.goto('file://'+DIR+'/'+f); await p.waitForTimeout(600); return p; };
 const fb=(p)=>p.evaluate(()=>Object.fromEntries([...window.__store].filter(([k])=>k.startsWith('feedback/'))));

 // the live page: no bar, no buttons, nothing recorded
 const L=await open('live.html'); await L.evaluate(FIXTURE); 
 ok(await L.evaluate(()=>!document.querySelector('.testbar')&&!document.querySelector('[data-fb]')&&!/TEST VERSION/.test(document.body.innerText)),'live page: no test banner and no verdict buttons');
 await L.click('[data-act=ungroup]'); await L.click('[data-act=step][data-i="2"]'); await L.waitForTimeout(200);
 ok(Object.keys(await fb(L)).length===0,'live page: using the file check records nothing');
 ok(L.errs.length===0,'live page: no page errors '+L.errs.join('|')); 

 // the test page
 const p=await open('test.html'); await p.evaluate(FIXTURE);
 ok(await p.evaluate(()=>/TEST VERSION/.test(document.querySelector('.testbar').innerText)&&/only to your own Mitti test organisation/.test(document.querySelector('.testbar').innerText)&&/TEST/.test(document.title)),'test page: a disclaimer bar at the top names the test-organisation rule; the tab title says TEST');
 ok(await p.evaluate(()=>document.querySelector('#app').firstElementChild.classList.contains('testbar')),'the disclaimer is the first thing on the page');
 await p.fill('#fbLabel','Test A'); await p.dispatchEvent('#fbLabel','change'); await p.waitForTimeout(100);
 ok(await p.evaluate(()=>!!document.querySelector('[data-fb="allsites|accepted"]')&&!!document.querySelector('[data-fb="allsites|refused"]')),'every finding of the file check has a ✓ and a ✗');
 await p.click('[data-fb="allsites|accepted"]'); await p.waitForTimeout(200);
 let st=await fb(p); const a1=st['feedback/test-a__allsites'];
 ok(a1&&a1.verdict==='accepted'&&a1.label==='Test A'&&a1.title==='All-sites access','✓ saves feedback/<label>__<rule> with the verdict: '+JSON.stringify(a1));
 ok(a1&&!('line' in a1),'no value text is stored by default');
 await p.click('[data-act=ungroup]'); await p.waitForTimeout(200);
 st=await fb(p); const g=st['feedback/test-a__groups'];
 ok(g&&g.verdict==='changed'&&g.act==='ungroup','pressing the override button records "changed" with the act: '+JSON.stringify(g&&[g.verdict,g.act]));
 await p.click('[data-act=step][data-i="2"]'); await p.waitForTimeout(250);
 st=await fb(p);
 ok(st['feedback/test-a__top']&&st['feedback/test-a__top'].verdict==='kept','leaving the step records the untouched findings as "kept": '+Object.keys(st).join(','));
 ok(st['feedback/test-a__allsites'].verdict==='accepted'&&st['feedback/test-a__groups'].verdict==='changed','an explicit verdict or override is never replaced by "kept"');
 ok(st['feedback/meta']&&st['feedback/meta'].count>=3&&st['feedback/meta'].label==='Test A','feedback/meta is written with the count');
 // values + note + refuse
 await p.evaluate(()=>{ S.step=3; render(); }); await p.check('#fbVals'); await p.waitForTimeout(100);
 await p.click('[data-fb="allsites|refused"]'); await p.fill('[data-fbnote="allsites"]','ALL means one region'); await p.dispatchEvent('[data-fbnote="allsites"]','change'); await p.waitForTimeout(250);
 st=await fb(p); const a2=st['feedback/test-a__allsites'];
 ok(a2.verdict==='refused'&&a2.note==='ALL means one region'&&/marked "all sites"/.test(a2.line||''),'✗ + note + "include values" store the verdict, the note and the finding text');
 ok(a2.history.length===2&&a2.history[0].verdict==='accepted','the history keeps the earlier verdict: '+JSON.stringify(a2.history.map(h=>h.verdict)));
 // test org lock
 await p.fill('#fbOrg','Acme Test Org'); await p.dispatchEvent('#fbOrg','change'); await p.waitForTimeout(150);
 st=await fb(p); ok(st['feedback/config']&&st['feedback/config'].testOrg==='Acme Test Org','the test organisation name is saved in feedback/config');
 const lock=await p.evaluate(()=>{ HAND.whoReq='q1'; const mk=(o)=>{ HAND.who={reqId:'q1',ok:true,orgName:o}; return whoOk(); }; S.ho.override=true; FB.testOrg='';
   const none=mk('Acme Test Org'); FB.testOrg='Acme Test Org'; return {none,right:mk('Acme Test Org'),other:mk('Some Customer Ltd'),near:mk('Acme Test Org Two')}; });
 ok(lock.none===false&&lock.right===true&&lock.other===false&&lock.near===false,'the token passes only for exactly your test organisation, and the "right account" override cannot bypass it: '+JSON.stringify(lock));
 await p.evaluate(()=>{ S.step=6; HAND.who={reqId:'q1',ok:true,orgName:'Some Customer Ltd'}; HAND.whoReq='q1'; render(); });
 ok(await p.evaluate(()=>/Not your test organisation/.test(document.body.innerText)&&!document.querySelector('#hopane-2')),'a token for another organisation shows a red message and opens no further pane');
 await p.evaluate(()=>{ FB.testOrg=''; HAND.who=null; HAND.hint=''; render(); });
 ok(await p.evaluate(()=>{ const b=document.querySelector('[data-act=checktok]'); return !b||b.disabled; }),'without a test organisation name the token check is locked');
 ok(p.errs.length===0,'test page: no page errors '+p.errs.join('|'));
 await b.close(); console.log(fails?fails+' FAILED':'ALL PASSED'); process.exit(fails?1:0);
})();
