// Browser test: cleaning rules in buildPlan (generic site endings, seat words, email checks, shared mailbox, duplicate people, bulk messages). Needs Playwright.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'clean-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve('docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
(async()=>{
 const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1100,height:800}})).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(500);
 const run=(H,rows)=>p.evaluate(([H,rows])=>{ S.sheets=[{file:'f.xlsx',name:'Export',headers:H,rows}]; S.account=null; S.ctx.sel=null; S.overrides={}; S.mapping=profileSheets(); buildPlan(); return {notes:S.issues.map(i=>i.type+'|'+i.sev+'|'+(i.note||(i.from+' -> '+i.to))),users:S.plan.users.map(u=>({email:u.email,emailless:!!u.emailless,first:u.first,last:u.last,seatHint:u.seatHint||null,groups:u.groups,sites:u.sites})),groups:S.plan.groups.map(g=>g.name),sites:S.plan.sites.map(n=>n.name),merges:S.issues.filter(i=>i.type==='merge').map(i=>i.from+'>'+i.to+':'+i.sim.toFixed(2)+':'+i.accepted)}; },[H,rows]);
 const H=['Email','First name','Last name','Employee ID','Site','Job title'];
 // emails: company domain typo fixed, free-provider typo proposed, invalid email with an ID becomes a username and is said
 const rows=[]; for(let i=0;i<30;i++) rows.push(['p'+i+'@acme.com','Pa'+i,'Name'+i,'E'+i,'Leeds','Operator']);
 rows.push(['x@acme.cmo','Xavier','Moreau','EX','Leeds','Operator'],['y@gmial.com','Yann','Petit','EY','Leeds','Operator'],['not an email','Zoe','Blanc','EZ','Leeds','Operator']);
 let r=await run(H,rows);
 ok(r.users.some(u=>u.email==='x@acme.com')&&!r.users.some(u=>u.email==='x@acme.cmo'),'a rare typo of the company domain is corrected: '+JSON.stringify(r.users.filter(u=>/^x@/.test(u.email))));
 ok(r.users.some(u=>u.email==='y@gmial.com')&&r.notes.some(n=>/^email\|warn\|.*y@gmial\.com \(did you mean @gmail\.com/.test(n)),'a free-provider typo is proposed and not changed');
 ok(r.notes.some(n=>/^email\|info\|1 email had a typo in the company domain.*x@acme\.cmo -> x@acme\.com/.test(n)),'the correction is listed');
 ok(r.users.some(u=>u.email==='ez'&&u.emailless)&&r.notes.some(n=>/^email\|warn\|1 email is not valid \(not\)\. 1 got a username login from the employee ID\./.test(n)),'an invalid email with an employee ID becomes a username login and the page says so: '+r.notes.filter(n=>/not valid/.test(n)).join(' / '));
 { const ap=await p.evaluate(()=>{ const iss=S.issues.find(i=>i.mailfix&&i.mailfix.length); if(!iss) return {none:true}; const d=document.createElement('div'); d.innerHTML=flagCards([iss]); const btn=d.querySelector('[data-act=applymail]'); S.emailFix=Object.assign({},S.emailFix||{}); for(const f of iss.mailfix) S.emailFix[f.from]=f.to; buildPlan(); return {btn:!!btn,users:S.plan.users.map(u=>u.email),stillFlagged:S.issues.some(i=>i.mailfix&&i.mailfix.length)}; });
   ok(ap.btn&&ap.users.includes('y@gmail.com')&&!ap.users.includes('y@gmial.com')&&!ap.stillFlagged,'the optional button applies the suggested domain and the flag goes away: '+JSON.stringify(ap)); }
 // seat words are not groups; they become a hint
 r=await run(['Email','First name','Last name','Job title'],[['a@x.com','A','One','Basic'],['b@x.com','B','Two','Full'],['c@x.com','C','Three','Cook'],['d@x.com','D','Four','Cook']]);
 ok(JSON.stringify(r.groups)==='["Cook"]','Basic and Full are not groups: '+JSON.stringify(r.groups));
 ok(r.users.find(u=>u.email==='a@x.com').seatHint==='SUBSCRIPTION_SEAT_TYPE_COLLABORATOR'&&r.users.find(u=>u.email==='b@x.com').seatHint==='SUBSCRIPTION_SEAT_TYPE_PREMIUM','the seat name is kept as a hint on the person, not applied');
 ok(await p.evaluate(()=>S.plan.users.every(u=>u.seat===S.defaultSeat)),'no seat was changed by the hint (default seat kept)');
 // generic site endings: proposal, not merged
 r=await run(['Email','First name','Last name','Site'],[['a@x.com','A','One','Leeds'],['b@x.com','B','Two','Leeds'],['c@x.com','C','Three','Leeds Office'],['d@x.com','D','Four','Hull Depot'],['e@x.com','E','Five','Hull Office']]);
 ok(r.merges.some(m=>/^Leeds Office>Leeds:0\.80:false$/.test(m)),'"Leeds Office" is proposed as "Leeds", not merged: '+JSON.stringify(r.merges));
 ok(!r.merges.some(m=>/Hull/.test(m)),'"Hull Depot" and "Hull Office" are left alone');
 // shared mailbox: two employee IDs, one email
 r=await run(['Email','First name','Last name','Employee ID','Site'],[['team@x.com','Ann','Lee','E1','Leeds'],['team@x.com','Bob','Ray','E2','Leeds'],['solo@x.com','Cy','Day','E3','Leeds']]);
 ok(r.users.length===3&&!r.users.some(u=>u.email==='team@x.com')&&r.users.filter(u=>u.emailless&&['e1','e2'].includes(u.email)).length===2,'nobody keeps the shared email: both log in with their employee ID: '+JSON.stringify(r.users.map(u=>u.email)));
 ok(await p.evaluate(()=>S.plan.users.filter(u=>u.sharedMail==='team@x.com').length===2&&fieldList().some(f=>f.name==='Shared mailbox'&&f.place==='user'&&f.values.e1==='team@x.com'&&f.values.e2==='team@x.com')),'the shared mailbox is kept as the user field "Shared mailbox"');
 ok(r.notes.some(n=>/^sharedemail\|warn\|Same email, several people: Ann Lee \(e1\) shares team@x\.com/.test(n)),'the page lists the shared mailbox: '+r.notes.filter(n=>/sharedemail/.test(n)).join(' / '));
 // same employee ID, different people; near-duplicate names on one site
 r=await run(['Email','First name','Last name','Employee ID','Site'],[['a@x.com','Marie','Dupont','E1','Leeds'],['b@x.com','Pierre','Martin','E1','Hull'],['c@x.com','Marie','Dupond','E9','Leeds'],['d@x.com','Zed','Quill','E8','Leeds']]);
 ok(r.notes.some(n=>/^dupid\|warn\|Same employee ID, different people: e1: Marie Dupont and Pierre Martin/.test(n)),'same ID, different people is flagged: '+r.notes.filter(n=>/dupid/.test(n)).join(' / '));
 ok(r.notes.some(n=>/^dupuser\|warn\|Possible duplicate person on the same site: Marie Dupont and Marie Dupond/.test(n))&&r.users.length===4,'near-duplicate names on one site are flagged, nobody is merged');
 // more than 10 skipped rows: one bulk message with the percentage
 const many=[]; for(let i=0;i<12;i++) many.push(['','Skip'+i,'Me','','Leeds']); for(let i=0;i<8;i++) many.push(['k'+i+'@x.com','Keep'+i,'Me','','Leeds']);
 r=await run(['Email','First name','Last name','Employee ID','Site'],many);
 ok(r.notes.filter(n=>/^user\|warn\|/.test(n)).length===1&&r.notes.some(n=>/^user\|warn\|12 rows skipped \(60% of the list\)/.test(n)),'12 skipped rows become one bulk message with the percentage: '+r.notes.filter(n=>/^user\|/.test(n)).join(' / '));
 r=await run(['Email','First name','Last name','Employee ID','Site'],many.slice(0,3).concat(many.slice(12)));
 ok(r.notes.filter(n=>/^user\|warn\|Row skipped/.test(n)).length===3,'3 skipped rows are listed one by one');
 // Claude only fills columns the code could not read: its answer cannot turn Site into ignore, but it can read Mystery
 const cl=await p.evaluate(async()=>{ S.sheets=[{file:'f.xlsx',name:'Export',headers:['Email','First name','Last name','Mystery','Site'],rows:[['a@x.com','A','One','zzz','Leeds'],['b@x.com','B','Two','yyy','Hull']]}]; S.mapping=profileSheets(); S.account=null;
   const out={columns:[{file:'f.xlsx',sheet:'Export',header:'Site',as:'ignore'},{file:'f.xlsx',sheet:'Export',header:'Mystery',as:'group'}],sheetValueAs:[],siteTree:[],siteDescriptions:[],groups:[],roles:[],valueMaps:{sites:{Leeds:'Elsewhere'}},subsites:[],warnings:[],notes:[]};
   SAMPLE=Object.assign(async()=>({text:''}),{json:async()=>out}); await inferWithClaude(); const m=S.mapping.sheets[0];
   return {site:m.cols['Site'].as,mystery:m.cols['Mystery'].as,sites:S.plan.sites.map(n=>n.name),vm:JSON.stringify(S.mapping.valueMaps)}; });
 ok(cl.site==='site'&&cl.mystery==='group','Claude cannot override a column the code read (Site stays site) and fills the one it could not (Mystery): '+JSON.stringify(cl));
 ok(cl.vm==='{}'&&cl.sites.includes('Leeds')&&!cl.sites.includes('Elsewhere'),'valueMaps from Claude are not used: '+JSON.stringify([cl.vm,cl.sites]));
 ok(errs.length===0,'no page errors '+errs.join(' | '));
 await b.close(); console.log(fails?fails+' FAILED':'ALL PASSED'); process.exit(fails?1:0);
})();
