// Browser test: admin candidates pane (People), Groups column order, Match card collapsed when decided. Needs Playwright. Fictional data only.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'admins-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve('docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
(async()=>{
 const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1100,height:800}})).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(500);
 const build=()=>p.evaluate(()=>{ S.sheets=[{file:'f.xlsx',name:'Export',headers:['Email','First name','Last name','Site','Job title'],rows:[['ann@acme.test','Ann','Lee','Leeds','Administrator'],['bob@acme.test','Bob','Ray','Hull','Cook'],['cy@acme.test','Cy','Poe','All sites','Cook']]}]; S.account=null; S.overrides={}; S.mapping=profileSheets(); buildPlan(); });
 await build();
 // call names win over job titles
 let h=await p.evaluate(()=>{ S.ctx.summary={customer:'Acme',admins:[{name:'Bob Ray',evidence:'said he will run Mitti on the call'}]}; return adminPane(); });
 ok(/from the call/.test(h)&&/Bob Ray/.test(h)&&/bob@acme.test/.test(h)&&!/Ann Lee/.test(h),'a name from the call is the candidate, the job title "Administrator" is ignored');
 ok(/Aim for 2 to 4/.test(h)&&/Only 1 found/.test(h),'says 2 to 4 and warns when only one is found');
 // no call: people with access to all sites
 h=await p.evaluate(()=>{ S.ctx.summary={customer:'Acme',admins:[]}; return adminPane(); });
 ok(/access to all sites/.test(h)&&/Cy Poe/.test(h)&&!/Ann Lee/.test(h),'without a call, the person with access to all sites is the candidate: '+h.replace(/<[^>]+>/g,' ').slice(0,200));
 // nothing at all
 h=await p.evaluate(()=>{ S.plan.users.forEach(u=>u.allSites=false); return adminPane(); });
 ok(/ask the customer/.test(h),'nobody: asks the customer');
 // the pane is at the top of People
 h=await p.evaluate(()=>tabPeople()); ok(h.indexOf('Admins')>=0&&h.indexOf('Admins')<h.indexOf('id="ufilter"'),'the admin pane is above the people table');
 // groups: State is the second column
 h=await p.evaluate(()=>tabGroups()); ok(/<th>Group<\/th><th>State<\/th><th>Purpose<\/th><th>People<\/th>/.test(h),'Groups columns: Group, State, Purpose, People');
 // match card: whole card collapsed once everything is decided
 h=await p.evaluate(()=>{ S.mode='migration'; S.mqueue=[{fk:'x',ak:'1',act:'use',fpath:['Leeds'],apath:['Leeds'],kind:'similar'}]; S.mkOpen={}; return matchCard(); });
 ok(/^<details class="card" data-mk="card" >/.test(h)&&/1 decided/.test(h),'when all matches are decided the card is collapsed');
 ok(errs.length===0,'no page errors '+errs.join(' | '));
 await b.close(); console.log(fails?fails+' FAILED':'ALL PASSED'); process.exit(fails?1:0);
})();
