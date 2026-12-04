// Browser test: Clean flags are sorted Red > Amber > Green, and people left out for a missing ID can be fixed in place. node test/page-flags.e2e.cjs
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path');
const DIR=fs.mkdtempSync(path.join(require('os').tmpdir(),'page-'));
fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"></head><body>'+fs.readFileSync(path.resolve(__dirname,'../docs/mitti-onboarding-wizard.html'),'utf8').replace(/^[\s\S]*?<body[^>]*>/i,'').replace(/<\/body>[\s\S]*$/i,'')+'</body></html>');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
(async()=>{
 const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1200,height:1000}})).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(500);
 const sheet={file:'acme.csv',name:'Sheet1',headers:['Email','First name','Last name','Employee ID'],rows:[['team@acme.example','A','One',''],['team@acme.example','B','Two','b2'],['team@acme.example','C','Three',''],['d@acme.example','D','Four','d4']]};
 const acct={source:'api',orgName:'Acme',sites:[],groups:[],users:[],permissionSets:[{id:'p1',name:'Standard',seats:['SUBSCRIPTION_SEAT_TYPE_PREMIUM']}]};
 const build=()=>p.evaluate(([sh,ac])=>{ S.account=ac; S.api.connected=true; S.sheets=[sh]; S.mapping=profileSheets(); buildPlan(); const left=(S.issues||[]).filter(i=>i.type==='sharedemail'&&i.items&&i.items.length).flatMap(i=>i.items); return {left:left.map(x=>x.label),users:S.plan.users.length}; },[sheet,acct]);
 let r=await build();
 ok(r.left.length===2,'two people share a mailbox with no ID and are listed as left out: '+r.left);
 const before=r.users;
 await p.evaluate(()=>{ S.step=3; render(); });
 const html=await p.evaluate(()=>flagCards(S.issues));
 ok(/data-idfix/.test(html)&&/Employee ID/.test(html),'the flag shows an Employee ID box for each person left out');
 ok(!/first person keeps/i.test(html),'the old contradictory wording is gone');
 // type an ID: the person comes back into the plan
 const key=await p.evaluate(()=>S.issues.find(i=>i.type==='sharedemail'&&i.items&&i.items.length).items[0].k);
 await p.evaluate((k)=>{ S.idFix={[k]:'A-001'}; buildPlan(); },key);
 const after=await p.evaluate(()=>({users:S.plan.users.length,left:(S.issues||[]).filter(i=>i.type==='sharedemail'&&i.items&&i.items.length).flatMap(i=>i.items).length}));
 ok(after.users===before+1&&after.left===1,'one typed ID brings that person back, one stays out: '+JSON.stringify(after));
 // order: red first, then amber, then green
 const order=await p.evaluate(()=>{ const issues=[{id:'1',type:'a',sev:'info',note:'n'},{id:'2',type:'b',sev:'warn',note:'n'},{id:'3',type:'c',sev:'bad',note:'n'}]; return flagCards(issues); });
 const iBad=order.search(/pill bad/),iWarn=order.search(/pill warn/),iOk=order.search(/pill ok/);
 ok(iBad>=0&&iBad<iWarn&&iWarn<iOk,'cards are ordered red, amber, green');
 // reset clears typed IDs
 await p.evaluate(()=>{ resetFile(); });
 ok(await p.evaluate(()=>Object.keys(S.idFix||{}).length===0),'resetting the file clears the typed IDs');
 ok(errs.length===0,'no page errors'+(errs.length?': '+errs[0]:''));
 console.log(fails?('\n'+fails+' FAILED'):'\nALL PASSED'); await b.close(); process.exit(fails?1:0);
})();
