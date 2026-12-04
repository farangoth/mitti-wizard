// Browser test (no API): functions that had no test: parseExports, importAccountFiles, verifyExports, uploadPlan key collisions, planSiteRestructure with duplicate target paths. Fictional data (Acme). Needs Playwright.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'un-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve('docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
(async()=>{
 const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1100,height:800}})).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 // The spreadsheet reader normally comes from a CDN. These tests only read plain CSV, so a tiny stand-in with the same calls is used: no network needed.
 await p.addInitScript(()=>{ window.XLSX={read:(txt)=>({SheetNames:['Sheet1'],Sheets:{Sheet1:{aoa:String(txt).split(/\r?\n/).filter(Boolean).map(l=>l.split(','))}}}),utils:{sheet_to_json:(ws)=>ws.aoa}}; });
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(500);
 const USERS='Email,First name,Last name,Groups,Sites\na@acme.test,A,One,Ops;Sales,Depot 1\nb@acme.test,B,Two,Ops,Depot 2\n';
 const SITES='Level 1,Level 2\nNorth,Depot 1\nNorth,Depot 2\n';
 // parseExports
 let r=await p.evaluate(async([U,S_])=>{ const a=await parseExports([new File([U],'users.csv',{type:'text/csv'}),new File([S_],'sites.csv',{type:'text/csv'})]); return {u:a.users.map(x=>[x.email,x.groups.join('|'),x.sites.join('|')]),g:a.groups.map(x=>x.name).sort(),s:a.sites.map(x=>x.path.join(' > ')),src:a.source}; },[USERS,SITES]);
 ok(r.u.length===2&&r.u[0][0]==='a@acme.test'&&r.u[0][1]==='Ops|Sales','parseExports reads users with several groups in one cell: '+JSON.stringify(r.u));
 ok(r.g.join()==='Ops,Sales','parseExports lists each group once: '+r.g.join());
 ok(r.s.join('|')==='North|North > Depot 1|North > Depot 2'&&r.src==='files','parseExports builds every parent of a site path once: '+r.s.join('|'));
 r=await p.evaluate(async()=>{ const a=await parseExports([new File(['Level 1,Level 2\nA B,\nA,B\n'],'sites.csv',{type:'text/csv'})]); return a.sites.map(x=>x.path.join(' > ')); });
 ok(r.includes('A B')&&r.includes('A')&&r.includes('A > B'),'parseExports keeps "A B" and "A > B" apart: '+JSON.stringify(r));
 // importAccountFiles
 await p.evaluate(async([U,S_])=>{ S.account=null; S.plan=null; await importAccountFiles([new File([U],'users.csv',{type:'text/csv'}),new File([S_],'sites.csv',{type:'text/csv'})]); },[USERS,SITES]);
 ok(await p.evaluate(()=>S.account&&S.account.source==='files'&&S.mode==='migration'&&/Imported/.test(S.api.status)),'importAccountFiles sets the account and the migration mode');
 await p.evaluate(async()=>{ S.account=null; S.mode='new'; await importAccountFiles([new File(['Colour,Size\n'],'x.csv',{type:'text/csv'})]); });
 ok(await p.evaluate(()=>S.account===null&&S.mode==='new'),'a file with no rows changes nothing');
 // verifyExports against a plan
 r=await p.evaluate(async([U])=>{ S.sheets=[{file:'f.xlsx',name:'Export',headers:['Email','First name','Last name','Site','Team'],rows:[['a@acme.test','A','One','Depot 1','Ops'],['b@acme.test','B','Two','Depot 2','Ops'],['c@acme.test','C','Three','Depot 2','Ops']]}]; S.ctx.sel=null; S.account=null; S.mapping=profileSheets(); buildPlan();
   await verifyExports([new File([U],'users.csv',{type:'text/csv'})]); return S.verify; },[USERS]);
 ok(r.users===2&&r.missingUsers.join()==='c@acme.test','verifyExports finds the person who is in the plan but not in the exported account: '+JSON.stringify(r.missingUsers));
 ok(r.groupDiff.length===0&&r.siteDiff.length===0,'verifyExports does not invent group or site differences: '+JSON.stringify([r.groupDiff,r.siteDiff]));
 // uploadPlan: "A B" (one site) and "A > B" (a site under A) must keep different keys
 r=await p.evaluate(()=>{ S.plan={sites:[{id:'1',name:'A B',description:'',children:[]},{id:'2',name:'A',description:'',children:[{id:'3',name:'B',description:'',children:[]}]}],groups:[],roles:[],users:[{email:'x@acme.test',first:'X',last:'One',seat:'SUBSCRIPTION_SEAT_TYPE_COLLABORATOR',sites:['A B'],groups:[],roles:[]},{email:'y@acme.test',first:'Y',last:'Two',seat:'SUBSCRIPTION_SEAT_TYPE_COLLABORATOR',sites:['A > B'],groups:[],roles:[]}]}; S.roleIds={}; S.psBySeat={}; S.account=null;
   const up=uploadPlan(); return {keys:up.sites.map(s=>s.key),ux:up.users[0].siteKeys,uy:up.users[1].siteKeys,parents:up.sites.map(s=>s.parentKey)}; });
 ok(new Set(r.keys).size===3,'uploadPlan: "A B", "A" and "A > B" get three different keys: '+JSON.stringify(r.keys));
 ok(r.ux[0]!==r.uy[0]&&r.keys.includes(r.ux[0])&&r.keys.includes(r.uy[0]),'each person points at their own site key: '+JSON.stringify([r.ux,r.uy]));
 // planSiteRestructure: duplicate target paths
 r=await p.evaluate(()=>{ const ex=[{id:'e1',name:'North',path:['North'],level:1},{id:'e2',name:'Depot 1',path:['North','Depot 1'],level:2}];
   const tg=[{path:['North'],level:1},{path:['North','Depot 1'],level:2},{path:['North','Depot 1'],level:2}];
   const o=planSiteRestructure(ex,tg,{sim}); return {keep:o.keep,creates:o.creates.length,retire:o.retire.length,moves:o.moves.length,renames:o.renames.length}; });
 ok(r.keep===2&&r.retire===0&&r.moves===0&&r.renames===0,'planSiteRestructure: a site is matched to one target only, the duplicate target never steals it: '+JSON.stringify(r));
 ok(r.creates<=1,'a duplicated target path is created at most once: '+JSON.stringify(r));
 ok(errs.length===0,'no page errors '+errs.join(' | '));
 await b.close(); console.log(fails?fails+' FAILED':'ALL PASSED'); process.exit(fails?1:0);
})();
