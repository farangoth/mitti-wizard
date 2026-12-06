// Browser test: hierarchy filling, Site to confirm, country codes, group source, location children, place groups, people hints, rules-first button. Needs Playwright.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'rules2-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve('docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
(async()=>{
 const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1100,height:800}})).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(500);
 const run=(H,rows,org,groupSource,cc)=>p.evaluate(([H,rows,org,gs,cc])=>{ S.sheets=[{file:'f.xlsx',name:'Export',headers:H,rows}]; S.account=null; S.ctx.sel=org?{id:'1',ac:'A',team:org,owner:'x',status:'P'}:null; S.overrides={}; S.groupSource=gs||'both'; S.ccGroup=!!cc; S.mapping=profileSheets(); buildPlan();
   return {notes:S.issues.map(i=>i.type+'|'+i.sev+'|'+(i.note||'')),users:S.plan.users.map(u=>({email:u.email,sites:u.sites,groups:u.groups,jobs:u.jobs||[]})),groups:S.plan.groups.map(g=>g.name),sites:S.plan.sites.map(n=>n.name),scan:(S.scan||[]).map(x=>x.id)}; },[H,rows,org||'',groupSource||'both',!!cc]);
 // A8: a leaf without its parents takes them from the other rows when they all agree; an ambiguous leaf is not guessed
 let r=await run(['Email','First name','Last name','Country','City'],[['a@x.com','A','One','UK','Leeds'],['b@x.com','B','Two','UK','Leeds'],['c@x.com','C','Three','','Leeds'],['d@x.com','D','Four','UK','Paris'],['e@x.com','E','Five','FR','Paris'],['f@x.com','F','Six','','Paris']]);
 const u=(e)=>r.users.find(x=>x.email===e);
 ok(JSON.stringify(u('c@x.com').sites)==='["UK > Leeds"]','Leeds with no country takes UK from the other Leeds rows: '+JSON.stringify(u('c@x.com').sites));
 ok(JSON.stringify(u('f@x.com').sites)==='["Paris"]','Paris is under UK and FR in other rows, so nothing is guessed: '+JSON.stringify(u('f@x.com').sites));
 ok(r.notes.some(n=>/^level\|info\|1 row had a site without its upper levels/.test(n)),'the fill is listed');
 // Site to confirm: a row with no site while the others have one; the check blocks the upload
 r=await run(['Email','First name','Last name','Site'],[['a@x.com','A','One','Leeds'],['b@x.com','B','Two','Hull'],['c@x.com','C','Three','']]);
 ok(JSON.stringify(u('c@x.com').sites)==='["Site to confirm"]'&&r.notes.some(n=>/^nosite\|warn\|1 people have no site/.test(n)),'a row with no site goes to "Site to confirm" and is said: '+JSON.stringify(r.users.map(x=>x.sites)));
 ok(await p.evaluate(()=>checks().some(c=>c.cls==='bad'&&/1 people are on "Site to confirm"/.test(c.m))),'Review has a blocking check for it');
 // A9: no site information at all: one site named after the customer
 r=await run(['Email','First name','Last name'],[['a@x.com','A','One'],['b@x.com','B','Two']],'Acme Corp');
 ok(JSON.stringify(r.sites)==='["Acme Corp"]'&&r.notes.some(n=>/^nosite\|warn\|The file has no site column/.test(n)),'no site column: everyone on one site named after the customer, low confidence: '+JSON.stringify(r.sites));
 r=await run(['Email','First name','Last name'],[['a@x.com','A','One'],['b@x.com','B','Two']]);
 ok(r.sites.length===0,'without a customer name nothing is invented');
 // A12: country codes
 const ccRows=[['a@x.com','A','One','PL - Ruda'],['b@x.com','B','Two','PL - Gajków'],['c@x.com','C','Three','DE - Berlin']];
 r=await run(['Email','First name','Last name','Site'],ccRows);
 ok(r.sites.join()==='Ruda,Gajków,Berlin'&&r.scan.includes('cc'),'default: the codes are removed and a country-site proposal is listed: '+JSON.stringify(r.sites));
 r=await run(['Email','First name','Last name','Site'],ccRows,'','both',true);
 ok(r.sites.join()==='Poland,Germany'&&JSON.stringify(u('a@x.com').sites)==='["Poland > Ruda"]','after accepting: Poland > Ruda, Poland > Gajków, Germany > Berlin: '+JSON.stringify(r.users.map(x=>x.sites)));
 // A7: where the groups come from
 const gRows=[['a@x.com','A','One','Leeds','Kitchen','Cook'],['b@x.com','B','Two','Leeds','Kitchen','Cook'],['c@x.com','C','Three','Leeds','Bar','Barista']];
 const gH=['Email','First name','Last name','Site','Team','Job title'];
 for(const [gs,want] of [['both','Bar,Barista,Cook,Kitchen'],['columns','Bar,Kitchen'],['titles','Barista,Cook'],['none','']]){ r=await run(gH,gRows,'',gs); ok([...r.groups].sort().join()===want,'group source "'+gs+'" gives ['+want+']: '+JSON.stringify(r.groups)); }
 r=await run(gH,gRows,'','columns'); ok(r.users[0].jobs.join()==='Cook','job titles are kept for the hint even when they are not groups');
 r=await run(gH,gRows); ok(r.scan.includes('gsrc'),'the file check asks who the groups are when both exist');
 // A11 + B3: branches that end above level 5
 await p.evaluate(()=>{ S.sheets=[{file:'f.xlsx',name:'Export',headers:['Email','First name','Last name','Country','Region','Site'],rows:[['a@x.com','A','One','UK','North','Leeds'],['b@x.com','B','Two','UK','South','']]}]; S.account=null; S.ctx.sel=null; S.groupSource='both'; S.mapping=profileSheets(); buildPlan(); });
 let lv=await p.evaluate(()=>({n:levelIssues().newAbove.map(v=>v.name),codeBad:codeLevels().filter(x=>!x.consistent).length}));
 ok(lv.n.includes('South'),'South ends above level 5: '+JSON.stringify(lv));
 await p.evaluate(()=>{ S.step=4; S.cleanOk=true; render(); }); await p.evaluate(()=>{ S.tab='sites'; render(); });
 ok(await p.evaluate(()=>!!document.querySelector('[data-act=fillbottom]')),'the Levels check offers one click to add a site below');
 const before=await p.evaluate(()=>JSON.stringify(S.plan.users.map(u=>u.sites)));
 await p.evaluate(()=>fillBottom());
 const after=await p.evaluate(()=>({n:levelIssues().newAbove.length,tree:JSON.stringify(S.plan.sites[0].children.map(c=>[c.name,c.children.map(x=>x.name),c.children.map(x=>x.auto)])),users:JSON.stringify(S.plan.users.map(u=>u.sites)),dup:checks().some(c=>/several parents/.test(c.m))}));
 ok(after.n===0&&after.tree.includes('"South",["South"],[true]'),'South gets a site named South below it, nothing ends above level 5: '+after.tree);
 ok(after.users===before,'people stay on their own site (not moved to the new one)');
 ok(!after.dup,'the added same-name site does not trigger the "name under several parents" warning');
 await p.evaluate(()=>{ undo(); }); ok(await p.evaluate(()=>levelIssues().newAbove.some(v=>v.name==='South')),'Undo brings the plan back');
 // several short siblings under one parent: ONE mid parent named like the parent, not a copy below each
 await p.evaluate(()=>{ S.sheets=[{file:'f.xlsx',name:'Export',headers:['Email','First name','Last name','Country','Region','Area','Site'],rows:[['a@x.com','A','One','Acme','Oz','Gaj','Office'],['b@x.com','B','Two','Acme','Oz','NSW Sites',''],['c@x.com','C','Three','Acme','Oz','VIC Sites',''],['d@x.com','D','Four','Acme','Oz','WA Sites','']]}]; S.account=null; S.ctx.sel=null; S.groupSource='both'; S.mapping=profileSheets(); buildPlan(); });
 const mpd=await p.evaluate(()=>{ const b=levelIssues().newAbove.map(v=>v.name); const users=JSON.stringify(S.plan.users.map(u=>u.sites)); fillBottom(); const reg=S.plan.sites[0].children[0]; return {b,tree:JSON.stringify(reg.children.map(c=>[c.name,c.children.map(x=>x.name)])),rest:levelIssues().newAbove.length,users:JSON.stringify(S.plan.users.map(u=>u.sites)),before:users}; });
 ok(mpd.rest===0&&/\["Oz",\["NSW Sites","VIC Sites","WA Sites"\]\]/.test(mpd.tree),'three short siblings go under one mid parent named like their parent: '+mpd.tree);
 ok(mpd.users!==mpd.before&&/Oz > Oz > NSW Sites/.test(mpd.users),'people stay on the same site: their path goes through the mid parent: '+mpd.users);
 // a group with the name of a site and only people already on that site is not made
 const sg=await p.evaluate(()=>{ S.keepSameGroups=false; S.sheets=[{file:'f.xlsx',name:'Export',headers:['Email','First name','Last name','Site','Team'],rows:[['a@x.com','A','One','NSW Office','NSW Office'],['b@x.com','B','Two','NSW Office','NSW Office'],['c@x.com','C','Three','VIC Office','Cooks'],['d@x.com','D','Four','NSW Office','Cooks']]}]; S.account=null; S.ctx.sel=null; S.groupSource='both'; S.mapping=profileSheets(); buildPlan();
   const a={groups:S.plan.groups.map(g=>g.name),scan:S.scan.map(f=>f.id)}; S.keepSameGroups=true; buildPlan(); a.after=S.plan.groups.map(g=>g.name); S.keepSameGroups=false; return a; });
 ok(!sg.groups.includes('NSW Office')&&sg.groups.includes('Cooks')&&sg.scan.includes('samegroups'),'a group named like a site, with only people on that site, is not made; real teams stay: '+JSON.stringify(sg));
 ok(sg.after.includes('NSW Office'),'the optional button brings the group back: '+JSON.stringify(sg.after));
 // A10: places become sites, "Leeds - Cooks" becomes the team Cooks, a person already below a site is not widened
 await p.evaluate(()=>{ S.sheets=[{file:'f.xlsx',name:'Export',headers:['Email','First name','Last name','Site','Group'],rows:[
   ['a@x.com','A','One','UK > Leeds','Leeds - Cooks'],['b@x.com','B','Two','Hull','Leeds - Cooks'],['c@x.com','C','Three','Hull','France'],['d@x.com','D','Four','Hull','Hull']]}]; S.account=null; S.ctx.sel=null; S.mapping=profileSheets(); buildPlan(); });
 ok(await p.evaluate(()=>S.issues.filter(i=>i.type==='sitegroup').length>=2&&!S.plan.groups.some(g=>g.name==='Hull')),'France and "Leeds - Cooks" are flagged; the group Hull (same name as its site, only people on it) is not made');
 await p.evaluate(()=>fixSiteGroups());
 const fx=await p.evaluate(()=>({groups:S.plan.groups.map(g=>g.name),sites:S.plan.sites.map(n=>n.name),b:S.plan.users.find(u=>u.email==='b@x.com'),c:S.plan.users.find(u=>u.email==='c@x.com'),d:S.plan.users.find(u=>u.email==='d@x.com')}));
 ok(fx.groups.join()==='Cooks','only the team group Cooks is left: '+JSON.stringify(fx.groups));
 ok(fx.sites.includes('France')&&fx.c.sites.includes('France'),'France became a top site and its person is on it: '+JSON.stringify([fx.sites,fx.c.sites]));
 ok(fx.d.sites.length===1&&fx.d.groups.length===0,'a group named like a site the person is already on adds nothing and is removed');
 ok(fx.b.groups.join()==='Cooks'&&fx.b.sites.join()==='Hull','"Leeds - Cooks" keeps the person on their own site: '+JSON.stringify(fx.b));
 // A10: a person already below the site is not widened; someone elsewhere is added to it
 await p.evaluate(()=>{ S.sheets=[{file:'f.xlsx',name:'Export',headers:['Email','First name','Last name','Region','Site','Group'],rows:[['a@x.com','A','One','North','Leeds','North - Cooks'],['z@x.com','Z','Zed','South','Hull','North - Cooks'],['y@x.com','Y','Why','North','Leeds','Cooks']]}]; S.mapping=profileSheets(); buildPlan(); fixSiteGroups(); });
 const wd=await p.evaluate(()=>({a:S.plan.users.find(u=>u.email==='a@x.com').sites,z:S.plan.users.find(u=>u.email==='z@x.com').sites,g:S.plan.groups.map(g=>g.name)}));
 ok(JSON.stringify(wd.a)==='["North > Leeds"]','a person already below North is not given North (their access is not widened): '+JSON.stringify(wd.a));
 ok(wd.z.includes('North')&&wd.z.includes('South > Hull'),'a person elsewhere gets the site named in the group: '+JSON.stringify(wd.z));
 ok(wd.g.join()==='Cooks','the team group stays once, merged: '+JSON.stringify(wd.g));
 // A14: hints on the People page, no seat changed
 await p.evaluate(()=>{ S.sheets=[{file:'f.xlsx',name:'Export',headers:['Email','First name','Last name','Site','Job title'],rows:[['a@x.com','A','One','Leeds','Site Manager'],['b@x.com','B','Two','Leeds','Full'],['c@x.com','C','Three','Leeds','Contractor']]}]; S.mapping=profileSheets(); buildPlan(); S.step=4; S.cleanOk=true; S.tab='people'; render(); });
 const pt=await p.evaluate(()=>document.querySelector('.tbl')?document.querySelector('.tbl').innerText.replace(/\s+/g,' '):'');
 ok(/Lead: Looks like a lead or manager/.test(pt)&&/paid seat/.test(pt)&&/Guest: Looks like a guest/.test(pt)&&/Seat named in the file: Full seat \(paid seat\)\. Not applied/.test(pt),'the People page shows the hints, Full is called a paid seat: '+pt.slice(0,300));
 ok(await p.evaluate(()=>S.plan.users.every(u=>u.seat===S.defaultSeat)),'no seat was changed');
 // A13: same people at an account site
 await p.evaluate(()=>{ S.sheets=[{file:'f.xlsx',name:'Export',headers:['Email','First name','Last name','Site'],rows:[['a@x.com','A','One','Leeds Depot'],['b@x.com','B','Two','Leeds Depot'],['c@x.com','C','Three','Leeds Depot']]}]; S.mapping=profileSheets();
   S.account={sites:[{id:'s1',name:'North Hub',path:['North Hub'],parentId:'',label:'location',members:3,ancestors:[]}],groups:[{name:'G'}],users:[{email:'a@x.com',username:'a@x.com',sites:['North Hub']},{email:'b@x.com',username:'b@x.com',sites:['North Hub']},{email:'z@x.com',username:'z@x.com',sites:['Elsewhere']}],permissionSets:[],levelNames:{},orgName:''}; S.mode='migration'; S.modeOverride='migration'; buildPlan(); });
 const mf=await p.evaluate(()=>siteMatchFindings().map(f=>f.v.name+' -> '+f.acct.name+' ['+f.kind+']'));
 ok(mf.join()==='Leeds Depot -> North Hub [people]','a new site whose people are at an account site is matched by people: '+JSON.stringify(mf));
 await p.evaluate(()=>{ S.account.users=S.account.users.map(u=>({...u,sites:[]})); S.mode='migration'; buildPlan(); }); ok(await p.evaluate(()=>siteMatchFindings().length===0),'without site data on account users (API read) nothing is claimed');
 // B6: rules first
 await p.evaluate(()=>{ S.step=3; S.cleanOk=true; render(); });
 ok(await p.evaluate(()=>document.querySelector('[data-act=infercode]').className==='btn'&&document.querySelector('[data-act=infer]').className==='btn sec'),'"Use rules only" is the main button, Claude is the second');
 // A9: one site per team under the customer name, only when asked
 r=await run(['Email','First name','Last name','Team'],[['a@x.com','A','One','Kitchen'],['b@x.com','B','Two','Bar'],['c@x.com','C','Three','Bar']],'Acme Corp');
 ok(r.scan.includes('teamsites')&&JSON.stringify(r.users.map(x=>x.sites))==='[["Acme Corp"],["Acme Corp"],["Acme Corp"]]','default: one customer site, the team option is offered: '+JSON.stringify(r.users.map(x=>x.sites)));
 await p.evaluate(()=>{ S.siteFromTeams=true; buildPlan(); });
 ok(await p.evaluate(()=>JSON.stringify(S.plan.users.map(u=>u.sites))==='[["Acme Corp > Kitchen"],["Acme Corp > Bar"],["Acme Corp > Bar"]]'),'after choosing it: Acme Corp > Kitchen and Acme Corp > Bar'); await p.evaluate(()=>{ S.siteFromTeams=false; });
 // B4 / B5: Claude's tree, groups and roles can be ignored; the file alone builds the plan
 const cx=await p.evaluate(()=>{ S.sheets=[{file:'f.xlsx',name:'Export',headers:['Email','First name','Last name','Site'],rows:[['a@x.com','A','One','Madrid'],['b@x.com','B','Two','Madrid']]}]; S.account=null; S.ctx.sel=null; S.groupSource='both'; S.mapping=profileSheets();
   S.mapping.siteTree=[{name:'Spain',children:[{name:'Madrid',children:[]},{name:'Invented',children:[]}]}]; S.mapping.groups=[{name:'Claude Group',description:'x',rationale:''}]; S.mapping.roles=[{name:'Claude Role',description:'x',permissions:[],rationale:''}];
   buildPlan(); const on={sites:flatSites().map(f=>f.key),groups:S.plan.groups.map(g=>g.name),roles:S.plan.roles.map(x=>x.name),scan:S.scan.map(x=>x.id)};
   S.claudeTree=false; S.claudeExtras=false; buildPlan(); const off={sites:flatSites().map(f=>f.key),groups:S.plan.groups.map(g=>g.name),roles:S.plan.roles.map(x=>x.name),user:S.plan.users[0].sites}; S.claudeTree=true; S.claudeExtras=true; return {on,off}; });
 ok(cx.on.sites.includes('Spain > Madrid')&&cx.on.groups.includes('Claude Group')&&cx.on.roles.includes('Claude Role')&&['ctree','cextra'].every(x=>cx.on.scan.includes(x)),'with Claude on, its tree, group and role are used and the file check says so: '+JSON.stringify(cx.on));
 ok(JSON.stringify(cx.off.sites)==='["Madrid"]'&&cx.off.groups.length===0&&cx.off.roles.length===0&&JSON.stringify(cx.off.user)==='["Madrid"]','ignoring them leaves exactly what the file says: '+JSON.stringify(cx.off));
 // B6 reversed: Claude is the default after Clean, rules are the second choice (and the main one when Claude is not available)
 await p.evaluate(()=>{ S.skipped={0:true,1:true}; S.step=3; S.cleanOk=true; SAMPLE=null; render(); });
 ok(await p.evaluate(()=>{ const a=document.querySelector('[data-act=infercode]'),b=document.querySelector('[data-act=infer]'); return a.className==='btn'&&b.className==='btn sec'; }),'without Claude, "Use rules only" is the main button');
 await p.evaluate(()=>{ SAMPLE=Object.assign(async()=>({text:''}),{json:async()=>({})}); render(); });
 ok(await p.evaluate(()=>{ const a=document.querySelector('[data-act=infercode]'),b=document.querySelector('[data-act=infer]'); return b.className==='btn'&&a.className==='btn sec'&&!!(b.compareDocumentPosition(a)&Node.DOCUMENT_POSITION_FOLLOWING); }),'with Claude, "Infer structure with Claude" is the main button and comes first');
 await p.evaluate(()=>{ SAMPLE=null; S.skipped={}; S.ctx.sel=null; S.ctx.manual=''; S.ctx.summary=null; S.account=null; S.api.connected=false; render(); });
 ok(await p.evaluate(()=>document.querySelector('[data-act=infer]').disabled&&document.querySelector('[data-act=infercode]').disabled&&/Check or skip steps 1 to 3/.test(document.querySelector('[data-act=infercode]').title)),'both buttons wait for steps 1 to 3 (Context and Account can be skipped)');
 // steps 5 to 7 stay greyed out until steps 1 to 4 are checked
 const lk=await p.evaluate(()=>{ S.skipped={}; S.cleanOk=false; S.step=0; render(); const l1=[...document.querySelectorAll('.steps button')].map(b=>b.disabled);
   S.skipped={0:true,1:true}; S.sheets=S.sheets.length?S.sheets:[{file:'f',name:'s',headers:['Email'],rows:[['a@x.com']]}]; S.cleanOk=false; S.issues=[{id:'w',type:'nosite',sev:'warn',note:'left'}]; render(); const l2=[...document.querySelectorAll('.steps button')].map(b=>b.disabled);
   S.cleanOk=true; render(); const l3=[...document.querySelectorAll('.steps button')].map(b=>b.disabled); return {l1,l2,l3}; });
 ok(JSON.stringify(lk.l1)==='[false,false,false,false,true,true,true]','steps 5, 6 and 7 are greyed out at the start: '+JSON.stringify(lk.l1));
 ok(JSON.stringify(lk.l2)==='[false,false,false,false,true,true,true]','still greyed out while the data is not confirmed as clean (even with 1 and 2 skipped)');
 ok(JSON.stringify(lk.l3)==='[false,false,false,false,false,false,false]','all open once steps 1 to 4 are checked or skipped: '+JSON.stringify(lk.l3));
 // the org site goes on top while the structure is built, even with a single top-level site
 const og=await p.evaluate(()=>{ S.sheets=[{file:'f.xlsx',name:'Export',headers:['Email','First name','Last name','Site'],rows:[['a@x.com','A','One','Leeds'],['b@x.com','B','Two','Leeds']]}]; S.account=null; S.ctx.sel={id:'1',ac:'A',team:'Acme Corp',owner:'x',status:'P'}; S.topSiteOff=false; S.mapping=profileSheets(); buildPlan(); return {sites:flatSites().map(f=>f.key),u:S.plan.users.map(u=>u.sites)}; });
 ok(JSON.stringify(og.sites)==='["Acme Corp","Acme Corp > Leeds"]'&&JSON.stringify(og.u[0])==='["Acme Corp > Leeds"]','the organisation site is added on top even when there is one top-level site: '+JSON.stringify(og));
 // request card: waiting-for-input colour, then a green tint once a request is picked or a valid link is typed
 await p.evaluate(()=>{ S.ctx.sel=null; S.ctx.url=''; S.step=0; render(); });
 ok(await p.evaluate(()=>{ const c=document.getElementById('reqcard'); return c.classList.contains('ask')&&!c.classList.contains('done')&&/Needs your input: an onboarding request/.test(c.innerText); }),'no request yet: the card is in the waiting-for-input style');
 await p.evaluate(()=>{ S.ctx.url='not a link'; render(); });
 ok(await p.evaluate(()=>document.getElementById('reqcard').classList.contains('ask')),'text that is not a Salesforce link keeps it waiting');
 await p.evaluate(()=>{ S.ctx.url='https://x.lightning.force.com/lightning/r/CSM_Requests__c/a0B5g00000AbCdEFGH/view'; render(); });
 ok(await p.evaluate(()=>{ const c=document.getElementById('reqcard'); return c.classList.contains('ask')&&!c.classList.contains('done')&&/Needs your input: press Gather context/.test(c.innerText); }),'a typed link stays waiting until Gather context has run, and says so');
 await p.evaluate(()=>{ S.ctx.linkOk=true; render(); });
 ok(await p.evaluate(()=>document.getElementById('reqcard').classList.contains('ask')),'a valid link is still waiting until Gather context has run');
 await p.evaluate(()=>{ S.ctx.status=[{name:'Salesforce',ok:true,note:''}]; render(); });
 ok(await p.evaluate(()=>{ const c=document.getElementById('reqcard'); return c.classList.contains('done')&&!c.classList.contains('ask')&&!/Needs your input/.test(c.innerText); }),'once Gather context has checked the link it turns green');
 await p.evaluate(()=>{ S.ctx.linkOk=false; S.ctx.status=[]; });
 await p.evaluate(()=>{ S.ctx.url=''; S.ctx.sel={id:'a',ac:'AC-1',team:'Acme',owner:'x',status:'Plan'}; render(); });
 ok(await p.evaluate(()=>document.getElementById('reqcard').classList.contains('ask')),'a picked request alone is not green');
 await p.evaluate(()=>{ S.ctx.status=[{name:'Salesforce',ok:true,note:''}]; render(); });
 ok(await p.evaluate(()=>document.getElementById('reqcard').classList.contains('done')),'a picked request turns green once Gather context has run');
 await p.evaluate(()=>{ S.ctx.sel=null; render(); });
 ok(await p.evaluate(()=>document.getElementById('reqcard').classList.contains('ask')),'clearing the request puts it back to waiting');
 // groups above the limit: job titles are not turned into 750 groups unless asked
 const big=await p.evaluate(()=>{ const H=['Email','First name','Last name','Site','Department','Job title']; const rows=[]; for(let i=0;i<300;i++) rows.push(['p'+i+'@x.com','F'+i,'L'+i,'Leeds','Dept '+(i%5),'Title '+(i%100)+' Specialist']);
   S.sheets=[{file:'f.xlsx',name:'Export',headers:H,rows}]; S.account=null; S.ctx.sel=null; S.groupSource='both'; S.manyGroups={}; S.mapping=profileSheets(); buildPlan();
   const a={groups:S.plan.groups.length,names:S.plan.groups.map(g=>g.name).sort().join(),scan:S.scan.map(x=>x.id),jobsKept:S.plan.users[0].jobs.length,userGroups:S.plan.users[0].groups.length};
   S.manyGroups={titles:true}; buildPlan(); a.after=S.plan.groups.length; S.manyGroups={}; return a; });
 ok(big.groups===5&&big.names==='Dept 0,Dept 1,Dept 2,Dept 3,Dept 4'&&big.scan.includes('jobcap')&&big.jobsKept===1&&big.userGroups===1,'100 job titles are above the limit of 30: only the 5 departments become groups, the titles stay as hints: '+JSON.stringify(big));
 ok(big.after===105,'"Make all groups anyway" gives the 100 title groups too: '+big.after);
 // roles already in the account are not listed again as roles to create
 const rl=await p.evaluate(()=>{ S.sheets=[{file:'f.xlsx',name:'Export',headers:['Email','First name','Last name','Site','Role'],rows:[['a@x.com','A','One','Leeds','Standard'],['b@x.com','B','Two','Leeds','Site Auditor']]}]; S.mapping=profileSheets();
   S.account={sites:[],groups:[],users:[{email:'z@x.com',username:'z@x.com'}],permissionSets:[{id:'p1',name:'Standard',seats:[],defaultFor:[],emailless:false}],levelNames:{},orgName:''}; S.mode='migration'; S.modeOverride='migration'; buildPlan(); S.step=4; S.cleanOk=true; S.tab='roles'; render();
   const t=document.body.innerText; return {t,merged:S.plan.roles.filter(r=>r.mergedInto).map(r=>r.name),cards:[...document.querySelectorAll('.card h3.grow')].map(x=>x.innerText.trim())}; });
 ok(rl.merged.join()==='Standard'&&/1 proposed role already exists in the account/.test(rl.t)&&/Roles to create \(1\)/.test(rl.t),'a role that is an account permission set goes in a collapsed "already exists" box, one role is left to create: '+rl.merged);
 ok(!rl.cards.some(c=>/^Standard/.test(c))&&rl.cards.some(c=>/^Site Auditor/.test(c)),'no card is made for the existing one: '+JSON.stringify(rl.cards));
 // merge proposals show the full path
 const mp=await p.evaluate(()=>{ S.sheets=[{file:'f.xlsx',name:'Export',headers:['Email','First name','Last name','Region','City'],rows:[['a@x.com','A','One','North','Manchester Centre'],['b@x.com','B','Two','North','Manchester Centre'],['c@x.com','C','Three','North','Manchester Central'],['d@x.com','D','Four','South','Bristol']]}]; S.account=null; S.mapping=profileSheets(); S.overrides={}; buildPlan(); S.step=3; S.cleanOk=false; render();
   return {issue:S.issues.filter(i=>i.type==='merge'&&i.dim==='site').map(i=>[i.from,i.to,(i.fromPath||[]).join(' > '),(i.toPath||[]).join(' > ')]),txt:document.body.innerText.replace(/\s+/g,' ')}; });
 ok(mp.issue.length===1&&mp.issue[0][2]==='North > Manchester Central'&&mp.issue[0][3]==='North > Manchester Centre','a site merge carries both full paths: '+JSON.stringify(mp.issue));
 ok(/North › Manchester Central/.test(mp.txt)&&/North › Manchester Centre/.test(mp.txt),'the Clean step shows them as North › Manchester Central');
 // matches with the account: grouped by type, collapsed, one choice for the whole group
 const mc=await p.evaluate(()=>{ S.sheets=[{file:'f.xlsx',name:'Export',headers:['Email','First name','Last name','Region','Site'],rows:[['a@x.com','A','One','North','Lyon Sud'],['b@x.com','B','Two','North','Paris Nord'],['c@x.com','C','Three','North','Rome Centro'],['d@x.com','D','Four','North','Madrid']]}]; S.mapping=profileSheets();
   S.account={sites:[{id:'s1',name:'Lyon Sud',path:['Other','Lyon Sud'],label:'location',members:0,ancestors:[]},{id:'s2',name:'Paris North',path:['Other','Paris North'],label:'location',members:0,ancestors:[]},{id:'s3',name:'Rome Center',path:['Other','Rome Center'],label:'location',members:0,ancestors:[]},{id:'s4',name:'Other',path:['Other'],label:'region',members:0,ancestors:[]}],groups:[],users:[],permissionSets:[],levelNames:{},orgName:''};
   S.mode='migration'; S.modeOverride='migration'; S.mkOpen={}; buildPlan(); S.step=4; S.cleanOk=true; S.tab='sites'; render();
   const ds=[...document.querySelectorAll('details[data-mk]')]; return {kinds:ds.map(d=>d.dataset.mk+':'+d.open),btns:[...document.querySelectorAll('[data-act=smatchall]')].map(b=>b.dataset.w+':'+b.dataset.k)}; });
 ok(mc.kinds.length>=1&&mc.kinds.every(k=>/:false$/.test(k)),'matches are grouped by type and collapsed: '+JSON.stringify(mc.kinds));
 ok(mc.btns.some(b=>/^use:/.test(b))&&mc.btns.some(b=>/^both:/.test(b)),'each group has choices that apply to all of it: '+JSON.stringify(mc.btns));
 const exp=await p.evaluate(()=>siteMatchFindings().filter(f=>f.kind==='similar').length);
 await p.evaluate(()=>{ document.querySelector('[data-act=smatchall][data-w=rename]').click(); });
 const ren=await p.evaluate(()=>(S.siteChanges||[]).filter(c=>c.type==='rename').length);
 ok(ren===exp&&ren>=2,'one click on "Rename the account\'s sites" planned a rename for every similar match ('+ren+'/'+exp+')');
 ok(await p.evaluate(()=>S.mqueue.filter(d=>d.act==='rename').length)===exp&&await p.evaluate(()=>siteMatchFindings().filter(f=>f.kind==='similar').length)===0,'every one is queued as decided, and the group is empty');
 // the organisation site sits above ALL sites: the existing ones are moved under it, new top-level sites from the file go under it too
 const ow=await p.evaluate(()=>{ S.sheets=[{file:'f.xlsx',name:'Export',headers:['Email','First name','Last name','Region','Site'],rows:[['a@x.com','A','One','North','Leeds'],['b@x.com','B','Two','Newland','Oslo']]}]; S.mapping=profileSheets();
   const mk=(id,path,label)=>({id,name:path[path.length-1],description:'',parentId:'',ancestors:path.slice(0,-1),members:0,path,label});
   S.account={source:'bridge',orgId:'o',orgName:'Acme',typeIds:{site:'t',group:'g'},rootLabels:['region'],levelNames:{},sites:[mk('r1',['North'],'region'),mk('r2',['South'],'region'),mk('r3',['North','Leeds'],'area')],groups:[],users:[{email:'z@x.com',username:'z@x.com'}],permissionSets:[]};
   S.mode='migration'; S.modeOverride='migration'; S.topWrap=true; S.reTouched=false; S.mqueue=[]; S.siteChanges=[]; S.allowRestructure=false; S.topSiteOff=false; buildPlan();
   const j=JSON.parse(planJson('')); return {sites:flatSites().map(f=>f.key),moves:j.changes.map(c=>c.id+'>'+c.newParentPath.join('/')),stages:curStages(),oslo:S.plan.users.find(u=>u.email==='b@x.com').sites,leeds:S.plan.users.find(u=>u.email==='a@x.com').sites,lvl:j.sites.find(x=>x.path.join()==='Acme').level}; });
 ok(ow.sites.includes('Acme')&&ow.sites.includes('Acme > Newland > Oslo')&&ow.lvl===2,'the new top-level site from the file goes under the organisation site (level 2): '+JSON.stringify(ow.sites));
 ok(ow.moves.sort().join()==='r1>Acme,r2>Acme'&&/restructure/.test(ow.stages),'both existing top-level sites are moved under it, in the restructure stage: '+JSON.stringify([ow.moves,ow.stages]));
 ok(JSON.stringify(ow.oslo)==='["Acme > Newland > Oslo"]'&&JSON.stringify(ow.leeds)==='["North > Leeds"]','people of the new site go through the organisation site; people of an existing site keep their path (it moves with its site)');
 // keep both for a whole group
 const kb=await p.evaluate(()=>{ S.sheets=[{file:'f.xlsx',name:'Export',headers:['Email','First name','Last name','Region','Site'],rows:[['a@x.com','A','One','North','Lyon Sud'],['b@x.com','B','Two','North','Paris Nord'],['c@x.com','C','Three','North','Rome Centro']]}]; S.mapping=profileSheets();
   S.account={sites:[{id:'s1',name:'Lyon Sud',path:['Other','Lyon Sud'],label:'location',members:0,ancestors:[]},{id:'s2',name:'Paris North',path:['Other','Paris North'],label:'location',members:0,ancestors:[]},{id:'s3',name:'Rome Center',path:['Other','Rome Center'],label:'location',members:0,ancestors:[]},{id:'s4',name:'Other',path:['Other'],label:'region',members:0,ancestors:[]}],groups:[],users:[],permissionSets:[],levelNames:{},orgName:''};
   S.mode='migration'; S.modeOverride='migration'; S.topWrap=false; S.mqueue=[]; S.siteChanges=[]; S.mkOpen={}; buildPlan(); S.step=4; S.cleanOk=true; S.tab='sites'; render();
   const before=siteMatchFindings().length; document.querySelector('[data-act=smatchall][data-w=both][data-k=similar]').click(); return {before,after:siteMatchFindings().length,q:S.mqueue.map(d=>d.act).join(),sites:flatAll().map(v=>v.name).join()}; });
 ok(kb.before>=2&&kb.after===kb.before-kb.q.split(',').length&&/^both(,both)*$/.test(kb.q),'"Keep both for all" decides every match of the group and changes nothing in the plan: '+JSON.stringify(kb));
 // people: change one person, and the seat of everyone shown
 const pe=await p.evaluate(()=>{ S.sheets=[{file:'f.xlsx',name:'Export',headers:['Email','First name','Last name','Site','Team'],rows:[['a@x.com','Ann','One','Leeds','Cooks'],['b@x.com','Bob','Two','Hull','Bar']]}]; S.account=null; S.mode='new'; S.modeOverride=''; S.topWrap=true; S.ctx.sel=null; S.mapping=profileSheets(); buildPlan(); S.step=4; S.cleanOk=true; S.tab='people'; S.pedit=''; render();
   document.querySelector('[data-act=peedit][data-e="a@x.com"]').click(); return {pane:!!document.getElementById('peditpane'),title:document.querySelector('#peditpane h3').innerText}; });
 ok(pe.pane&&pe.title==='Ann One','Edit opens a panel for that person');
 await p.evaluate(()=>{ const s=document.getElementById('pe-seat'); s.value='SUBSCRIPTION_SEAT_TYPE_PREMIUM'; s.dispatchEvent(new Event('change',{bubbles:true})); });
 await p.evaluate(()=>{ const i=document.getElementById('pe-first'); i.value='Anna'; i.dispatchEvent(new Event('input',{bubbles:true})); });
 await p.evaluate(()=>{ const s=document.querySelector('[data-peadd=groups]'); s.value='Bar'; s.dispatchEvent(new Event('change',{bubbles:true})); });
 await p.evaluate(()=>{ const s=document.querySelector('[data-peadd=sites]'); s.value='Hull'; s.dispatchEvent(new Event('change',{bubbles:true})); });
 await p.evaluate(()=>{ document.querySelector('[data-act=peremove][data-f=groups][data-v="Cooks"]').click(); });
 const u1=await p.evaluate(()=>{ const u=S.plan.users.find(x=>x.email==='a@x.com'); return {seat:u.seat,first:u.first,groups:u.groups,sites:u.sites,seatFile:u.seatFromFile}; });
 ok(u1.seat==='SUBSCRIPTION_SEAT_TYPE_PREMIUM'&&u1.seatFile&&u1.first==='Anna'&&u1.groups.join()==='Bar'&&u1.sites.join()==='Leeds,Hull','seat, name, group and site were changed for that person: '+JSON.stringify(u1));
 ok(await p.evaluate(()=>/paid seat/.test(document.querySelector('#peditpane').innerText)||/paid/.test(document.getElementById('pe-seat').innerText)),'the Full seat is called paid in the panel');
 await p.evaluate(()=>{ S.pedit=''; render(); const b=document.getElementById('bulkseat'); b.value='SUBSCRIPTION_SEAT_TYPE_LITE'; document.querySelector('[data-act=bulkseat]').click(); });
 ok(await p.evaluate(()=>S.plan.users.every(u=>u.seat==='SUBSCRIPTION_SEAT_TYPE_LITE')),'the bulk seat applies to everyone shown');
 await p.evaluate(()=>{ undo(); });
 ok(await p.evaluate(()=>S.plan.users.some(u=>u.seat!=='SUBSCRIPTION_SEAT_TYPE_LITE')),'Undo takes the bulk change back');
 ok(errs.length===0,'no page errors '+errs.join(' | '));
 await b.close(); console.log(fails?fails+' FAILED':'ALL PASSED'); process.exit(fails?1:0);
})();
