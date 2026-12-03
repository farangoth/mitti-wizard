// Browser test: the plan is validated in code before it is shown (junk groups, groups used as roles, seat from the call decision). node test/page-validate.e2e.cjs
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path');
const DIR=fs.mkdtempSync(path.join(require('os').tmpdir(),'page-'));
fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"></head><body>'+fs.readFileSync(path.resolve(__dirname,'../docs/mitti-onboarding-wizard.html'),'utf8').replace(/^[\s\S]*?<body[^>]*>/i,'').replace(/<\/body>[\s\S]*$/i,'')+'</body></html>');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
(async()=>{
 const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1200,height:1000}})).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(500);
 const run=(sheet,acct,ledger)=>p.evaluate(([sh,ac,lg])=>{ S.account=ac; S.api.connected=true; S.ctx.ledger=lg||[]; S.seatTouched=false; S.defaultSeat='SUBSCRIPTION_SEAT_TYPE_COLLABORATOR'; S.sheets=[sh]; S.mapping=profileSheets(); buildPlan();
   return {groups:S.plan.groups.map(g=>g.name),roles:S.plan.roles.map(r=>r.name),seats:[...new Set(S.plan.users.map(u=>u.seat))],userGroups:S.plan.users.map(u=>u.groups),userRoles:S.plan.users.map(u=>u.roles),notes:(S.issues||[]).filter(i=>i.type==='cleanup').map(i=>i.note)}; },[sheet,acct,ledger]);
 const sheet={file:'acme.csv',name:'Sheet1',headers:['Email','First name','Last name','Team','Role'],rows:[['a@acme.example','A','One','Count','Sales'],['b@acme.example','B','Two','Count','Standard'],['c@acme.example','C','Three','Welders','Standard']]};
 const acct={source:'api',orgName:'Acme',sites:[],groups:[{id:'g1',name:'Sales'}],users:[],permissionSets:[{id:'p1',name:'Standard',seats:['SUBSCRIPTION_SEAT_TYPE_PREMIUM']},{id:'p2',name:'Basic',seats:['SUBSCRIPTION_SEAT_TYPE_LITE']}]};
 let r=await run(sheet,acct,[]);
 ok(!r.groups.some(g=>/^count$/i.test(g))&&r.groups.includes('Welders'),'a group called "Count" is dropped, a real team stays: '+r.groups);
 ok(!r.userGroups.flat().some(g=>/^count$/i.test(g)),'nobody is left in the dropped group');
 ok(!r.roles.includes('Sales')&&r.roles.includes('Standard'),'a group name used as a role is dropped, a real permission set stays: '+r.roles);
 ok(!r.userRoles.flat().includes('Sales'),'nobody keeps the dropped role');
 ok(r.notes.length>=1,'the COM is told in one line what was left out');
 r=await run({...sheet,headers:['Email','First name','Last name'],rows:sheet.rows.map(x=>x.slice(0,3))},acct,[{id:'l0',topic:'users',kind:'none',statement:'700 Lite learner seats plus one Full seat for the programme manager',value:''}]);
 ok(r.seats.length===1&&/LITE/.test(r.seats[0]),'the seat agreed on the call (700 Lite) becomes the default seat: '+r.seats);
 r=await run({...sheet,headers:['Email','First name','Last name'],rows:sheet.rows.map(x=>x.slice(0,3))},acct,[]);
 ok(r.seats.length===1&&/COLLABORATOR/.test(r.seats[0]),'with no call decision the default seat is unchanged');
 // site matching: the first words of one existing site are merged without asking; an ambiguous one is asked
 { const ac={source:'api',orgName:'Acme Group',groups:[],permissionSets:acct.permissionSets,users:[{id:'u0',username:'old@acme.example',email:'old@acme.example',first:'O',last:'D',seat:'SUBSCRIPTION_SEAT_TYPE_PREMIUM',sites:[]}],
     sites:[{id:'s0',name:'Acme Group',path:['Acme Group'],members:0},{id:'s1',name:'Harbor Coatings',path:['Acme Group','Harbor Coatings'],members:30},{id:'s2',name:'Harbor Site',path:['Acme Group','Harbor Coatings','Harbor Site'],members:0},
       {id:'s3',name:'Delta Manufacturing',path:['Acme Group','Delta Manufacturing'],members:70},{id:'s4',name:'Delta Chemical Technologies',path:['Acme Group','Delta Chemical Technologies'],members:60}]};
   const sh={file:'acme.csv',name:'Sheet1',headers:['Email','First name','Last name','Site'],rows:[['a@acme.example','A','One','Harbor'],['b@acme.example','B','Two','Harbor'],['c@acme.example','C','Three','Delta'],['d@acme.example','D','Four','Delta']]};
   const m=await p.evaluate(([sh,ac])=>{ S.account=ac; S.api.connected=true; S.ctx.ledger=[]; S.sheets=[sh]; S.mapping=profileSheets(); buildPlan(); return {mode:S.mode,q:(S.mqueue||[]).map(d=>[d.fpath.join('>'),d.apath.join('>'),d.auto]),open:siteMatchFindings().map(f=>[f.v.name,f.acct.name])}; },[sh,ac]);
   ok(m.q.some(x=>/Harbor$/.test(x[0])&&/Harbor Coatings$/.test(x[1])&&x[2]===true),'"Harbor" is merged with "Harbor Coatings" (the parent, not "Harbor Site") without asking: '+JSON.stringify(m.q));
   ok(m.open.length===1&&m.open[0][0]==='Delta','"Delta" fits two existing sites, so it stays a question: '+JSON.stringify(m.open));
   await p.evaluate(()=>{ const i=S.mqueue.findIndex(d=>d.auto); undoDecision(i); });
   ok(await p.evaluate(()=>!(S.mqueue||[]).some(d=>d.auto)),'an automatic match can be undone and is not re-applied'); }
 ok(errs.length===0,'no page errors'+(errs.length?': '+errs[0]:''));
 console.log(fails?('\n'+fails+' FAILED'):'\nALL PASSED'); await b.close(); process.exit(fails?1:0);
})();
