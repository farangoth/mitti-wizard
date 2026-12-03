// Browser test: new sites under the account's org-wide parent, similar-parent hint, Status column (inactive people), sensitive user fields. Fictional data only. Needs Playwright.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'wave3-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve('docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
(async()=>{
 const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1100,height:800}})).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(500);
 const acct=()=>{ const sites=[{id:'s1',name:'Acme Group',path:['Acme Group'],label:'Region'}]; for(let i=1;i<=6;i++) sites.push({id:'c'+i,name:'Acme Depot '+i,path:['Acme Group','Acme Depot '+i],label:'Area'}); sites.push({id:'sub',name:'Acme Retail',path:['Acme Group','Acme Retail'],label:'Area'},{id:'sub1',name:'Acme Retail Leeds',path:['Acme Group','Acme Retail','Acme Retail Leeds'],label:'Site'}); return {orgName:'Acme',sites,groups:[],users:[],permissionSets:[],levelNames:{},source:'api'}; };
 const run=(H,rows,account)=>p.evaluate(([H,rows,account])=>{ S.sheets=[{file:'f.xlsx',name:'Export',headers:H,rows}]; S.ctx.sel=null; S.account=account; S.groupRuleOff=false; S.topSiteOff=true; S.orgParentOff=false; S.topWrap=false; S.keepInactive=false; S.overrides={}; S.manyGroups={}; S.mapping=profileSheets(); buildPlan();
   return {users:S.plan.users.map(u=>({email:u.email,sites:u.sites})),roots:S.plan.sites.map(n=>n.name),acmeKids:((S.plan.sites.find(n=>n.name==='Acme Group')||{}).children||[]).map(c=>c.name),scan:S.scan.map(s=>s.id),cols:Object.fromEntries(Object.entries(S.mapping.sheets[0].cols).map(([k,v])=>[k,v.as])),hints:S.parentHints,fields:(typeof fieldList==='function'?fieldList():[]).map(f=>({name:f.name,place:f.place,hidden:f.hidden,sensitive:f.sensitive}))}; },[H,rows,account]);
 // 1. a new top-level site goes under the org-wide parent, an existing one stays where it is
 let r=await run(['Email','First','Last','Site'],[['a@acme.com','A','A','Brand New Depot'],['b@acme.com','B','B','Acme Depot 1']],acct());
 ok(r.acmeKids.includes('Brand New Depot')&&!r.roots.includes('Brand New Depot'),'a new top-level site is placed under the org-wide parent: '+JSON.stringify([r.roots,r.acmeKids]));
 ok(r.users.find(u=>u.email==='a@acme.com').sites[0]==='Acme Group > Brand New Depot','the person follows the new path: '+JSON.stringify(r.users));
 ok(r.scan.includes('orgparent'),'the file check says it, with a toggle');
 // 2. toggle off keeps it on its own
 r=await p.evaluate(()=>{ S.orgParentOff=true; buildPlan(); return {roots:S.plan.sites.map(n=>n.name)}; });
 ok(r.roots.includes('Brand New Depot'),'turned off: the new site stays top-level');
 // 3. no org-wide parent in a small account: nothing moves
 r=await run(['Email','First','Last','Site'],[['a@acme.com','A','A','Brand New Depot']],{orgName:'Acme',sites:[{id:'x',name:'One',path:['One'],label:'Region'},{id:'y',name:'Two',path:['Two'],label:'Region'}],groups:[],users:[],permissionSets:[],levelNames:{},source:'api'});
 ok(r.roots.includes('Brand New Depot')&&!r.scan.includes('orgparent'),'no org-wide parent, nothing moved');
 // 4. a new site that resembles a site with sites below it is flagged
 r=await run(['Email','First','Last','Site'],[['a@acme.com','A','A','Acme Retail North']],acct());
 ok(r.hints.length===1&&r.hints[0].parent==='Acme Retail'&&r.hints[0].kids===1&&r.scan.includes('parenthint'),'similar parent flagged: '+JSON.stringify(r.hints));
 // 5. Status column: inactive people are left out, toggle includes them, a column of only "active" stays ignored
 r=await run(['Email','First','Last','Status','Site'],[['a@acme.com','A','A','Active','Leeds'],['b@acme.com','B','B','Left','Leeds'],['c@acme.com','C','C','Inactive','Leeds']],null);
 ok(r.cols['Status']==='status'&&r.users.length===1&&r.scan.includes('inactive'),'inactive people left out: '+JSON.stringify([r.cols,r.users.length]));
 r=await p.evaluate(()=>{ S.keepInactive=true; buildPlan(); return {n:S.plan.users.length}; });
 ok(r.n===3,'include them: 3 people');
 r=await run(['Email','First','Last','Status','Site'],[['a@acme.com','A','A','Active','Leeds'],['b@acme.com','B','B','Active','Leeds']],null);
 ok(r.cols['Status']!=='status'&&r.users.length===2&&!r.scan.includes('inactive'),'a Status column with only active values is ignored: '+r.cols['Status']);
 // 6. sensitive columns become hidden user fields, normal ones are shown
 r=await run(['Email','First','Last','Date of birth','Shoe size','Site'],[['a@acme.com','A','A','1990-01-01','42','Leeds'],['b@acme.com','B','B','1991-02-02','43','Leeds']],null);
 const dob=r.fields.find(f=>/birth/i.test(f.name)), shoe=r.fields.find(f=>/shoe/i.test(f.name));
 ok(dob&&dob.place==='user'&&dob.hidden===true,'date of birth: user field, hidden on the profile: '+JSON.stringify(r.fields));
 ok(shoe&&shoe.place==='user'&&!shoe.hidden,'shoe size: user field, shown');
 // 7. groups: not a blocker, a choice; fewer false positives
 r=await p.evaluate(()=>{ const sites=[]; ['Leeds','Hull','York','Bath','Wells','Derby','Poole','Ely'].forEach((c,i)=>sites.push(['Hex Group '+c+' Depot',c])); S.sheets=[{file:'f.xlsx',name:'Export',headers:['Email','First','Last','Site','Group'],rows:[['a@x.com','A','A','Hex Group Leeds Depot','Sales'],['b@x.com','B','B','Hex Group Hull Depot','Hex Graphics'],['c@x.com','C','C','Hex Group York Depot','Inspection'],['d@x.com','D','D','Hex Group Bath Depot','Leeds - Cooks'],['e@x.com','E','E','Hex Group Wells Depot','Hull'],['f@x.com','F','F','Hex Group Derby Depot','Cooks'],['g@x.com','G','G','Hex Group Poole Depot','Cooks'],['h@x.com','H','H','Hex Group Ely Depot','Cooks']]}]; S.account=null; S.mapping=profileSheets(); buildPlan(); return {sg:S.issues.filter(i=>i.type==='sitegroup').map(i=>i.group),sev:S.issues.filter(i=>i.type==='sitegroup').map(i=>i.sev),chk:checks().filter(c=>c.tab==='groups').map(c=>c.cls)}; });
 ok(!r.sg.includes('Sales')&&!r.sg.includes('Inspection')&&!r.sg.includes('Hex Graphics'),'plain teams and a company word are not flagged: '+JSON.stringify(r.sg));
 ok(r.sg.includes('Leeds - Cooks'),'a place naming convention is flagged: '+JSON.stringify(r.sg));
 ok(r.sev.every(x=>x==='warn')&&!r.chk.includes('bad'),'flagged groups are a choice, never a blocker: '+JSON.stringify([r.sev,r.chk]));
 // 8. groups tab: default shows only new; filter and sort
 r=await p.evaluate(()=>{ S.account={orgName:'Acme',sites:[],groups:[{id:'g1',name:'Cooks',members:4},{id:'g2',name:'Old team',members:2}],users:[],permissionSets:[],levelNames:{},source:'api'}; buildPlan(); S.cleanOk=true; S.step=4; S.tab='groups'; S.gFilter=undefined; S.gSort=undefined; render(); const rows=()=>[...document.querySelectorAll('.tbl tbody tr')].map(t=>(t.querySelector('input')||{value:t.querySelector('b')&&t.querySelector('b').textContent}).value); const a=rows(); S.gFilter='all'; S.gSort='name'; render(); const b=rows(); S.gSort='people'; render(); return {a,b,c:rows()}; });
 ok(!r.a.includes('Cooks')&&!r.a.includes('Old team')&&r.a.length>0,'default shows only new groups: '+JSON.stringify(r.a));
 ok(r.b.includes('Old team')&&r.b.includes('Cooks')&&r.b.length>r.a.length,'"All" shows the existing ones too');
 ok(JSON.stringify(r.b)!==JSON.stringify(r.c)||r.b.length<2,'sort changes the order');
 // 9. one group chosen to become a site, the rest stay groups
 r=await p.evaluate(()=>{ S.gFilter='all'; fixSiteGroups(['Leeds - Cooks']); return {groups:S.plan.groups.map(g=>g.name),left:S.issues.filter(i=>i.type==='sitegroup').map(i=>i.group)}; });
 ok(!r.groups.includes('Leeds - Cooks')&&r.groups.includes('Cooks'),'one group converted on its own: '+JSON.stringify(r.groups));
 // 10. "Why this structure": plain words, no IDs, longer
 r=await p.evaluate(()=>{ S.ctx.ledger=[{id:'l1',topic:'example',kind:'none',value:'',statement:'Managers must see every store in their region',quote:'Bri-Stor ALL||role_44b4c2f10d0a94e2b8c11aa22bb33cc44, "Cooks"',source:'call notes',status:'used',group:'Cooks'}]; return {ex:accessExample().replace(/<[^>]+>/g,' ')}; });
 ok(!/role_|\|\||[0-9a-f]{12,}/i.test(r.ex)&&/Bri-Stor ALL/.test(r.ex)&&/Managers must see every store/.test(r.ex),'the example keeps the customer\'s words and drops IDs: '+r.ex.slice(0,260));
 ok(/day to day/.test(r.ex)&&/Where people work/.test(r.ex)&&/What people do/.test(r.ex)&&/What people can do/.test(r.ex),'the explanation covers sites, groups and roles in plain words');
 // 11. check buttons are greyed out while waiting for Claude
 r=await p.evaluate(()=>{ HAND.waitSince=Date.now(); HAND.queued=null; HAND.hint='abcd'; HAND.busy=''; const h=sessionLine(); const t=document.createElement('div'); t.innerHTML=h; const out={again:t.querySelector('[data-act=cancheck]').disabled}; HAND.waitSince=0; const t2=document.createElement('div'); t2.innerHTML=sessionLine(); out.free=!t2.querySelector('[data-act=cancheck]').disabled; HAND.waitSince=Date.now(); HAND.queued={kind:'read'}; const t3=document.createElement('div'); t3.innerHTML=sessionLine(); out.queued=!t3.querySelector('[data-act=cancheck]').disabled; HAND.queued=null; HAND.waitSince=0; return out; });
 ok(r.again&&r.free&&r.queued,'"Check again" is greyed out while Claude works, and stays usable while the request is only queued');
 ok(errs.length===0,'no page errors '+errs.join(' | '));
 await b.close(); console.log(fails?fails+' FAILED':'ALL PASSED'); process.exit(fails?1:0);
})();
