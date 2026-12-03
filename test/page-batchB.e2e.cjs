// Browser tests: Structure validation, demo-only step, access example, level names, fields for unmapped columns. Needs Playwright.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'bb-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve(process.env.PAGE_SRC||'docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
const STUB=`(()=>{ window.__prompts=[]; const s=async()=>({text:''}); s.json=async(p)=>{ window.__prompts.push(p); const ns=[...p.matchAll(/^(\\d) \\| /gm)].map(m=>m[1]); return {labels:Object.fromEntries(ns.map((n,i)=>[n,i?'Depot':'Country'])),why:'Sites below the country are depots.'}; }; window.claude={use:async(n)=>n==='sample'?s:null};})();`;
(async()=>{
 const b=await chromium.launch(); const ctx=await b.newContext({viewport:{width:1200,height:1000}}); const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.addInitScript(STUB); await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(700);
 await p.evaluate(()=>{ S.sheets=[{file:'f.csv',name:'Users',headers:['Email','First name','Last name','Site','Team','Contract type','Mentor','Phone'],rows:[
  ['a@x.test','A','One','Leeds','Cooks','Permanent','Dana','1'],['b@x.test','B','Two','Leeds','Cooks','Temp','Dana','2'],['c@x.test','C','Three','Hull','Cooks','Permanent','Eli','3'],['d@x.test','D','Four','Hull','Cooks','Temp','Eli','4'],['e@x.test','E','Five','York','Cleaners','Permanent','Fay','5'],['f@x.test','F','Six','York','Cleaners','Temp','Fay','6']]}];
  S.mapping=profileSheets(); buildPlan(); S.cleanOk=true; S.step=4; S.tab='sites'; render(); });
 // fields for columns with no home (Clean step)
 const fc=await p.evaluate(()=>fieldCandidates().map(f=>[f.name,f.inferred,f.type]));
 ok(JSON.stringify(fc.find(x=>x[0]==='Contract type'))==='["Contract type","user","SELECT"]','a per-person column becomes a suggested user field (list of choices)');
 ok(JSON.stringify(fc.find(x=>x[0]==='Mentor'))==='["Mentor","site","STRING"]','a column fixed per site becomes a suggested site field');
 ok(!fc.some(x=>x[0]==='Phone'),'noise columns (phone) are not proposed');
 await p.evaluate(()=>{ S.step=3; render(); }); ok(await p.evaluate(()=>!!document.querySelector('#fieldscard')&&/Contract type/.test(document.querySelector('#fieldscard').innerText)),'the Clean step shows the proposal with examples');
 const fl=await p.evaluate(()=>JSON.parse(planJson('')).fields); const ct=fl.find(f=>f.name==='Contract type'), rm=fl.find(f=>f.name==='Mentor');
 ok(ct&&ct.place==='user'&&ct.type==='FIELD_VALUE_TYPE_SELECT'&&ct.values['a@x.test']==='Permanent'&&ct.options.includes('Temp'),'plan carries the user field with its type, options and each person\'s value');
 ok(rm&&rm.place==='site'&&rm.values['Leeds']==='Dana','plan carries the site field with a value per site');
 await p.selectOption('[data-fieldplace="0|Contract type"]','skip'); ok(await p.evaluate(()=>!JSON.parse(planJson('')).fields.some(f=>f.name==='Contract type')),'"Do not create" removes it from the plan');
 // Structure: validate each tab. A tab with no alert and no warning validates itself; here a warning is forced on every tab so the manual tick is tested
 await p.evaluate(()=>{ window.__checks0=checks; checks=()=>window.__checks0().concat(TABS_ALL.map(k=>({tab:k,cls:'warn',t:'Check',m:'forced warning'}))); S.step=4; S.tab='sites'; S.tabOk={}; render(); });
 ok(await p.evaluate(()=>!!document.querySelector('#tabcheck-sites [data-tabok=sites]')&&/Needs your input: validate this tab/.test(document.querySelector('#tabcheck-sites').innerText)),'each tab ends with live checks and a validation box, in the waiting colour');
 ok(await p.evaluate(()=>!document.querySelector('.row [data-act=step][data-i="5"]')&&!!document.querySelector('.row [data-act=nexttab]')),'the bottom button walks the tabs; the demo button only appears once the four tabs are validated');
 for(const k of ['sites','groups','roles','people']){ await p.evaluate((k)=>{ S.tab=k; render(); },k); await p.check('[data-tabok='+k+']'); }
 ok(await p.evaluate(()=>structureOk()&&!document.querySelector('.row [data-act=step][data-i="5"]').disabled&&stepDone(4)),'once all four are validated the step is done and the demo unlocks');
 await p.evaluate(()=>{ S.tab='groups'; S.plan.groups[0].description='Changed'; render(); }); ok(await p.evaluate(()=>!tabValid('groups')&&tabValid('sites')&&!structureOk()),'editing a tab removes only its validation');
 await p.evaluate(()=>{ S.plan.sites[0].name='Site to confirm'; S.tab='sites'; render(); }); ok(await p.evaluate(()=>document.querySelector('[data-tabok=sites]').disabled),'a blocking check disables the validation box');
 await p.evaluate(()=>{ S.plan.sites[0].name='Acme'; checks=window.__checks0; render(); });
 ok(await p.evaluate(()=>{ S.tabOk={}; S._chk=null; return TABS_ALL.filter(k=>tabAuto(k)).length>=1; }),'a tab with no alert or warning validates itself');
 // seats moved to the People tab, nothing left in the demo step
 await p.evaluate(()=>{ S.tab='people'; render(); }); ok(await p.evaluate(()=>/Users: seats and permission sets/.test(document.body.innerText)),'seats and permission sets are on the People tab');
 // locked step toast
 await p.evaluate(()=>{ S.tabOk={}; S.step=4; render(); }); await p.evaluate(()=>{ document.querySelector('.steps [data-i="5"]').click(); }); ok(await p.evaluate(()=>S.step===4),'the step bar does not skip validation');
 // demo only
 await p.evaluate(()=>{ for(const k of TABS_ALL) S.tabOk[k]=tabSig(k); S.step=5; render(); });
 const dm=await p.evaluate(()=>document.body.innerText);
 ok(/Demo/.test(dm)&&!/Fix before the upload|Seat summary|Send welcome emails/.test(dm)&&await p.evaluate(()=>!!document.querySelector('.demo')),'step 6 is the demo only: no checks, seats or options');
 ok(await p.evaluate(()=>{ const d=document.querySelector('details.card.flat'); return !!d&&/Decisions behind this setup/.test(d.innerText)&&/Sites:/.test(d.textContent)&&/People:/.test(d.textContent); }),'it lists what was decided (not how)');
 ok(/Why this structure/.test(dm)&&/it reaches those people on every site they work at/.test(dm),'without a call example, the access example is built from this plan');
 ok(await p.evaluate(()=>!document.querySelector('#demou')),'the person picker is gone');
 await p.evaluate(()=>{ S.ctx.ledger=[{id:'l1',topic:'example',kind:'none',value:'',statement:'Forklift refresher is assigned to Cooks at Leeds before the pilot',quote:'we start with the pilot at Leeds',source:'Call 12 Nov',group:'Cooks',site:'Leeds',status:'proposed'}]; render(); });
 const dm2=await p.evaluate(()=>document.querySelector('.demo').innerText);
 ok(/Forklift refresher is assigned to Cooks at Leeds/.test(dm2)&&/we start with the pilot at Leeds/.test(dm2)&&/the group Cooks has 4 people/.test(dm2),'a call example is used first, with its quote, and tied to the real group');
 // level names
 await p.evaluate(()=>{ S.step=4; S.tab='sites'; render(); });
 await p.evaluate(()=>{ document.querySelector('#lvlcard').open=true; });
 await p.click('[data-act=proplevels]'); await p.waitForTimeout(400);
 ok(await p.evaluate(()=>document.querySelector('[data-lvl]').value==='Country'&&/Mitti\'s API can read these names, not set them/.test(document.querySelector('#lvlcard').innerText)),'level names are proposed and the card says Mitti cannot set them through the API');
 ok(await p.evaluate(()=>{ const l=JSON.parse(planJson('')).levelLabels; return Object.values(l).includes('Country'); }),'the plan carries the names that differ from the account');
 ok(errs.length===0,'no page errors'+(errs.length?': '+errs[0]:''));
 console.log(fails?('\n'+fails+' FAILED'):'\nALL PASSED'); await b.close(); process.exit(fails?1:0);
})();
