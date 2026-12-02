// Browser test: roles merge with existing permission sets; executive summary for a migration and for a new account. Needs Playwright.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'rev-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve('docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
(async()=>{
 const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1300,height:900}})).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(500);
 const load=()=>p.evaluate(()=>{
   const H=['Email','Nom','Prénom','Pays','Ville','Département','Rôle'];
   const rows=[['a@ex.fr','A','A','France','Lyon','Ops','Administrateur'],['b@ex.fr','B','B','France','Paris','Ops','Standards'],['c@ex.fr','C','C','Spain','Madrid','Sales','Auditor'],['d@ex.fr','D','D','Spain','Madrid','Sales','Auditor']];
   S.sheets=[{file:'f.xlsx',name:'Export',headers:H,rows}]; S.ctx.sel=null; S.mapping=profileSheets(); buildPlan();
 });
 await load();
 // new account
 await p.evaluate(()=>{ S.account=null; S.modeOverride=''; annotateMigration(); S.cleanOk=true; S.step=4; render(); });
 let t=await p.evaluate(()=>(document.querySelectorAll('details').forEach(d=>d.open=true),document.body.innerText));
 ok(/Executive summary/.test(t)&&/New account/.test(t)&&/Where people work and where work is recorded/.test(t)&&/Where the groups come from/.test(t)&&/“Département”/.test(t),'new account: summary says what each level is for and where the groups come from');
 ok(/sites\s*\n?\s*e\.g\./.test(t)&&/groups\s*\n?\s*e\.g\./.test(t)&&/roles\s*\n?\s*e\.g\./.test(t),'sites, groups and roles each show a count and an example');
 // migration with permission sets
 await p.evaluate(()=>{ S.account={source:'bridge',orgId:'o',orgName:'Acme',typeIds:{site:'t',group:'g'},rootLabels:['region'],levelNames:{},
   sites:[{id:'1',name:'France',description:'',parentId:'',ancestors:[],members:0,path:['France'],label:'country'}],groups:[{id:'g1',name:'Ops',description:'',members:3}],users:[{id:'u1',email:'a@ex.fr',username:'a@ex.fr',groups:[],sites:[]}],
   permissionSets:[{id:'p1',name:'Administrator',description:'',seats:[],defaultFor:[],emailless:false},{id:'p2',name:'Standard',description:'',seats:[],defaultFor:[],emailless:false}]};
   S.api.connected=true; annotateMigration(); S.step=4; render(); });
 const roles=await p.evaluate(()=>S.plan.roles.map(r=>r.name+':'+(r.mergedInto||'-')));
 ok(roles.some(x=>/^Administrateur:Administrator/.test(x))&&roles.some(x=>/^Standards?:Standard$/.test(x))&&roles.some(x=>/^Auditor:-$/.test(x)),'roles that match a permission set are merged, others are not: '+roles.join(' | '));
 t=await p.evaluate(()=>(document.querySelectorAll('details').forEach(d=>d.open=true),document.body.innerText));
 ok(/Migration\./.test(t)&&/Today/i.test(t)&&/After the upload/i.test(t)&&/2 merged with existing, 1 to create by hand/.test(t),'migration: from/to table with merged roles counted: '+t.slice(t.indexOf('Roles (permission'),t.indexOf('Roles (permission')+140).replace(/\s+/g,' '));
 ok(/Impact:/.test(t)&&/existing people get new memberships/.test(t),'migration: impact line');
 await p.evaluate(()=>{ S.tab='roles'; S.step=4; S.cleanOk=true; render(); }); t=await p.evaluate(()=>(document.querySelectorAll('details').forEach(d=>d.open=true),document.body.innerText));
 ok(/permission set “Administrator”/.test(t)&&/already exist/.test(t),'Roles tab lists the merged role in the "already exists" box instead of as a role to create');
 ok(errs.length===0,'no page errors '+errs.join(' | '));
 await b.close(); console.log(fails?fails+' FAILED':'ALL PASSED'); process.exit(fails?1:0);
})();
