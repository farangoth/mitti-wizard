// Browser test: role profiles (Admin, Function leads, Standard, Course design, Trainee, Guest) are inferred from calls, file and seats. node test/page-roleprofiles.e2e.cjs
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path');
const DIR=fs.mkdtempSync(path.join(require('os').tmpdir(),'page-'));
fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"></head><body>'+fs.readFileSync(path.resolve(__dirname,'../docs/mitti-onboarding-wizard.html'),'utf8').replace(/^[\s\S]*?<body[^>]*>/i,'').replace(/<\/body>[\s\S]*$/i,'')+'</body></html>');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
(async()=>{
 const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1200,height:1000}})).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(500);
 const k=await p.evaluate(()=>['Administrator','Learning admins','Training Author','Team Administrator','Function leads','Responsables de fonction','Supervisors','Apprenants','Trainees','Guest','Invité','Gast','Standard','Course design','Bri Fitting'].map(n=>[n,roleKindOf(n)]));
 const m=Object.fromEntries(k);
 ok(m['Administrator']==='admin'&&m['Team Administrator']==='admin'&&m['Learning admins']==='design'&&m['Training Author']==='design','admin, and training admins/authors are course design: '+JSON.stringify(m));
 ok(m['Function leads']==='lead'&&m['Responsables de fonction']==='lead'&&m['Supervisors']==='lead','leads in EN/FR: ');
 ok(m['Apprenants']==='learner'&&m['Trainees']==='learner'&&m['Guest']==='guest'&&m['Invité']==='guest'&&m['Gast']==='guest'&&m['Standard']==='standard'&&m['Course design']==='design'&&m['Bri Fitting']==='','learner, guest and standard in several languages; a site-like name is no profile');
 const base=(extra)=>p.evaluate((x)=>{ const H=['Email','First name','Last name','Job title','Seat'];
   const rows=[['a@x.example','A','One','Apprentice','Lite'],['b@x.example','B','Two','Apprentice','Lite'],['c@x.example','C','Three','Operations Manager','Full'],['d@x.example','D','Four','Training Coordinator','Full'],['e@x.example','E','Five','Operator','Full'],['f@x.example','F','Six','Contractor','Collaborator']];
   S.account=null; S.api.connected=false; S.ctx.summary=x.summary||null; S.ctx.manual=x.manual||''; S.ctx.ledger=[]; S.sheets=[{file:'a.csv',name:'S',headers:H,rows}]; S.mapping=profileSheets(); buildPlan();
   return {roles:S.plan.roles.map(r=>[r.name,r.kind,r.bySeat]),users:S.plan.users.map(u=>[u.first,u.seat.replace('SUBSCRIPTION_SEAT_TYPE_',''),u.roles.join('+')]),note:(S.issues||[]).some(i=>i.type==='roleprofile'),exported:(typeof planForExport==='function'?1:0)}; },extra||{});
 let r=await base({manual:'Rollout of inspections and a training programme for apprentices. Supervisors manage their own teams. Contractors report issues.'});
 const kinds=r.roles.map(x=>x[1]);
 ok(['admin','lead','standard','design','learner','guest'].every(x=>kinds.includes(x)),'calls and file justify all six profiles: '+JSON.stringify(r.roles));
 ok(r.roles.some(x=>x[0]==='Apprentices'&&x[1]==='learner'),'the learner profile uses the customer\'s own word from the file (Apprentices)');
 const u=Object.fromEntries(r.users.map(x=>[x[0],x]));
 ok(/Apprentices/.test(u.A[2])&&/Guest/.test(u.F[2])&&/Function leads|Supervisors|Managers/.test(u.C[2])&&/Course design/.test(u.D[2])&&/Standard/.test(u.E[2]),'seat first, then profile: '+JSON.stringify(r.users));
 ok(!r.users.some(x=>/Administrator/.test(x[2])),'Admin is proposed but never given to anyone');
 ok(r.roles.filter(x=>x[2]).length>=3,'seat-default profiles are flagged bySeat (no manual assignment)');
 const demo=await p.evaluate(()=>{ const h=demoView(); const lrn=S.plan.roles.find(x=>x.kind==='learner'); return {h,learnerPerms:lrn.permissions.length}; });
 ok(/Exists by default/.test(demo.h)&&/>New</.test(demo.h),'demo Roles: Admin says "Exists by default", the others say New (no account read)');
 ok(/Lite seat: Everything on a Basic seat/.test(demo.h)&&/Basic seat: Issues/.test(demo.h)&&/Full seat: Every permission/.test(demo.h),'demo Roles: each role shows what its seat can include');
 ok(demo.learnerPerms===0,'Trainee gets no API permission (training access comes from the seat permission set)');
 // no context and no file signal: nothing is invented
 const none=await p.evaluate(()=>{ S.account=null; S.api.connected=false; S.ctx.summary=null; S.ctx.manual=''; S.ctx.ledger=[]; S.sheets=[{file:'a.csv',name:'S',headers:['Email','First name','Last name'],rows:[['a@x.example','A','B']]}]; S.mapping=profileSheets(); buildPlan(); return S.plan.roles.length; });
 ok(none===0,'with no calls and no file signal no role is proposed');
 // language: a French file gets French names
 const fr=await p.evaluate(()=>{ const rows=[['a@x.example','Anne','Dupont','Responsable de site','Complet'],['b@x.example','Luc','Martin','Chef d\'équipe','Complet'],['c@x.example','Eva','Roux','Technicien','Complet'],['d@x.example','Tom','Petit','Ingénieur','Complet']];
   S.account=null; S.api.connected=false; S.ctx.summary=null; S.ctx.manual='Déploiement des inspections pour les équipes de production, avec des responsables de site.'; S.ctx.ledger=[]; S.sheets=[{file:'a.csv',name:'S',headers:['Email','Prénom','Nom','Poste','Siège'],rows}]; S.mapping=profileSheets(); buildPlan(); return {lang:fileLang(),roles:S.plan.roles.map(r=>r.name)}; });
 ok(fr.lang==='fr'&&fr.roles.includes('Administrateur'),'a French file gets French role names: '+JSON.stringify(fr));

 // merged with the account's basic permission sets
 { const mg=await p.evaluate(()=>{ const PS=(n,seats,def)=>({id:'ps-'+n,name:n,seats,defaultFor:def||[]});
     const L='SUBSCRIPTION_SEAT_TYPE_LITE',F='SUBSCRIPTION_SEAT_TYPE_PREMIUM',C='SUBSCRIPTION_SEAT_TYPE_COLLABORATOR';
     const rows=[['a@x.example','A','One','Apprentice','Lite'],['b@x.example','B','Two','Apprentice','Lite'],['c@x.example','C','Three','Operations Manager','Full'],['d@x.example','D','Four','Operator','Full'],['e@x.example','E','Five','Contractor','Collaborator']];
     S.account={source:'api',orgName:'Acme',sites:[],groups:[],users:[],permissionSets:[PS('Basic',[L],[L]),PS('Standard',[F],[F]),PS('Guest',[C],[C]),PS('Administrator',[F]),PS('Team Administrator',[F]),PS('Site Champion',[F])]}; S.api.connected=true;
     S.ctx.summary=null; S.ctx.manual='Rollout of inspections and a training programme for apprentices. Supervisors manage their teams. Contractors report issues.'; S.ctx.ledger=[];
     S.sheets=[{file:'a.csv',name:'S',headers:['Email','First name','Last name','Job title','Seat'],rows}]; S.mapping=profileSheets(); buildPlan();
     return S.plan.roles.map(r=>[r.name,r.kind,r.mergedInto,r.mergedWhy]); });
   const by=Object.fromEntries(mg.map(x=>[x[1],x]));
   ok(by.learner&&by.learner[2]==='Basic'&&/default permission set for Lite/.test(by.learner[3]),'the Lite profile is merged with the account default Lite set (Basic): '+JSON.stringify(by.learner));
   ok(by.standard&&by.standard[2]==='Standard'&&by.guest&&by.guest[2]==='Guest'&&by.admin&&by.admin[2]==='Administrator','Standard, Guest and Administrator are merged with the account sets: '+JSON.stringify(mg));
   ok(by.lead&&by.lead[2]==='','Function leads is never merged by kind (a lead set is specific): '+JSON.stringify(by.lead)); }
 // a learner role has no scoped permissions: training access comes with the Lite seat, and a role named in the file gets none by default either
 { const r=await p.evaluate(()=>({apprenant:roleHeuristic('Apprenant'),trainee:roleHeuristic('Trainee'),azubi:roleHeuristic('Azubis'),manager:roleHeuristic('Site Manager').length>0,other:roleHeuristic('Auditor').length>0,feat:ROLE_KINDS.learner.features}));
   ok(r.apprenant.length===0&&r.trainee.length===0&&r.azubi.length===0,'a learner role named in the file gets no scoped permissions: '+JSON.stringify([r.apprenant,r.trainee,r.azubi]));
   ok(r.manager&&r.other,'other role names keep their permissions');
   ok(/Lite seat/.test(r.feat)&&/Training > Access/.test(r.feat),'the learner profile text names the Lite seat and the Training > Access box of the web-app form: '+r.feat); }
 // role creation in the web-app form's vocabulary (Create global role: seat type + boxes by section)
 { const r=await p.evaluate(()=>({
     guard:roleBoxes(['Data Management > View all data','Platform management > Billing','Issues > Access','Training > Access'],null,false),
     admin:roleBoxes(['Data Management > View all data','Issues > Access'],null,true),
     basic:roleBoxes(['Training > Access','Issues > Access','Templates > Create'],'SUBSCRIPTION_SEAT_TYPE_COLLABORATOR'),
     lite:roleBoxes(['Training > Access','Templates > Create'],'SUBSCRIPTION_SEAT_TYPE_LITE'),
     junk:roleBoxes(['VIEW_USERS','Nothing > Here'],null,false),
     alt:boxLabel('training › access')+'|'+boxLabel('Training: Access')+'|'+boxLabel('TRAINING ACCESS'),
     seats:[seatForBoxes(['Issues > Access']),seatForBoxes(['Training > Access']),seatForBoxes(['Templates > Create','Issues > Access'])],
     basicLabel:SEATS.SUBSCRIPTION_SEAT_TYPE_COLLABORATOR.label,
     rules:/Section > Name/.test(RULES)&&/Data Management/.test(RULES)&&/Never tick Platform management/.test(RULES)&&!/PERMISSION_TYPE_CREATE_USERS/.test(RULES) }));
   ok(r.guard.join('|')==='Issues > Access|Training > Access','Platform management and Data Management are never ticked in a role that is not the administrator: '+r.guard);
   ok(r.admin.length===2,'the administrator may keep them');
   ok(r.basic.join('|')==='Issues > Access','a Basic seat role keeps only boxes the Basic seat offers (no Training, no Templates): '+r.basic);
   ok(r.lite.join('|')==='Training > Access','a Lite seat role keeps Training but not Templates: '+r.lite);
   ok(r.junk.length===0,'API names and invented boxes are dropped');
   ok(r.alt==='Training > Access|Training > Access|Training > Access','a box is found whatever the separator or case: '+r.alt);
   ok(r.seats[0]==='SUBSCRIPTION_SEAT_TYPE_COLLABORATOR'&&r.seats[1]==='SUBSCRIPTION_SEAT_TYPE_LITE'&&r.seats[2]==='SUBSCRIPTION_SEAT_TYPE_PREMIUM','the seat follows the boxes: Basic, Lite, Full');
   ok(r.basicLabel==='Basic seat','the seat is shown as on the web-app form: Basic seat');
   ok(r.rules,'Claude is told to answer with form boxes (Section > Name), never the API names, and to keep Platform management out');
   const t=await p.evaluate(()=>{ const L='SUBSCRIPTION_SEAT_TYPE_LITE',F='SUBSCRIPTION_SEAT_TYPE_PREMIUM',C='SUBSCRIPTION_SEAT_TYPE_COLLABORATOR';
     S.ctx.summary=null; S.ctx.manual='Managers run each site. Training programme for apprentices. Contractors report issues.'; S.ctx.ledger=[]; S.account=null;
     S.sheets=[{file:'a.csv',name:'S',headers:['Email','First name','Last name','Job title','Seat'],rows:[['a@x.example','A','One','Apprentice','Lite'],['b@x.example','B','Two','Operations Manager','Full'],['c@x.example','C','Three','Operator','Full'],['d@x.example','D','Four','Contractor','Basic']]}];
     S.mapping=profileSheets(); S.mapping.roles=[{name:'Site auditors',description:'x'.repeat(900),permissions:['Issues > Access','Data Management > Manage all data','Assets > Access','VIEW_USERS'],rationale:'r'}]; buildPlan();
     const by={}; for(const x of S.plan.roles) by[x.kind||x.name]=x; const html=tabRoles();
     return {learner:by.learner&&by.learner.boxes,lead:by.lead&&by.lead.boxes,guest:by.guest&&by.guest.boxes,aud:by['Site auditors']&&by['Site auditors'].boxes,audDesc:by['Site auditors']&&by['Site auditors'].description.length,
       spec:by.learner&&roleSpec(by.learner),chips:/Training &gt; Access/.test(html)&&/Basic seat|Lite seat/.test(html),noApi:!/view users/i.test(html.replace(/Permission sets in this account[\s\S]*?<h3/,'<h3')),exp:uploadPlan&&true}; });
   ok(t.learner&&t.learner.join()==='Training > Access','the Trainee profile ticks Training > Access: '+JSON.stringify(t.learner));
   ok(t.lead&&t.lead.includes('Analytics > Create dashboards (site-based)')&&!t.lead.some(x=>/^(Platform management|Data Management)/.test(x)),'Function leads: core features management and site analytics, nothing from Platform management or Data Management');
   ok(t.guest&&t.guest.join()==='Issues > Access,Assets > Access','the Guest profile ticks only Issues and Assets access: '+JSON.stringify(t.guest));
   ok(t.aud&&t.aud.join()==='Issues > Access,Assets > Access','a role proposed by Claude keeps its real boxes and loses the guarded one and the API name: '+JSON.stringify(t.aud));
   ok(t.audDesc===900,'a 900-character description is kept (the form allows 1000): '+t.audDesc);
   ok(/Global role title: Trainee|Global role title: /.test(t.spec)&&/Seat type: Lite seat/.test(t.spec)&&/Permissions to tick: Training > Access/.test(t.spec),'Copy spec reads like the form: title, description, seat type, boxes: '+JSON.stringify(t.spec));
   ok(t.chips,'the role cards show the seat and the boxes'); }
 ok(errs.length===0,'no page errors'+(errs.length?': '+errs[0]:''));
 console.log(fails?('\n'+fails+' FAILED'):'\nALL PASSED'); await b.close(); process.exit(fails?1:0);
})();
