// Browser test: inference rules learned from real customer files (all-sites values, account-export groups, per-column group cap,
// empty columns, site level order from the data, names at two levels, shared mailboxes). Fictional data only. Needs Playwright.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'infer-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve('docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
(async()=>{
 const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1100,height:800}})).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(500);
 const run=(H,rows)=>p.evaluate(([H,rows])=>{ S.sheets=[{file:'f.xlsx',name:'Export',headers:H,rows}]; S.ctx.sel=null; S.groupRuleOff=false; S.topSiteOff=true; S.overrides={}; S.manyGroups={}; S.mapping=profileSheets(); buildPlan();
   return {cols:Object.fromEntries(Object.entries(S.mapping.sheets[0].cols).map(([k,v])=>[k,v.as])),users:S.plan.users.map(u=>({email:u.email,emailless:u.emailless,sites:u.sites,groups:u.groups,allSites:u.allSites,sharedMail:u.sharedMail,first:u.first})),
     groups:S.plan.groups.map(g=>g.name),sites:S.plan.sites.map(n=>n.name),notes:S.issues.map(i=>i.type+'|'+i.sev+'|'+i.note),scan:S.scan.map(s=>s.id)}; },[H,rows]);
 // 1. "TOUS SITES" as a cell value is the all-sites marker, never a site
 let r=await run(['Email','Nom','Prénom','Site'],[['a@acme.fr','A','Un','Lyon'],['b@acme.fr','B','Deux','Paris'],['c@acme.fr','C','Trois','TOUS SITES'],['d@acme.fr','D','Quatre','Tous les sites']]);
 ok(!r.sites.some(s=>/tous/i.test(s))&&r.users.filter(u=>u.allSites).length===2,'"TOUS SITES" and "Tous les sites" mark all-sites people and do not become a site: '+JSON.stringify([r.sites,r.users.map(u=>u.allSites)]));
 // 2. account export: Name||role_id groups are real (even above 30), a 40-value Department column is still capped, empty columns and Mitti IDs are ignored, a column of ALL is all-sites
 const hex=(i)=>('0000000000000000'+i.toString(16)).slice(-16)+'abcdef01';
 const rows=[]; for(let i=0;i<60;i++) rows.push(['user_'+hex(i)+'0123','p'+i+'@acme.com','P'+i,'N'+i,'"Group '+(i%36)+'||role_'+hex(i%36)+'", "Group 0||role_'+hex(0)+'"','Dept '+(i%40),'','', i<3?'ALL':'','Site '+(i%4)]);
 r=await run(['User ID','Username','First Name','Last Name','Groups','Department','Teams','Cost center','ALL Acme','Site'],rows);
 ok(r.cols['User ID']==='ignore'&&r.cols['Teams']==='ignore'&&r.cols['Cost center']==='ignore'&&r.cols['ALL Acme']==='allsites','Mitti IDs and empty columns are ignored, the all-ALL column is all-sites: '+JSON.stringify(r.cols));
 ok(r.groups.length===36&&r.groups.includes('Group 5')&&!r.groups.some(g=>/role_|\|\|/.test(g)),'36 account-export groups are kept (above 30) without the role id: '+r.groups.length);
 ok(!r.groups.some(g=>/^Dept /.test(g))&&r.scan.includes('colcap'),'a Department column with 40 values is still not turned into groups, and the file check says so');
 ok(r.users.filter(u=>u.allSites).length===3,'the 3 people with ALL are all-sites: '+r.users.filter(u=>u.allSites).length);
 // 3. site levels from the data: header words say Country above Region, the data says every country is in one region
 const R=[['North','Spain'],['North','France'],['South','Peru'],['South','Chile']]; const rows3=[]; let n=0; for(const [reg,cty] of R) for(const s of [1,2,3]) for(let k=0;k<2;k++){ n++; rows3.push(['u'+n+'@acme.com','F'+n,'L'+n,cty,reg,cty+' site '+s]); }
 r=await run(['Email','First','Last','Country','Region','Site'],rows3);
 ok(r.users[0].sites[0]==='North > Spain > Spain Site 1'||r.users[0].sites[0].startsWith('North > Spain > '),'Region goes above Country because the data nests that way: '+r.users[0].sites[0]);
 ok(r.notes.some(x=>/placed above/.test(x)),'the page says it reordered the levels from the data');
 // 4. a name used at two levels is flagged, nothing is changed
 r=await run(['Email','First','Last','Region','Site'],[['a@acme.com','A','A','Europe','Ruda'],['b@acme.com','B','B','Europe','Ruda'],['c@acme.com','C','C','','Ruda'],['d@acme.com','D','D','Ruda','Ruda North'],['e@acme.com','E','E','Ruda','Ruda North']]);
 ok(r.notes.some(x=>/^level\|warn\|1 site name is used at two different levels/.test(x)),'"Ruda" at two levels is flagged: '+r.notes.filter(x=>/level/.test(x)).join(' / '));
 // legit repeated leaf at the same depth under different parents is not flagged
 r=await run(['Email','First','Last','City','Site'],[['a@acme.com','A','A','Paris','Depot'],['b@acme.com','B','B','Lyon','Depot']]);
 ok(!r.notes.some(x=>/two different levels/.test(x)),'the same site name under two cities at the same level is fine');
 // 5. shared mailbox without employee ID: left out with a clear message; with ID: email-less + field
 r=await run(['Email','First','Last','Employee ID','Site'],[['team@acme.com','Ann','Lee','E1','Leeds'],['team@acme.com','Bob','Ray','','Leeds'],['solo@acme.com','Cy','Day','E3','Leeds'],['solo@acme.com','Cy','Day','E3','Hull']]);
 ok(r.users.length===2&&r.users.some(u=>u.email==='e1'&&u.emailless&&u.sharedMail==='team@acme.com')&&r.users.some(u=>u.email==='solo@acme.com'),'one person on two rows is not a shared mailbox; the shared one uses the ID: '+JSON.stringify(r.users.map(u=>u.email)));
 ok(r.notes.some(x=>/^sharedemail\|bad\|1 people share an email address and have no employee ID/.test(x)),'the person with no ID is left out and named: '+r.notes.filter(x=>/sharedemail/.test(x)).join(' / '));
 // 6. seat words are whole words: "Unpaid" is free, "Not full" is never paid, "Reviewer" and "Fulltime" are not seats
 const seats=await p.evaluate(()=>['Full','Premium seat','Pro','Unpaid','Not full','non-paid','Fulltime','Reviewer','Lighting','Lite','Guest','Viewer','Free','','Full-time','Part time'].map(x=>seatFromText(x)));
 const P='SUBSCRIPTION_SEAT_TYPE_PREMIUM', C='SUBSCRIPTION_SEAT_TYPE_COLLABORATOR', L='SUBSCRIPTION_SEAT_TYPE_LITE';
 ok(JSON.stringify(seats)===JSON.stringify([P,P,P,C,null,C,null,null,null,L,C,C,C,null,null,null]),'seat words: whole words only, a negated paid word is never paid: '+JSON.stringify(seats));
 // 7. an incomplete account read switches the Write button off (a partial read makes existing items look new)
 const gateHtml=await p.evaluate(()=>{ S.api.token='t'; S.confirm=true; S.busy=''; S.psBySeat={PREMIUM:'ps1',LITE:'ps1',COLLABORATOR:'ps1'}; S.psEmailless='ps1'; S.account={sites:[],groups:[],users:[],permissionSets:[],truncated:[]}; S.preflight={validated:0,errors:[]}; S.preflightSig=planSig(); const full=apiRoute();
   S.account.truncated=['sites']; const cut=apiRoute(); S.account.truncated=[]; S.account.usersError=403; const noUsers=apiRoute(); return {full,cut,noUsers}; });
 const wDisabled=(h)=>/data-act="upload" disabled/.test(h);
 ok(typeof gateHtml.full==='string'&&/Write to the account/.test(gateHtml.full)&&!/read is incomplete/.test(gateHtml.full)&&!wDisabled(gateHtml.full),'a complete read leaves Write available');
 ok(/read is incomplete/.test(gateHtml.cut)&&/sites/.test(gateHtml.cut)&&wDisabled(gateHtml.cut),'a truncated read says so and disables Write');
 ok(/read is incomplete/.test(gateHtml.noUsers)&&/user list/.test(gateHtml.noUsers)&&wDisabled(gateHtml.noUsers),'a failed user list says so and disables Write');
 // 8. P1 counts in call notes, P2 CSV separator, P5 empty level, P6 CSV formula guard
 const misc=await p.evaluate(()=>({ n:['40','2-3 sites','10-12','2 to 3','1,200 users','2.000.000','15 000','2.5','about nothing',''].map(x=>lgNum(x)),
   sep:[guessSep('Acme export 2026\nEmail;First;Last\na@x.com;A;B\nb@x.com;B;C'),guessSep('"Last, First";Email;Site\n"Lee, Ann";a@x.com;Leeds'),guessSep('Email,First,Last\na@x.com,A,B'),guessSep('Email\tFirst\na@x.com\tA'),guessSep('x')],
   lk:levelKinds({1:[],2:['Leeds','Hull']}).map(x=>x.level), csv:csv([['=1+1','+44 20','-5','@x','ok','a,b','line\r\nbreak']]) }));
 ok(JSON.stringify(misc.n)===JSON.stringify([40,3,11,3,1200,2000000,15000,2.5,0,0]),'counts: ranges use the middle, thousand separators are read: '+JSON.stringify(misc.n));
 ok(JSON.stringify(misc.sep)===JSON.stringify([';',';',',','\t',',']),'CSV separator: a title row or a quoted first cell does not decide: '+JSON.stringify(misc.sep));
 ok(JSON.stringify(misc.lk)===JSON.stringify([2]),'an empty level is skipped, not an error: '+JSON.stringify(misc.lk));
 ok(misc.csv==="'=1+1,'+44 20,'-5,'@x,ok,\"a,b\",\"line\r\nbreak\"",'exported CSV: a leading = + - @ is neutralised, \\r is quoted: '+JSON.stringify(misc.csv));
 // 9. D10: the account is re-read just before Write; if anything was created since, nothing is written
 const wr=await p.evaluate(async()=>{
   const out={}; const oldAcct={sites:[{id:'s1'}],groups:[{id:'g1'}],users:[{id:'u1'}],permissionSets:[],truncated:[]};
   let wrote=0; window.mittiUpload=async()=>{ wrote++; return {mode:'write',created:{sites:0,groups:0,users:0},updated:{users:0},roleAssignments:0,errors:[]}; };
   const attempt=async(fresh)=>{ S.account=oldAcct; S.api.token='t'; S.confirm=true; S.confirmSig=planSig(); S.preflight={validated:0,errors:[]}; S.preflightSig=planSig(); window.mittiReadAccount=async()=>fresh; wrote=0; await runUpload(); return {wrote,err:(S.uploadReport.errors||[]).map(x=>x.message).join(' ')}; };
   out.same=await attempt({...oldAcct});
   out.newSite=await attempt({...oldAcct,sites:[{id:'s1'},{id:'s2'}]});
   out.cut=await attempt({...oldAcct,truncated:['users']});
   return out; });
 ok(wr.same.wrote===1&&!wr.same.err,'an unchanged account: Write goes ahead with no extra step: '+JSON.stringify(wr.same));
 ok(wr.newSite.wrote===0&&/1 new site/.test(wr.newSite.err)&&/Nothing was written/.test(wr.newSite.err),'a site created since the read stops Write, nothing written: '+JSON.stringify(wr.newSite));
 ok(wr.cut.wrote===0&&/could not be read completely/.test(wr.cut.err),'an incomplete fresh read stops Write: '+JSON.stringify(wr.cut));
 ok(errs.length===0,'no page errors '+errs.join(' | '));
 await b.close(); console.log(fails?fails+' FAILED':'ALL PASSED'); process.exit(fails?1:0);
})();
