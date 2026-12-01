// Browser test: the same site written with fewer upper levels takes the fullest path; two parents are never guessed. Fictional data only.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'sitepaths-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"></head><body>'+fs.readFileSync(path.resolve('docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
(async()=>{
 const b=await chromium.launch(); const p=await (await b.newContext()).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(500);
 const H=['Email','First name','Last name','Region','Country','Site'];
 const run=(rows)=>p.evaluate((rows)=>{ S.sheets=[{file:'f.xlsx',name:'Export',headers:['Email','First name','Last name','Region','Country','Site'],rows}]; S.account=null; S.overrides={}; S.mapping=profileSheets(); buildPlan(); const o={}; S.plan.users.forEach(u=>o[u.email]=u.sites); return {u:o,notes:S.issues.map(i=>i.type+'|'+i.note)}; },rows);
 let r=await run([['a@x.test','A','One','North','USA','Springfield'],['b@x.test','B','Two','North','','Springfield'],['c@x.test','C','Three','','','Springfield'],['d@x.test','D','Four','North','USA','Shelbyville']]);
 const full=r.u['a@x.test'][0]; ok(full.split(' > ').length===3&&full.endsWith('Springfield'),'the fullest row has three levels: '+full);
 ok(JSON.stringify(r.u['b@x.test'])===JSON.stringify([full]),'a row with only one upper level takes the other from the fullest path: '+JSON.stringify(r.u['b@x.test']));
 ok(JSON.stringify(r.u['c@x.test'])===JSON.stringify([full]),'a row with only the site takes both upper levels: '+JSON.stringify(r.u['c@x.test']));
 ok(r.notes.some(n=>/^level\|2 rows had a site without its upper levels/.test(n)),'the fill is listed');
 r=await run([['a@x.test','A','One','North','USA','Springfield'],['b@x.test','B','Two','South','Brazil','Springfield'],['c@x.test','C','Three','','','Springfield']]);
 ok(JSON.stringify(r.u['c@x.test'])==='["Springfield"]','two different parents: nothing is guessed: '+JSON.stringify(r.u['c@x.test']));
 ok(errs.length===0,'no page errors '+errs.join(' | '));
 await b.close(); console.log(fails?fails+' FAILED':'ALL PASSED'); process.exit(fails?1:0);
})();
