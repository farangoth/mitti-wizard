// Browser test: while Claude works, or when a button is unavailable, the page says why. Needs Playwright.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'wait-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve('docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
const STUB=`(()=>{ window.__prompts=[]; const s=async()=>({text:''});
 s.json=async(p)=>{ window.__prompts.push(p);
   if(/Return JSON only: \\{"levels"/.test(p)){ await new Promise(r=>setTimeout(r,500)); return {levels:[{level:4,type:'regions',consistent:true,outliers:[],note:''},{level:5,type:'cities',consistent:true,outliers:[],note:''}],summary:'One type per level.'}; }
   if(/Task: decide for every column/.test(p)){ await new Promise(r=>setTimeout(r,1500)); return {columns:[],sheetValueAs:[],siteTree:[{name:'Spain',children:[{name:'Madrid',children:[]}]}],siteDescriptions:[],groups:[{name:'Field Technicians',description:'Field staff',rationale:''}],roles:[],valueMaps:{},subsites:[],warnings:[],notes:['A note']}; }
   const rows=[...p.matchAll(/^(i\\d+) \\| (.*)$/gm)]; return {d:Object.fromEntries(rows.map(m=>[m[1],'Described '+m[1]]))}; };
 window.claude={use:async(n)=>n==='sample'?s:null};})();`;
(async()=>{
 const b=await chromium.launch(); const ctx=await b.newContext({viewport:{width:1100,height:1000}}); const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.addInitScript(STUB); await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(700);
 const txt=()=>p.evaluate(()=>document.body.innerText);
 // File step: the next button says why it is disabled
 await p.evaluate(()=>{S.step=2;render();}); let t=await txt();
 ok(/Upload a customer file first\./.test(t)&&await p.evaluate(()=>[...document.querySelectorAll('button')].some(b=>b.disabled&&/Continue to cleaning/.test(b.textContent)&&b.title==='Upload a customer file first.')),'File step: "Continue" is disabled and says why (also in its tooltip)');
 await p.click('[data-act=sample]'); await p.waitForTimeout(300);
 await p.evaluate(()=>{S.skipped={0:true,1:true};S.step=3;S.issues.push({id:'w1',type:'nosite',sev:'warn',note:'a warning is left'});render();}); await p.waitForTimeout(200); t=await txt();
 ok(/Check the alerts and warnings above, then tick the box\./.test(t)&&await p.evaluate(()=>{const b=document.querySelector('[data-act=infer]');return b.disabled&&b.title==='Check the alerts and warnings above, then tick the box.';}),'Clean step: before confirming, both buttons say what is missing');
 // confirm, then run the inference and look at the wait
 await p.evaluate(()=>{S.cleanOk=true;render();}); await p.waitForTimeout(100);
 ok(!(await p.evaluate(()=>document.querySelector('[data-act=infer]').disabled)),'after confirming, the Claude button is enabled');
 await p.click('[data-act=infer]'); await p.waitForTimeout(500);
 t=await txt();
 const mid=await p.evaluate(()=>({infer:document.querySelector('[data-act=infer]').disabled,code:document.querySelector('[data-act=infercode]').disabled,box:!!document.getElementById('inferbox'),stages:[...document.querySelectorAll('#inferbox li')].map(l=>l.className+':'+l.textContent.trim())}));
 ok(mid.infer&&mid.code,'while Claude works, both buttons are disabled');
 ok(/Claude is working: Asking Claude to propose sites, groups and roles\./.test(t),'the page says what Claude is doing right now');
 ok(mid.box&&mid.stages.length===4&&/^done:✓ Reading your file/.test(mid.stages[0])&&/^on:● Asking Claude/.test(mid.stages[1])&&/^:○ Checking that each level/.test(mid.stages[3]),'a progress list shows the 4 stages: '+mid.stages.join(' | '));
 await p.waitForTimeout(1200);
 ok(/Claude is working: Checking that each level holds one type of site/.test(await txt())||await p.evaluate(()=>S.step===4),'the last stage is the level-consistency check');
 await p.waitForFunction(()=>S.step===4,null,{timeout:10000}); await p.waitForTimeout(300);
 const calls=await p.evaluate(()=>window.__prompts.filter(x=>/Return JSON only: \{"levels"/.test(x)).length);
 ok(calls===0,'the inference does not ask Claude to check the levels by itself any more ('+calls+'): the rules do it');
 ok(await p.evaluate(()=>codeLevels().length>0&&codeLevels().every(x=>x.consistent)),'the level check by rules is ready for the Structure step');
 ok(await p.evaluate(()=>!S.busy&&!document.getElementById('inferbox')),'the wait ends cleanly: not busy, progress card gone');
 // Claude unavailable
 const q=await ctx.newPage(); await q.goto('file://'+DIR+'/page.html'); await q.waitForTimeout(600);
 await q.evaluate(()=>{S.step=2;render();}); await q.click('[data-act=sample]'); await q.waitForTimeout(200);
 await q.evaluate(()=>{S.step=3;S.cleanOk=true;render();}); await q.waitForTimeout(150);
 const t2=await q.evaluate(()=>document.body.innerText);
 ok(/Claude is not available in this view\. Use "Use rules only" instead\./.test(t2),'without Claude the page says so and points to the alternative');
 ok(errs.length===0,'no page errors'+(errs.length?': '+errs.join(' | '):''));
 console.log(fails?('\n'+fails+' FAILED'):'\nALL PASSED'); await b.close(); process.exit(fails?1:0);
})();
