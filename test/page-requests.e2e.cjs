// Browser test of the onboarding request picker (Context step) with a stubbed Salesforce connector. Needs Playwright.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'req-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve(process.env.PAGE_SRC||'docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
const R=(id,name,team,acct,owner,status)=>({attributes:{type:'CSM_Requests__c'},Id:id,Name:name,Team__r:team?{Name:team}:null,Account_Name__c:acct,Owner:owner?{Name:owner}:null,Owner_Name__c:owner,Status__c:status});
const RECORDS=[R('a1B000000000001AAA','AC -17548','Disney','disney.com AMER','Christina Gibson','New'),R('a1B000000000002AAA','AC -17550','Pirtek Master Account','pirtek.com.au APAC','Jus Sangalang','Working'),R('a1B000000000003AAA','CS-16437','Silversea Turnaround Operation','silversea.com','Cecilia Colo','Build'),R('a1B000000000004AAA','AC -17549','ST Telemedia (Thailand)','STT GDC Pte LTD','Jus Sangalang','Working'),R('a1B000000000005AAA','AC -17400','Silverline Fittings','silverline.com EMEA','Rebecca Critchley','Plan')];
const STUB=(mode)=>`(()=>{ window.__mcp=[]; const RECS=${JSON.stringify(RECORDS)};
 window.claude={use:async(n)=>n==='mcp'&&'${mode}'!=='nomcp'?{callTool:async(server,tool,input)=>{ window.__mcp.push({server,tool,q:input.q||input.query||input.message||''});
   if(tool==='soqlQuery'&&/FROM CSM_Requests__c WHERE Request_Type__c/.test(input.q)){ if('${mode}'==='error'&&!window.__ok) throw {message:'INSUFFICIENT_ACCESS'}; return {payload:JSON.stringify({totalSize:RECS.length,done:true,records:RECS})}; }
   if(tool==='soqlQuery'&&/FIELDS\\(ALL\\) FROM CSM_Requests__c/.test(input.q)) return {payload:JSON.stringify({totalSize:1,done:true,records:[{Id:'a1B000000000001AAA',Name:'AC -17548',AC_Request_Name__c:'AC -17548 | Onboarding Request for Disney',Account_Name__c:'disney.com AMER',Status__c:'New'}]})};
   return {payload:'ok'}; }}:null};})();`;
(async()=>{
 const b=await chromium.launch(); const ctx=await b.newContext({viewport:{width:1100,height:900}}); const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.addInitScript(STUB('ok')); await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(800);
 const txt=()=>p.evaluate(()=>document.body.innerText); const listCalls=()=>p.evaluate(()=>window.__mcp.filter(c=>/Request_Type__c/.test(c.q)).length);
 let t=await txt();
 ok(await p.evaluate(()=>!!document.querySelector('#acq')),'Context step has the request search box');
 ok(await p.evaluate(()=>{const d=document.querySelector('details.sec');return !!d&&!d.open&&/Use a Salesforce link instead/.test(d.textContent);}),'the pasted link is hidden by default (collapsed)');
 ok(/5 active onboarding requests/.test(t),'requests are loaded once and counted');
 // threshold
 await p.fill('#acq','di'); ok(await p.evaluate(()=>document.querySelector('#reqlist').innerHTML.trim()===''),'no list below 3 characters');
 await p.fill('#acq','dis'); await p.waitForTimeout(100);
 const row=await p.evaluate(()=>{const r=document.querySelector('.reqrow');return r?[...r.children].map(c=>c.textContent.trim()):null;});
 ok(row&&row.join('|')==='AC-17548|Disney|Christina Gibson|New','list appears at 3 characters with AC-ID | Team | Owner | Phase: '+(row||[]).join(' | '));
 ok(await p.evaluate(()=>[...document.querySelectorAll('.reqhead span')].map(s=>s.textContent).join()==='AC-ID,Team,Owner,Phase'),'column headings: AC-ID, Team, Owner, Phase');
 // matching by AC number (with or without the space/dash), team, owner
 for(const [q,n,why] of [['ac17548',1,'AC number without spaces'],['AC -17548',1,'AC number as written in Salesforce'],['16437',1,'older CS- number'],['jus san',2,'owner'],['silver',2,'team (two matches)'],['xyzxyz',0,'no match']]){
   await p.fill('#acq',q); await p.waitForTimeout(60); const c=await p.evaluate(()=>document.querySelectorAll('.reqrow').length);
   ok(c===n,'search '+JSON.stringify(q)+' -> '+n+' ('+why+'), got '+c); }
 await p.fill('#acq','xyzxyz'); ok(/No active onboarding request matches/.test(await p.evaluate(()=>document.querySelector('#reqlist').innerText)),'empty result is explained');
 // newest first
 await p.fill('#acq','AC-'); await p.waitForTimeout(60);
 ok((await p.evaluate(()=>[...document.querySelectorAll('.reqrow .mono')].map(e=>e.textContent)))[0]==='AC-17550','sorted by number, newest first');
 // keyboard: type, arrow down, enter
 await p.fill('#acq','silver'); await p.press('#acq','ArrowDown'); await p.press('#acq','Enter'); await p.waitForTimeout(150);
 const sel1=await p.evaluate(()=>S.ctx.sel&&S.ctx.sel.ac); ok(sel1==='AC-17400'||sel1==='CS-16437','keyboard (arrow + Enter) selects a row: '+sel1);
 await p.click('[data-act=clearreq]'); await p.waitForTimeout(100);
 // click selection
 await p.fill('#acq','disney'); await p.click('.reqrow'); await p.waitForTimeout(150); t=await txt();
 ok(/AC-17548/.test(t)&&/Disney/.test(t)&&/Owner Christina Gibson/.test(t),'selected request shown as a summary');
 ok(await p.evaluate(()=>!document.querySelector('[data-act=ctx]').disabled),'Gather context is enabled after choosing');
 // gather: Salesforce record query by id + search by team
 await p.click('[data-act=ctx]'); await p.waitForTimeout(900);
 const calls=await p.evaluate(()=>window.__mcp);
 ok(calls.some(c=>c.tool==='soqlQuery'&&/FIELDS\(ALL\) FROM CSM_Requests__c WHERE Id = 'a1B000000000001AAA'/.test(c.q)),'Gather reads the chosen AC Request by Id');
 ok(calls.some(c=>c.server==='Glean'&&/Disney/.test(c.q)),'Gong and doc searches use the team name');
 ok(await listCalls()===1,'the request list was read from Salesforce once, not on every render');
 ok(errs.length===0,'no page errors'+(errs.length?': '+errs.join(' | '):''));
 // phone width
 const ph=await ctx.newPage(); await ph.setViewportSize({width:400,height:860}); await ph.addInitScript(STUB('ok')); await ph.goto('file://'+DIR+'/page.html'); await ph.waitForTimeout(800);
 await ph.fill('#acq','sil'); await ph.waitForTimeout(150);
 ok(await ph.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'phone width: no horizontal scroll');
 await ph.screenshot({path:path.join(DIR,'phone.png')}); console.log('screenshot',path.join(DIR,'phone.png'));
 // error + retry
 const e=await ctx.newPage(); await e.addInitScript(STUB('error')); await e.goto('file://'+DIR+'/page.html'); await e.waitForTimeout(800); await e.fill('#acq','dis'); await e.waitForTimeout(100);
 ok(/INSUFFICIENT_ACCESS/.test(await e.evaluate(()=>document.querySelector('#reqlist').innerText)),'a Salesforce error is shown');
 await e.evaluate(()=>{window.__ok=true;}); await e.click('[data-act=reqretry]'); await e.waitForTimeout(500); await e.fill('#acq','dis'); await e.waitForTimeout(100);
 ok(await e.evaluate(()=>document.querySelectorAll('.reqrow').length)===1,'Try again loads the list');
 // no connector
 const n=await ctx.newPage(); await n.addInitScript(STUB('nomcp')); await n.goto('file://'+DIR+'/page.html'); await n.waitForTimeout(800);
 ok(await n.evaluate(()=>document.querySelector('#acq').disabled&&document.querySelector('[data-act=ctx]').disabled),'without the connector the box and Gather are disabled');
 // link fallback
 const l=await ctx.newPage(); await l.addInitScript(STUB('ok')); await l.goto('file://'+DIR+'/page.html'); await l.waitForTimeout(800);
 await l.evaluate(()=>{document.querySelector('details.sec').open=true;}); await l.fill('#sfurl','https://x.lightning.force.com/lightning/r/CSM_Requests__c/a1B000000000002AAA/view');
 ok(await l.evaluate(()=>!document.querySelector('[data-act=ctx]').disabled),'the pasted link still works as a fallback');
 console.log(fails?('\n'+fails+' FAILED'):'\nALL PASSED'); await b.close(); process.exit(fails?1:0);
})();
