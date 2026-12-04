// Browser test: PLACE[FUNCTION] group values (place = site, function = group), file-fact group descriptions, "Other roles". Fictional data (Acme). Needs Playwright.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'pf-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve('docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
(async()=>{
 const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1100,height:800}})).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(500);
 const run=(H,rows,off)=>p.evaluate(([H,rows,off])=>{ S.sheets=[{file:'f.xlsx',name:'Export',headers:H,rows}]; S.ctx.sel=null; S.groupRuleOff=false; S.placeRuleOff=!!off; S.otherOff=false; S.topSiteOff=true; S.overrides={}; S.manyGroups={}; S.reviewed={}; S.mapping=profileSheets(); buildPlan();
   return {groups:S.plan.groups.map(g=>g.name).sort(),desc:Object.fromEntries(S.plan.groups.map(g=>[g.name,g.description])),tops:S.plan.sites.map(n=>n.name).sort(),users:Object.fromEntries(S.plan.users.map(u=>[u.email,{s:u.sites,g:u.groups}])),rule:S.placeRule,scan:S.scan.map(f=>f.id)}; },[H,rows,off]);
 // 1. the user's examples, with a closing curly brace, and no site column
 const H=['Email','First name','Last name','Team'];
 const rows=[['a@acme.test','A','One','EUROPE[CTECH OPS}'],['b@acme.test','B','Two','LATAM[GT sales]'],['c@acme.test','C','Three','LATAM[Field ops]'],['d@acme.test','D','Four','LATAM[GT sales]']];
 let r=await run(H,rows);
 ok(r.groups.length===3&&/Ctech Ops/.test(r.groups.join('|'))&&!r.groups.some(g=>/\[|\{|LATAM|Latam|Europe/i.test(g)),'the function is the group, the place is not in the group name: '+JSON.stringify(r.groups));
 ok(r.tops.length===2&&r.tops.some(t=>/latam/i.test(t))&&r.tops.some(t=>/europe/i.test(t)),'the places are top-level sites: '+JSON.stringify(r.tops));
 ok(/latam/i.test(r.users['b@acme.test'].s[0])&&/europe/i.test(r.users['a@acme.test'].s[0]),'each person is on their place site');
 ok(r.scan.includes('placefn')&&r.rule&&r.rule.moved===4,'a File check line says it, with the number of people placed: '+JSON.stringify(r.rule));
 // 2. undo, then split again
 r=await run(H,rows,true);
 ok(r.groups.length===3&&r.groups.every(g=>/[\[{]/.test(g))&&r.tops.length===0&&r.scan.includes('placefn'),'undo keeps the names as written and the line stays so the choice can be reversed: '+JSON.stringify(r.groups));
 await p.evaluate(()=>{ S.step=3; render(); }); await p.waitForTimeout(100);
 ok(await p.evaluate(()=>!!document.querySelector('[data-act=splitplace]')),'the undo state shows a "Split them" button');
 await p.evaluate(()=>document.querySelector('[data-act=splitplace]').click()); await p.waitForTimeout(150);
 ok(await p.evaluate(()=>S.placeRuleOff===false&&S.plan.sites.length===2&&!!document.querySelector('[data-act=unplace]')),'the button splits again, and shows the undo button');
 // 3. the file already has a Region column: its levels win, no second place level
 const H2=['Email','First name','Last name','Region','Site','Team'];
 const rows2=[['a@acme.test','A','One','Europe','Lyon','EUROPE[Ops]'],['b@acme.test','B','Two','Europe','Paris','EUROPE[Sales]'],['c@acme.test','C','Three','Latam','Lima','LATAM[Ops]'],['d@acme.test','D','Four','Latam','Quito','LATAM[Sales]']];
 r=await run(H2,rows2);
 ok(r.users['a@acme.test'].s[0].split(' > ').length===2&&r.users['a@acme.test'].s[0]==='Europe > Lyon','the Region column is reused, the place is not added twice: '+JSON.stringify(r.users['a@acme.test']));
 ok(r.groups.join()==='Ops,Sales','the function is still the group: '+r.groups.join());
 // 3b. one site under two different places is not split (no duplicated site)
 r=await run(['Email','First name','Last name','Site','Team'],[['a@acme.test','A','One','Lyon','EUROPE[Ops]'],['b@acme.test','B','Two','Lyon','LATAM[Ops]'],['c@acme.test','C','Three','Lima','LATAM[Sales]'],['d@acme.test','D','Four','Lima','LATAM[Ops]']]);
 ok(r.users['a@acme.test'].s[0]==='Lyon'&&r.users['c@acme.test'].s[0]==='Latam > Lima'||r.users['c@acme.test'].s[0]==='LATAM > Lima','Lyon (two places) stays alone, Lima (one place) goes under it: '+JSON.stringify([r.users['a@acme.test'].s,r.users['c@acme.test'].s]));
 // 4. a plain parenthesis is not a place
 r=await run(['Email','First name','Last name','Team'],[['a@acme.test','A','One','Maintenance (Night)'],['b@acme.test','B','Two','Maintenance (Day)'],['c@acme.test','C','Three','Sales']]);
 ok(!r.scan.includes('placefn')&&r.groups.includes('Maintenance (Night)'),'a name with a parenthesis is left alone: '+JSON.stringify(r.groups));
 // 5. descriptions from file facts
 const H3=['Email','First name','Last name','Site','Team'];
 const rows3=[]; for(let i=0;i<5;i++) rows3.push(['d1_'+i+'@acme.test','N','D1'+i,'Depot 1','Ops']); for(let i=0;i<4;i++) rows3.push(['d2_'+i+'@acme.test','N','D2'+i,'Depot 2','Ops']); rows3.push(['d3@acme.test','N','D3','Depot 3','Ops']); rows3.push(['s1@acme.test','N','S1','Depot 1','Sales']); rows3.push(['s2@acme.test','N','S2','Depot 1','Sales']);
 r=await run(H3,rows3);
 ok(r.desc['Ops']==='10 people, mostly at Depot 1 and Depot 2.','a group description tells the size and where people are: '+r.desc['Ops']);
 ok(r.desc['Sales']==='2 people, all at Depot 1.','"all at" when everyone is on one site: '+r.desc['Sales']);
 // 6. Other roles: rare job titles next to classic ones
 const H4=['Email','First name','Last name','Job title'];
 const rows4=[]; for(let i=0;i<4;i++) rows4.push(['e'+i+'@acme.test','N','E'+i,'Maintenance Engineer']); for(let i=0;i<4;i++) rows4.push(['s'+i+'@acme.test','N','S'+i,'Shift Supervisor']);
 for(let i=0;i<32;i++) rows4.push(['o'+i+'@acme.test','N','O'+i,'Rare title '+i]);
 r=await run(H4,rows4);
 const oth=r.users['o3@acme.test'];
 ok(oth&&oth.g.includes('Other roles')&&r.groups.includes('Other roles')&&r.scan.includes('otherroles'),'rare titles share one "Other roles" group, with a File check line: '+JSON.stringify([oth&&oth.g,r.groups]));
 ok(r.desc['Other roles']&&/^32 people/.test(r.desc['Other roles']),'its description comes from the file: '+r.desc['Other roles']);
 await p.evaluate(()=>{ S.step=3; render(); document.querySelector('[data-act=toggleother]').click(); }); await p.waitForTimeout(150);
 ok(await p.evaluate(()=>!S.plan.groups.some(g=>g.name==='Other roles')&&S.otherOff&&!!document.querySelector('[data-act=toggleother]')),'the button removes the group, and stays so it can be made again');
 // 6b. a role mailbox used by one person: a check line, nothing changed
 r=await run(['Email','First name','Last name','Site'],[['info@acme.test','A','One','Depot 1'],['b@acme.test','B','Two','Depot 1'],['hse@acme.test','C','Three','Depot 2']]);
 ok(r.scan.includes('rolebox')&&Object.keys(r.users).length===3,'role mailboxes are listed in one File check line and every person is kept: '+JSON.stringify(r.scan));
 ok(!(await run(['Email','First name','Last name','Site'],[['a@acme.test','A','One','Depot 1']])).scan.includes('rolebox'),'no line when there is none');
 // 6c. two site columns holding the old and the new name of the same place: proposed, never changed alone
 { const OLD=[['Pottstown PA','Pottstown'],['Leeds Depot','Leeds'],['York Office','York'],['Bath Store','Bath'],['Hull Branch','Hull'],['Ely Plant','Ely']]; const rowsA=OLD.map((x,i)=>['u'+i+'@acme.test','U','N'+i,x[0],x[1]]);
   const h=['Email','First name','Last name','Old site','New site'];
   r=await run(h,rowsA); const stacked=r.users['u0@acme.test'].s[0];
   ok(r.scan.includes('altcols')&&stacked==='Pottstown PA > Pottstown','a File check line proposes it and the default is unchanged (two levels): '+stacked+' '+JSON.stringify(r.scan));
   await p.evaluate(()=>{ S.step=3; render(); }); await p.waitForTimeout(100);
   await p.evaluate(()=>document.querySelector('[data-act=altcols]').click()); await p.waitForTimeout(150);
   const one=await p.evaluate(()=>S.plan.users.find(u=>u.email==='u0@acme.test').sites[0]);
   ok(one==='Pottstown'&&await p.evaluate(()=>S.altOn===true&&!!document.querySelector('[data-act=altcols]')),'the button reads them as one level (the new name), and stays so it can be reversed: '+one);
   await p.evaluate(()=>{ S.altOn=false; });
   r=await run(['Email','First name','Last name','Region','Site'],[['a@acme.test','A','1','North','Leeds'],['b@acme.test','B','2','North','York'],['c@acme.test','C','3','South','Bath'],['d@acme.test','D','4','South','Hull'],['e@acme.test','E','5','South','Ely'],['f@acme.test','F','6','North','Hull']]);
   ok(!r.scan.includes('altcols'),'a real parent and child column is not proposed'); }
 // 7. no classic title at all: no "Other roles" (it would just be everyone)
 r=await run(H4,rows4.slice(8));
 ok(!r.groups.includes('Other roles'),'without any classic group there is no "Other roles": '+JSON.stringify(r.groups.slice(0,3)));
 ok(errs.length===0,'no page errors '+errs.join(' | '));
 await b.close(); console.log(fails?fails+' FAILED':'ALL PASSED'); process.exit(fails?1:0);
})();
