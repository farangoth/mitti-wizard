// Browser test: the demo shows one assignment story per feature, chosen by the user. node test/page-stories.e2e.cjs
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path');
const DIR=fs.mkdtempSync(path.join(require('os').tmpdir(),'page-'));
fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"></head><body>'+fs.readFileSync(path.resolve(__dirname,'../docs/mitti-onboarding-wizard.html'),'utf8').replace(/^[\s\S]*?<body[^>]*>/i,'').replace(/<\/body>[\s\S]*$/i,'')+'</body></html>');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
(async()=>{
 const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1200,height:1000}})).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(500);
 const r=await p.evaluate(()=>{ const H=['Email','First name','Last name','Site','Team'];
   S.account=null; S.api.connected=false; S.ctx.ledger=[]; S.ctx.summary={useCases:['Inspections with templates and training courses for the bakers']}; S.demoStories=null;
   S.sheets=[{file:'a.csv',name:'S',headers:H,rows:[['a@x.example','Ann','One','Leeds','Bakers'],['b@x.example','Bob','Two','Leeds','Bakers'],['c@x.example','Cy','Three','York','Cafe']]}]; S.mapping=profileSheets(); buildPlan();
   const first=storiesCard(); S.demoStories=['action']; const only=storiesCard(); S.demoStories=[]; const none=storiesCard();
   return {first,only,none,why:accessExample()}; });
 ok(/Advanced template access/.test(r.first)&&/Assign this course to/.test(r.first)&&!/Please replace napkin/.test(r.first),'default: the features named in the calls (templates, training) are shown');
 ok(/Please replace napkin/.test(r.only)&&!/Advanced template access/.test(r.only),'the user choice replaces the default');
 ok(/Pick the features/.test(r.none),'with nothing chosen the card asks to pick');
 ok(/Bakers/.test(r.first)&&/Leeds/.test(r.first),'examples use the plan\'s own site and group names');
 ok(/How your sites and groups are used/.test(r.why),'the card follows "Why this structure"');
 await p.evaluate(()=>{ S.demoStories=['issue']; const d=document.createElement('div'); d.id='tmp'; document.body.appendChild(d); d.innerHTML=storiesCard(); });
 await p.click('#tmp [data-id="template"]'); const on=await p.evaluate(()=>S.demoStories.slice());
 ok(on.includes('template')&&on.includes('issue'),'clicking a feature adds it: '+JSON.stringify(on));
 const pn=await p.evaluate(()=>{ const h=demoView(); const bg=(c)=>{ const d=document.createElement('div'); d.className='demo'; d.innerHTML='<div class="card '+c+'"></div>'; document.body.appendChild(d); const v=getComputedStyle(d.firstChild).backgroundColor; d.remove(); return v; }; return {h,s:bg('pane-sites'),g:bg('pane-groups'),r:bg('pane-roles')}; });
 ok(/pane-sites/.test(pn.h)&&/pane-groups/.test(pn.h)&&/pane-roles/.test(pn.h)&&new Set([pn.s,pn.g,pn.r]).size===3,'demo: Sites, Groups and Roles each have their own pane colour: '+[pn.s,pn.g,pn.r].join(' | '));
 ok(errs.length===0,'no page errors'+(errs.length?': '+errs[0]:''));
 console.log(fails?('\n'+fails+' FAILED'):'\nALL PASSED'); await b.close(); process.exit(fails?1:0);
})();
