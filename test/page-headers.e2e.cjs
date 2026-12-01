// Browser test: sheets with the same headers share one column map, and French plural headers are read. Needs Playwright.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'hdr-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve('docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
(async()=>{
 const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1100,height:1000}})).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(600);
 await p.evaluate(()=>{
   const H=['MATRICULES','NOMS','PRENOMS','Emplois et qualifications','Départements',"SITE D'INTERVENTION",'Email'];
   const row=(i,t)=>['M'+i,'Dupont'+i,'Anne'+i,t,['RH','IT','Ops'][i%3],['Lyon','Paris','Lille','Nice'][i%4],'p'+i+'@ex.fr'];
   const mk=(name,n)=>({file:'equipes.xlsx',name,headers:H.slice(),rows:Array.from({length:n},(_,i)=>row(i+(name.length*7),'Chef'))});
   S.sheets=[mk('Nord',12),mk('Sud',9),mk('Est',6)];
   S.sheets.push({file:'autre.xlsx',name:'Autre',headers:['Name','Mail'],rows:[['A B','a@b.fr'],['C D','c@d.fr'],['E F','e@f.fr']]});
   S.mapping=profileSheets(); buildPlan(); S.step=3; render();
 });
 const roles=await p.evaluate(()=>S.mapping.sheets[0].cols);
 ok(roles['MATRICULES'].as==='empid'&&roles['NOMS'].as==='last_or_full'||roles['NOMS'].as==='last'||roles['NOMS'].as==='full','MATRICULES is an ID, NOMS a name: '+JSON.stringify(Object.fromEntries(Object.entries(roles).map(([k,v])=>[k,v.as]))));
 ok(roles['PRENOMS'].as==='first'&&roles['Départements'].as==='group'&&roles["SITE D'INTERVENTION"].as==='site'&&roles['Email'].as==='email'&&roles['Emplois et qualifications'].as==='job','PRENOMS first name, Départements group, site, email, job');
 const g=await p.evaluate(()=>sheetGroups().map(x=>x.idx.length));
 ok(JSON.stringify(g)==='[3,1]','3 sheets share one map, the other sheet has its own: '+JSON.stringify(g));
 const cards=await p.evaluate(()=>[...document.querySelectorAll('details.card')].filter(d=>/How|sheets with the same columns|Autre/.test(d.querySelector('summary').textContent)).map(d=>d.querySelector('summary').textContent.replace(/\s+/g,' ').trim()));
 ok(cards.length===2&&/3 sheets with the same columns/.test(cards[0])&&/Nord, Sud, Est/.test(cards[0]),'the Clean step shows one card for the 3 sheets: '+cards.join(' || '));
 // change one column on the shared map: all three sheets follow
 await p.evaluate(()=>{ const sel=document.querySelector('select[data-colmap="0|3"]'); sel.value='ignore'; sel.dispatchEvent(new Event('change',{bubbles:true})); });
 await p.waitForTimeout(200);
 const after=await p.evaluate(()=>S.mapping.sheets.slice(0,3).map(m=>m.cols['Emplois et qualifications'].as));
 ok(after.every(x=>x==='ignore'),'changing a column on the shared map changes it on every sheet: '+after.join(','));
 const det=await p.evaluate(()=>{ S.step=2; render(); return document.body.innerText; });
 ok(/3 sheets/.test(det)&&/Same columns on every sheet/.test(det),'the upload step lists the 3 sheets as one row');
 ok(errs.length===0,'no page errors '+errs.join(' | '));
 await b.close(); console.log(fails?fails+' FAILED':'ALL PASSED'); process.exit(fails?1:0);
})();
