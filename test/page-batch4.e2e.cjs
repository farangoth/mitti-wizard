// Browser test: hierarchy filling, Site to confirm, country codes, group source, location children, place groups, people hints, rules-first button. Needs Playwright.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'rules2-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve('docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
(async()=>{
 const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1100,height:800}})).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(500);
 const run=(H,rows,flags)=>p.evaluate(([H,rows,flags])=>{ S.sheets=[{file:'f.xlsx',name:'Export',headers:H,rows}]; S.account=null; S.ctx.sel=null; S.overrides={}; S.groupSource='both'; S.deptSub=!!(flags&&flags.dept); S.mapping=profileSheets(); buildPlan();
   return {scan:(S.scan||[]).map(x=>x.id),line:Object.fromEntries((S.scan||[]).map(x=>[x.id,x.line])),sites:S.plan.users.map(u=>u.sites),all:flatSites().map(f=>f.key)}; },[H,rows,flags]);
 // Departments that sit under one site only: offered, never the default
 const H=['Email','First name','Last name','Site','Department'];
 const rows=[]; const sites=['Leeds','Hull','York']; let n=0; for(const st of sites) for(const d of ['A','B','C']) for(let k=0;k<2;k++){ n++; rows.push(['p'+n+'@acme.com','P','N'+n,st,st+' '+d]); }
 let r=await run(H,rows); ok(r.scan.includes('deptsites')&&!r.sites.some(s=>JSON.stringify(s).includes('Leeds A')),'offered, and nothing changed by default: '+JSON.stringify(r.sites[0]));
 r=await run(H,rows,{dept:true}); ok(JSON.stringify(r.sites[0])==='["Leeds > Leeds A"]'&&r.all.includes('Leeds > Leeds A')&&r.all.length===12,'after choosing it each department is a sub-site of its site: '+JSON.stringify(r.sites[0])+' sites='+JSON.stringify(r.all));
 // Departments shared by several sites: not offered
 const rows2=[]; n=0; for(const st of sites) for(const d of ['Kitchen','Bar','Cleaning']) for(let k=0;k<2;k++){ n++; rows2.push(['q'+n+'@acme.com','P','N'+n,st,d]); }
 r=await run(H,rows2); ok(!r.scan.includes('deptsites'),'departments that exist on every site are not offered as sub-sites');
 // Personal mail: a count in the file check, nothing changes
 const mail=['a@gmail.com','b@hotmail.com','c@gmail.com','d@acme.com'].map((e,i)=>[e,'P','N'+i,'Leeds']);
 r=await run(['Email','First name','Last name','Site'],mail); ok(r.scan.includes('personalmail')&&/3 of 4 email addresses \(75%\)/.test(r.line.personalmail)&&r.sites.length===4,'3 of 4 personal addresses is said, the plan is unchanged: '+r.line.personalmail);
 r=await run(['Email','First name','Last name','Site'],[['a@acme.com','P','N1','Leeds'],['b@acme.com','P','N2','Leeds'],['c@gmail.com','P','N3','Leeds'],['d@acme.com','P','N4','Leeds'],['e@acme.com','P','N5','Leeds']]); ok(!r.scan.includes('personalmail'),'one personal address in five is not worth a line');
 // Write needs a clean validation of the plan on screen
 const g=await p.evaluate(()=>{ S.api.token='t'; S.confirm=true; S.busy=''; S.psBySeat={PREMIUM:'ps1',LITE:'ps1',COLLABORATOR:'ps1'}; S.psEmailless='ps1'; S.account={sites:[],groups:[],users:[],permissionSets:[],truncated:[],source:'api'}; S.preflight=null; const off=/data-act="upload" disabled/.test(apiRoute());
   S.preflight={validated:1,errors:[]}; S.preflightSig=planSig(); const on=!/data-act="upload" disabled/.test(apiRoute());
   S.preflight={validated:1,errors:[{where:'x',message:'y'}]}; const bad=/data-act="upload" disabled/.test(apiRoute());
   S.preflight={validated:1,errors:[]}; S.preflightSig=planSig()+1; const stale=/data-act="upload" disabled/.test(apiRoute()); return {off,on,bad,stale}; });
 ok(g.off,'Write is off before any validation'); ok(g.on,'Write is on after a clean validation of this plan'); ok(g.bad,'Write stays off when the validation had errors'); ok(g.stale,'Write goes off again when the plan changed after the validation');
 ok(errs.length===0,'no page errors: '+errs.join('; '));
 await b.close(); console.log(fails?fails+' FAILED':'ALL PASSED'); process.exit(fails?1:0);
})();
