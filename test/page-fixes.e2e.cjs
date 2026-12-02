// Browser test: batch of fixes B2 to B8 (manager email, numbered sites kept apart, job titles, long role names, write confirmation, undo). Needs Playwright.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'hdr-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve('docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');

(async()=>{
 const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1100,height:1000}})).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(600);
 // build a plan from one sheet; returns the parts of the plan these tests look at
 const run=(headers,rows)=>p.evaluate(([headers,rows])=>{
   S.sheets=[{file:'f.xlsx',name:'S1',headers,rows}]; S.overrides={}; S.mapping=profileSheets(); buildPlan();
   return { cols:S.mapping.sheets[0].cols, sites:(function f(a,pre){ return a.flatMap(n=>{ const q=[...pre,n.name]; return [q.join(' > '),...f(n.children||[],q)]; }); })(S.plan.sites,[]), groups:S.plan.groups.map(g=>g.name), roles:S.plan.roles.map(r=>r.name), users:S.plan.users.map(u=>({email:u.email,sites:u.sites,groups:u.groups})), issues:S.issues.map(i=>i.note||'') };
 },[headers,rows]);
 const H=['Email','Name','Site','Role'];
 const R=(n,site,role)=>Array.from({length:n},(_,i)=>['u'+i+'_'+site.replace(/\W/g,'')+'@acme.com','Ann Ex'+i,site,role||'']);

 // B3: different numbers = different places
 let r=await run(H,[...R(3,'Store 1042'),...R(3,'Store 1043'),...R(3,'Store 1044')]);
 ok(['Store 1042','Store 1043','Store 1044'].every(s=>r.sites.some(x=>x.endsWith(s))),'B3: Store 1042, 1043 and 1044 stay three sites: '+r.sites.join(' | '));
 ok(r.issues.some(n=>/differ only by a number/.test(n)),'B3: the page says it kept them apart');
 r=await run(H,[...R(3,'Warehouse (2)'),...R(3,'Warehouse (3)')]);
 ok(['Warehouse (2)','Warehouse (3)'].every(s=>r.sites.some(x=>x.endsWith(s))),'B3: Warehouse (2) and (3) stay two sites: '+r.sites.join(' | '));
 r=await run(H,[...R(4,'Leeds'),...R(2,'Leeds (2)')]);
 ok(r.sites.filter(x=>/Leeds/.test(x)).length===1&&!r.sites.some(x=>/\(2\)/.test(x)),'B3: Leeds and Leeds (2) is still one site (a duplicate counter): '+r.sites.join(' | '));
 r=await run(H,[...R(3,'Depot ST0045'),...R(3,'Depot ST0045')]);
 ok(r.sites.filter(x=>/Depot/.test(x)).length===1,'B3: the same ID twice is one site');

 // B2: manager email is never the person email
 r=await run(['Manager Email','Email','Name','Site'],[['boss@acme.com','a@acme.com','Al One','Leeds'],['boss@acme.com','b@acme.com','Bo Two','Leeds'],['boss@acme.com','c@acme.com','Cy Three','Hull']]);
 ok(r.cols['Manager Email'].as==='ignore'&&r.cols['Email'].as==='email','B2: Manager Email is ignored, Email is the email');
 ok(r.users.length===3&&r.users.map(u=>u.email).sort().join()==='a@acme.com,b@acme.com,c@acme.com','B2: three users with their own emails: '+r.users.map(u=>u.email).join());

 // B6: a job title with a comma or a slash is one title
 r=await run(['Email','Name','Site','Job Title'],[['a@acme.com','Al One','Leeds','Director, Finance'],['b@acme.com','Bo Two','Leeds','Sales / Marketing Manager'],['c@acme.com','Cy Three','Hull','Director, Finance']]);
 ok(!r.groups.includes('Director')&&!r.groups.includes('Finance')&&!r.groups.includes('Sales'),'B6: titles are not split on commas or slashes: '+r.groups.join(' | '));
 ok(r.groups.some(g=>/Director.*Finance/.test(g)),'B6: "Director, Finance" is one group');

 // B8: two long role names that would be cut to the same 36 characters stay two roles
 r=await run(H,[['a@acme.com','Al One','Leeds','Regional Operations Manager (North West)'],['b@acme.com','Bo Two','Leeds','Regional Operations Manager (North East)'],['c@acme.com','Cy Three','Hull','Regional Operations Manager (North West)']]);
 ok(r.roles.length===2&&r.roles.every(n=>n.length<=36)&&new Set(r.roles.map(n=>n.toLowerCase())).size===2,'B8: two long roles stay two roles, each within 36 characters: '+JSON.stringify(r.roles));
 ok(r.issues.some(n=>/over 36 characters/.test(n)),'B8: the page says they were shortened and numbered');

 // B4: the write confirmation belongs to one plan
 let t=await p.evaluate(()=>{ S.confirm=true; S.confirmSig=1; buildPlan(); const a=S.confirm; S.confirm=true; snapshot(); const b=S.confirm; S.confirm=true; S.confirmSig=planSig()+1; const before=S.uploadReport; S.busy=''; return {a,b,sig:S.confirmSig}; });
 ok(t.a===false&&t.b===false,'B4: a rebuild or an edit clears the confirmation tick');
 t=await p.evaluate(async()=>{ S.confirm=true; S.confirmSig=planSig()+1; S.uploadReport=null; await runUpload(); return {confirm:S.confirm,busy:S.busy,report:S.uploadReport}; });
 ok(t.confirm===false&&t.report===null&&!t.busy,'B4: a tick that does not match the plan on screen writes nothing');

 // B5: undo never restores a plan from before a rebuild
 t=await p.evaluate(()=>{ S.undo.push(JSON.stringify({plan:{old:true},roleIds:{}})); buildPlan(); return S.undo.length; });
 ok(t===0,'B5: a rebuild clears the undo steps');
 // step descriptions: no grey paragraph right under a step heading, on any step
 await run(H,R(3,'Leeds'));
 const desc=await p.evaluate(()=>{ const out={}; S.cleanOk=true; for(const i of [0,1,2,3,4,5,6]){ S.step=i; try{ render(); out[i]=[...document.querySelectorAll('h2 + p.muted')].filter(e=>!e.closest('.demo')).length; /* the demo's own subtitle is customer-facing content */ }catch(e){ out[i]='error: '+e.message; } } return out; });
 ok(Object.entries(desc).every(([i,v])=>v===(i==='6'?1:0)),'no description under any step heading, except the one-liner on Hand-off: '+JSON.stringify(desc));

 // Structure: the bottom right button walks the tabs, wrapping around, until all four are checked
 const walk=await p.evaluate(()=>{ S.cleanOk=true; S.step=4; S.tab='sites'; S.tabOk={}; const seen=[]; const btn=()=>{ render(); const b=document.querySelector('[data-act="nexttab"]'); return b?b.textContent:null; };
   for(let i=0;i<5;i++){ const label=btn(); seen.push(label); const b=document.querySelector('[data-act="nexttab"]'); if(!b) break; b.click(); }
   const tabAfter=S.tab; return {seen,tabAfter}; });
 ok(JSON.stringify(walk.seen)===JSON.stringify(['Next: Groups','Next: Roles','Next: People','Next: Sites','Next: Groups']),'the button goes Groups, Roles, People, then wraps to Sites: '+walk.seen.join(' | '));
 const done=await p.evaluate(()=>{ S.tab='people'; for(const k of TABS_ALL) S.tabOk[k]=tabSig(k); render(); const next=document.querySelector('[data-act="nexttab"]'); const demo=[...document.querySelectorAll('button[data-act="step"]')].find(b=>b.textContent==='Go to the demo'); return {next:!!next,demo:!!demo,disabled:demo?demo.disabled:null}; });
 ok(!done.next&&done.demo&&done.disabled===false,'once all four tabs are checked the button becomes "Go to the demo": '+JSON.stringify(done));
 ok(errs.length===0,'no page errors '+errs.join(' | '));
 await b.close(); console.log(fails?fails+' FAILED':'ALL PASSED'); process.exit(fails?1:0);
})();
