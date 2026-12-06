// Browser tests: green pane rule, send failure retry, all-sites people, demo legends and role numbers, Infer waiting. Needs Playwright.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'ba-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve(process.env.PAGE_SRC||'docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
const STUB=`(()=>{ const store=new Map(); const subs=new Map(); const comments=[]; window.__store=store; window.__comments=comments; window.__fail=false;
 const notify=(p)=>{ (subs.get(p)||[]).forEach(f=>f()); };
 const snapOf=(p)=>({id:p.split('/').pop(),exists:store.has(p),data:()=>store.has(p)?JSON.parse(JSON.stringify(store.get(p))):undefined});
 const doc=(p)=>({set:async(d)=>{store.set(p,JSON.parse(JSON.stringify(d)));notify(p);},delete:async()=>{store.delete(p);notify(p);},get:async()=>snapOf(p),onSnapshot:(next)=>{const f=()=>next(snapOf(p)); if(!subs.has(p)) subs.set(p,[]); subs.get(p).push(f); setTimeout(f,0); return ()=>{};}});
 window.claude={use:async(n)=>n==='db'?{doc,collection:()=>({get:async()=>({docs:[]})})}:n==='comments'?{canSendToClaude:async()=>'available',anchorFor:async()=>({path:'x'}),sendToClaude:async(t)=>{ if(window.__fail) throw {code:'claude_unavailable'}; comments.push(t.text); return {};}}:null};})();`;
(async()=>{
 const b=await chromium.launch(); const ctx=await b.newContext({viewport:{width:1200,height:1000}}); const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.addInitScript(STUB); await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(700);
 const cls=()=>p.evaluate(()=>document.querySelector('#reqcard').className);
 // 1. green only after Gather worked
 await p.evaluate(()=>{ S.ctx.sel={id:'a1',ac:'AC-1',team:'Acme',account:'a',owner:'o',status:'Working'}; render(); });
 ok(!/done/.test(await cls())&&/Needs your input: press Gather context/.test(await p.evaluate(()=>document.querySelector('#reqcard').innerText)),'a request picked but not gathered stays in the waiting colour');
 await p.evaluate(()=>{ S.busy='ctx'; S.ctx.status=[{name:'Salesforce',ok:true,note:''}]; render(); }); ok(!/done/.test(await cls()),'still waiting while Gather is running');
 await p.evaluate(()=>{ S.busy=''; render(); }); ok(/done/.test(await cls()),'green once Gather ran and Salesforce answered');
 await p.evaluate(()=>{ S.ctx.status=[{name:'Salesforce',ok:false,note:'no access'}]; render(); }); ok(!/done/.test(await cls()),'a failed Salesforce read is not green');
 // 2. the chip said connected but the send fails: request stays saved, queued, retried
 await p.evaluate(()=>{ S.step=1; render(); }); await p.evaluate(()=>{ window.__fail=true; });
 await p.fill('#htok','scapi_'+'T'.repeat(48)); await p.click('[data-act=savetok]'); await p.waitForTimeout(500);
 let st=await p.evaluate(()=>Object.fromEntries([...window.__store]));
 ok(st['handoff/secret']&&st['handoff/request']&&st['handoff/request'].queued===true,'send failed: token and request stay saved, request marked queued');
 ok(await p.evaluate(()=>HAND.can==='unreachable'&&/send failed/.test(document.body.innerText)),'the chip says the send failed instead of "connected"');
 ok(await p.evaluate(()=>/could not be reached just now/.test(document.body.innerText)&&!/Open the Claude Code session/.test(document.body.innerText)),'no dead-end message: it says it will retry by itself');
 await p.evaluate(()=>{ window.__fail=false; }); await p.evaluate(()=>refreshCan()); await p.waitForTimeout(500);
 ok(await p.evaluate(()=>window.__comments.length===1&&!HAND.queued),'when Claude answers again the saved request is sent without redoing anything');
 // 4. all-sites people go on the top site being created and are flagged
 await p.evaluate(()=>{ S.step=0; S.plan={sites:[{name:'Acme',description:'',status:'new',wrapper:true,children:[{name:'Leeds',description:'',status:'new',children:[]}]}],groups:[],roles:[],users:[{email:'a@x.test',first:'A',last:'B',seat:'SUBSCRIPTION_SEAT_TYPE_LITE',groups:[],sites:['Acme'],roles:['Admin'],allSites:true,existing:false},{email:'b@x.test',first:'C',last:'D',seat:'SUBSCRIPTION_SEAT_TYPE_PREMIUM',groups:[],sites:['Acme > Leeds'],roles:['Admin'],existing:false}]}; S.step=4; S.tab='people'; S.cleanOk=true; render(); });
 ok(await p.evaluate(()=>{ const t=document.querySelector('.tbl').innerText; return /all sites/.test(t); }),'People list flags the all-sites person');
 // 8/9. demo legends and role numbers
 await p.evaluate(()=>{ S.plan.roles=[{id:'r1',name:'Admin',description:'Runs the account',permissions:[],src:'file'}]; S.step=5; S.demo=true; render(); });
 const dm=await p.evaluate(()=>document.querySelector('.demo').innerText);
 ok(/2 sites on 2 levels/.test(dm),'demo Sites legend: count and levels'); ok(/Admin\s*(New|Exists[^0-9]*)?\s*2 people/.test(dm.replace(/\n/g,' '))&&/1 × Lite seat/.test(dm)&&/1 × Full seat/.test(dm),'demo Roles: people and seats attached to each role');
 ok(!/Access flows down the tree/.test(dm),'no long narrative');
 // 11. Infer waits for input
 await p.evaluate(()=>{ S.demo=false; S.sheets=[{file:'f.csv',name:'Users',headers:['Email','Site'],rows:[['a@x.test','Leeds'],['b@x.test','Hull']]}]; S.mapping=profileSheets(); buildPlan(); S.cleanOk=true; S.inferred=false; S.step=3; render(); });
 ok(await p.evaluate(()=>/ask/.test(document.querySelector('[data-act=infer]').closest('.card').className)&&/infer the structure/.test(document.querySelector('[data-act=infer]').closest('.card').innerText)),'Infer card is in the waiting colour once the data is confirmed');
 await p.evaluate(()=>{ S.inferred=true; render(); }); ok(await p.evaluate(()=>!/ask/.test(document.querySelector('[data-act=infer]').closest('.card').className)),'back to normal once the structure was inferred');
 ok(errs.length===0,'no page errors'+(errs.length?': '+errs[0]:''));
 console.log(fails?('\n'+fails+' FAILED'):'\nALL PASSED'); await b.close(); process.exit(fails?1:0);
})();
