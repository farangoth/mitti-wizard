// Browser test: job titles become classic groups (FR/DE/ES/EN/PT), existing users are matched by email, username or employee ID. node test/page-jobclass.e2e.cjs
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path');
const DIR=fs.mkdtempSync(path.join(require('os').tmpdir(),'page-'));
fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"></head><body>'+fs.readFileSync(path.resolve(__dirname,'../docs/mitti-onboarding-wizard.html'),'utf8').replace(/^[\s\S]*?<body[^>]*>/i,'').replace(/<\/body>[\s\S]*$/i,'')+'</body></html>');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
(async()=>{
 const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1200,height:1000}})).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(500);
 const cls=await p.evaluate(()=>['Senior Engineer','Ingénieur process','Ingeniera de calidad','Engenheiro júnior','Techniker Wartung','Technicienne de maintenance','Chef d\'équipe','Schichtleiter','Operador de línea','Opérateur','Stagiaire','Auszubildende','Fahrer','Conductor','Responsable site','Gerente de planta','Safety Officer','Responsable HSE','Pastry Chef'].map(t=>[t,jobClass(t)]));
 const m=Object.fromEntries(cls);
 ok(m['Senior Engineer']==='Engineers'&&m['Ingénieur process']==='Engineers'&&m['Ingeniera de calidad']==='Engineers'&&m['Engenheiro júnior']==='Engineers','engineers in EN/FR/ES/PT: '+JSON.stringify(m));
 ok(m['Techniker Wartung']==='Technicians'&&m['Technicienne de maintenance']==='Technicians','technicians in DE/FR');
 ok(m["Chef d'équipe"]==='Supervisors'&&m['Schichtleiter']==='Supervisors','supervisors in FR/DE');
 ok(m['Operador de línea']==='Operators'&&m['Opérateur']==='Operators','operators in ES/FR');
 ok(m['Stagiaire']==='Trainees'&&m['Auszubildende']==='Trainees','trainees in FR/DE');
 ok(m['Fahrer']==='Drivers'&&m['Conductor']==='Drivers','drivers in DE/ES');
 ok(m['Responsable site']==='Managers'&&m['Gerente de planta']==='Managers','managers in FR/ES');
 ok(m['Safety Officer']==='Safety'&&m['Pastry Chef']==='','a department word maps, an unknown title is left alone: '+m['Pastry Chef']);
 // plan: many titles collapse into a few groups; existing user matched by employee ID
 const r=await p.evaluate(()=>{ const titles=['Senior Engineer','Junior Engineer','Ingénieur','Welder','Chef d\'équipe','Team Leader'];
   const rows=titles.map((t,i)=>['u'+i+'@acme.example','U','N'+i,t,'E'+i]);
   S.account={source:'api',orgName:'Acme',sites:[],groups:[],users:[{id:'x1',username:'e3',email:'',first:'U',last:'N3',seat:'SUBSCRIPTION_SEAT_TYPE_LITE',sites:[],groups:[]},{id:'x2',username:'u1@acme.example',email:'u1@acme.example',first:'U',last:'N1',seat:'SUBSCRIPTION_SEAT_TYPE_LITE',sites:[],groups:[]}],permissionSets:[]}; S.api.connected=true;
   S.sheets=[{file:'a.csv',name:'S',headers:['Email','First name','Last name','Job title','Employee ID'],rows}]; S.mapping=profileSheets(); buildPlan();
   return {groups:S.plan.groups.map(g=>g.name).sort(),existing:S.plan.users.filter(u=>u.existing).map(u=>u.email),note:(S.issues||[]).some(i=>i.type==='jobclass')}; });
 ok(r.groups.includes('Engineers')&&r.groups.includes('Supervisors')&&!r.groups.includes('Senior Engineer'),'6 titles give classic groups, not one group per title: '+r.groups);
 ok(r.existing.includes('u1@acme.example')&&r.existing.length>=1,'an existing user is merged by email: '+r.existing);
 ok(r.note,'the COM gets one line saying titles were grouped');

 // seat first, then role: a role that does not allow the seat is dropped
 { const r2=await p.evaluate(()=>{ S.account={source:'api',orgName:'Acme',sites:[],groups:[],users:[],permissionSets:[{id:'p1',name:'Inspector',seats:['SUBSCRIPTION_SEAT_TYPE_PREMIUM']},{id:'p2',name:'Learner',seats:['SUBSCRIPTION_SEAT_TYPE_LITE']}]}; S.api.connected=true; S.seatTouched=true; S.defaultSeat='SUBSCRIPTION_SEAT_TYPE_LITE';
     S.sheets=[{file:'a.csv',name:'S',headers:['Email','First name','Last name','Role'],rows:[['a@acme.example','A','B','Inspector'],['b@acme.example','C','D','Learner']]}]; S.mapping=profileSheets(); buildPlan();
     return {roles:S.plan.users.map(u=>u.roles),note:(S.issues||[]).some(i=>i.type==='seatrole')}; });
   ok(r2.roles[0].length===0&&r2.roles[1].includes('Learner')&&r2.note,'a Full-only role is not given to a Lite person, a Lite role stays: '+JSON.stringify(r2)); }

 // review fixes: whole-word stems, opt-out, name check on ID match, roles come back with the seat
 { const q=await p.evaluate(()=>({a:jobClass('Internal Auditor'),b:jobClass('Personalized support'),c:jobClass('Intern'),d:jobClass('Trainees'),e:jobClass('Ingenieurin')}));
   ok(q.a==='Inspectors'&&q.b===''&&q.c==='Trainees'&&q.d==='Trainees'&&q.e==='Engineers','"Internal" is not "Intern", "Personalized" is not HR, plural and gender endings still match: '+JSON.stringify(q));
   const off=await p.evaluate(()=>{ S.account=null; S.api.connected=false; S.sheets=[{file:'a.csv',name:'S',headers:['Email','First name','Last name','Job title'],rows:[['a@x.example','A','B','Senior Engineer'],['b@x.example','C','D','Junior Engineer']]}]; S.mapping=profileSheets(); buildPlan(); const on=S.plan.groups.map(g=>g.name).sort().join(); const has=S.scan.some(x=>x.id==='jobclass'&&x.act==='jobclass'); S.jobClassOff=true; buildPlan(); return {on,has,off:S.plan.groups.map(g=>g.name).sort().join()}; });
   ok(off.on==='Engineers'&&off.has&&/Junior Engineer/.test(off.off),'the File check has a button that turns job-title grouping off: '+JSON.stringify(off));
   const id=await p.evaluate(()=>{ S.jobClassOff=false; S.account={source:'api',orgName:'Acme',sites:[],groups:[],permissionSets:[],users:[{id:'x1',username:'e3',email:'',first:'Bob',last:'Ray',seat:'SUBSCRIPTION_SEAT_TYPE_LITE',sites:[],groups:[]}]}; S.api.connected=true;
     S.sheets=[{file:'a.csv',name:'S',headers:['Email','First name','Last name','Employee ID'],rows:[['ann@x.example','Ann','Lee','e3']]}]; S.mapping=profileSheets(); buildPlan(); return S.plan.users.map(u=>u.existing); });
   ok(id.length===1&&id[0]===false,'an employee ID that belongs to another person does not merge them: '+id);
   const rs=await p.evaluate(()=>{ S.account={source:'api',orgName:'Acme',sites:[],groups:[],users:[],permissionSets:[{id:'p1',name:'Inspector',seats:['SUBSCRIPTION_SEAT_TYPE_PREMIUM']}]}; S.api.connected=true; S.seatTouched=true; S.defaultSeat='SUBSCRIPTION_SEAT_TYPE_LITE';
     S.sheets=[{file:'a.csv',name:'S',headers:['Email','First name','Last name','Role'],rows:[['a@x.example','A','B','Inspector']]}]; S.mapping=profileSheets(); buildPlan(); const u=S.plan.users[0]; const before=u.roles.slice(); u.seat='SUBSCRIPTION_SEAT_TYPE_PREMIUM'; reseatRoles(); const after=u.roles.slice(); u.seat='SUBSCRIPTION_SEAT_TYPE_LITE'; reseatRoles(); return {before,after,again:u.roles.slice()}; });
   ok(rs.before.length===0&&rs.after.includes('Inspector')&&rs.again.length===0,'a dropped role comes back when the seat changes, and goes again: '+JSON.stringify(rs)); }
 ok(errs.length===0,'no page errors'+(errs.length?': '+errs[0]:''));
 console.log(fails?('\n'+fails+' FAILED'):'\nALL PASSED'); await b.close(); process.exit(fails?1:0);
})();
