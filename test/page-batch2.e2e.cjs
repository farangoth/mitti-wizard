// Browser test, batch 2: lexicon additions, candidates in the ledger, minimum group size, role limit, binding to parent sites, permission list. node test/page-batch2.e2e.cjs
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path');
const DIR=fs.mkdtempSync(path.join(require('os').tmpdir(),'page-'));
fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"></head><body>'+fs.readFileSync(path.resolve(__dirname,'../docs/mitti-onboarding-wizard.html'),'utf8').replace(/^[\s\S]*?<body[^>]*>/i,'').replace(/<\/body>[\s\S]*$/i,'')+'</body></html>');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
(async()=>{
 const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1200,height:1000}})).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(500);
 const m=await p.evaluate(()=>({a:jobClass('Assembly Operative'),b:jobClass('CNC Operatives'),c:jobClass('Graphics Application Group Leader'),d:jobClass('Acting Line Leader'),e:jobClass('Buyer')}));
 ok(m.a==='Operators'&&m.b==='Operators'&&m.c==='Supervisors'&&m.d==='Supervisors'&&m.e==='','"Operative", "Group Leader" and "Line Leader" are recognised: '+JSON.stringify(m));
 // candidates in the ledger + minimum group size
 const r=await p.evaluate(()=>{ const rows=[]; let n=0; const add=(t,k)=>{ for(let i=0;i<k;i++) rows.push(['p'+(n++)+'@x.example','F','L'+n,t]); };
   add('Assembly Operative',6); add('Welding Specialist A',5); add('Zed Specialist B',4); add('Quux Specialist C',3); for(let i=0;i<34;i++) add('One-off Role '+i,i%2?1:2);
   S.account=null; S.api.connected=false; S.sheets=[{file:'a.csv',name:'S',headers:['Email','First name','Last name','Job title'],rows}]; S.mapping=profileSheets(); buildPlan();
   const f=ledgerFacts(); return {groups:S.plan.groups.map(g=>g.name),scan:S.scan.filter(x=>x.id==='jobcap').map(x=>x.line),cand:ledgerFileRows(f).filter(x=>x.topic==='candidate group').map(x=>x.statement)}; });
 ok(r.groups.includes('Operators')&&r.groups.includes('Welding Specialist A')&&!r.groups.some(g=>/One-off/.test(g)),'above 30 title groups, groups under 3 people are left out and bigger ones stay: '+r.groups.length+' groups');
 ok(r.scan.length===1&&/fewer than 3 people/.test(r.scan[0]),'the File check says so: '+r.scan[0]);
 ok(r.cand.some(x=>/^Operators: 1 job title, 6 people/.test(x))&&r.cand.some(x=>/other job titles match no classic name/.test(x)),'the ledger lists the candidate groups found in the file: '+r.cand.join(' | '));
 // roles limit
 const rl=await p.evaluate(()=>{ S.account=null; S.api.connected=false; S.sheets=[{file:'a.csv',name:'S',headers:['Email','First name','Last name','Role'],rows:Array.from({length:18},(_,i)=>['r'+i+'@x.example','A','B','Role '+i])}]; S.mapping=profileSheets(); buildPlan(); return {n:S.plan.roles.length,scan:S.scan.some(x=>x.id==='rolecap')}; });
 ok(rl.n>15&&rl.scan,'more than 15 roles gets a warning in the File check: '+rl.n);
 // binding to parent sites
 const bp=await p.evaluate(()=>{ const mk=(members)=>({source:'api',orgName:'Acme',groups:[],users:[],permissionSets:[],sites:[{id:'s0',name:'North',path:['North'],members:members[0]},{id:'s1',name:'Depot A',path:['North','Depot A'],members:members[1]}]});
   const run=(acct,off)=>{ S.account=acct; S.api.connected=true; S.noBindParents=!!off; S.plan={sites:[],groups:[],roles:[],users:[{email:'n@x.example',existing:false,sites:['North > Depot A','North > Depot A']},{email:'o@x.example',existing:true,sites:['North > Depot A']}]}; bindToParents(); return {n:S.bindN,new:S.plan.users[0].sites,old:S.plan.users[1].sites,flag:S.acctParentBound}; };
   return {parent:run(mk([40,2])),leaf:run(mk([2,40])),off:run(mk([40,2]),true)}; });
 ok(bp.parent.flag&&bp.parent.new.length===1&&bp.parent.new[0]==='North'&&bp.parent.old[0]==='North > Depot A'&&bp.parent.n===1,'account people sit on the parent: new people go to the parent, existing people are untouched: '+JSON.stringify(bp.parent));
 ok(!bp.leaf.flag&&bp.leaf.new[0]==='North > Depot A','account people sit on bottom sites: nothing changes');
 ok(bp.off.flag&&bp.off.new[0]==='North > Depot A','the choice can be turned off');
 // permission list from the developer docs
 const pm=await p.evaluate(()=>PERMS);
 ok(pm.length===8&&!pm.some(x=>/SITES/.test(x)),'roles use the 8 permissions listed in the developer docs: '+pm.length);
 ok(errs.length===0,'no page errors'+(errs.length?': '+errs[0]:''));
 console.log(fails?('\n'+fails+' FAILED'):'\nALL PASSED'); await b.close(); process.exit(fails?1:0);
})();
