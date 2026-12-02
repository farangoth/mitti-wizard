// Browser tests: the Hand-off step in four panes (token, before the dry run, dry run, result). Needs Playwright.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'ho-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve(process.env.PAGE_SRC||'docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
const TOKEN='scapi_'+'T'.repeat(48)+'-sandbox-test';
const STUB=`(()=>{ const store=new Map(); const subs=new Map(); const comments=[]; window.__store=store; window.__comments=comments;
 const notify=(p)=>{ (subs.get(p)||[]).forEach(f=>f()); };
 const snapOf=(p)=>({id:p.split('/').pop(),exists:store.has(p),data:()=>store.has(p)?JSON.parse(JSON.stringify(store.get(p))):undefined});
 const doc=(p)=>({set:async(d)=>{store.set(p,JSON.parse(JSON.stringify(d)));notify(p);},delete:async()=>{store.delete(p);notify(p);},get:async()=>snapOf(p),onSnapshot:(next)=>{const f=()=>next(snapOf(p)); if(!subs.has(p)) subs.set(p,[]); subs.get(p).push(f); setTimeout(f,0); return ()=>{};}});
 window.__put=(p,d)=>{store.set(p,d);notify(p);};
 window.claude={use:async(n)=>n==='db'?{doc,collection:()=>({get:async()=>({docs:[...store.keys()].filter(k=>k.startsWith('handoff/')).map(k=>({id:k.split('/')[1]}))})})}:n==='comments'?{canSendToClaude:async()=>'available',anchorFor:async()=>({path:'x'}),sendToClaude:async(t)=>{comments.push(t.text);return {};}}:null};})();`;
(async()=>{
 const b=await chromium.launch(); const ctx=await b.newContext({viewport:{width:1200,height:1000}}); const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.addInitScript(STUB); await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(700);
 const store=()=>p.evaluate(()=>Object.fromEntries([...window.__store]));
 await p.evaluate(()=>{ S.structureOnly=false; S.sheets=[{file:'f.csv',name:'Users',headers:['Email','Site','Team'],rows:[['a@x.test','Leeds','Cooks']]}]; S.mapping=profileSheets(); buildPlan(); S.plan.roles=[{id:'r1',name:'Site Admin',description:'Runs a site',permissions:[],src:'file'}]; S.ctx.sel={id:'a',ac:'AC-1',team:'Acme Ltd',owner:'o',status:'Working'}; S.account={source:'bridge',orgName:'Acme Ltd',sites:[],groups:[],users:[],permissionSets:[],levelNames:{},typeIds:{}}; S.step=6; render(); });
 ok(await p.evaluate(()=>!!document.querySelector('#hopane-1')&&document.querySelector('#hopane-1').open&&!document.querySelector('#hopane-2')&&!document.querySelector('#hopane-3')&&!document.querySelector('#hopane-4')),'first the token pane only, open, in the waiting colour');
 // pane 1: check the token
 await p.fill('#htok',TOKEN); await p.click('[data-act=checktok]'); await p.waitForTimeout(500);
 let st=await store(), cm=await p.evaluate(()=>window.__comments);
 ok(st['handoff/secret']&&st['handoff/secret'].token===TOKEN&&st['handoff/request'].kind==='whoami','the token is saved and a whoami request is written');
 ok(cm.length===1&&/WHOAMI/.test(cm[0])&&!cm[0].includes(TOKEN),'one comment asks Claude to check the token, without the token in it');
 ok(await p.evaluate(()=>/Waiting for Claude/.test(document.body.innerText)&&!!document.querySelector('#waitclock')),'a timer runs while Claude checks');
 const reqId=st['handoff/request'].reqId;
 // answer: another organisation than the request and the account
 await p.evaluate((r)=>window.__put('handoff/whoami',{reqId:r,ok:true,orgName:'Other Corp'}),reqId); await p.waitForTimeout(300);
 ok(await p.evaluate(()=>/Reaches the organisation “Other Corp”/.test(document.body.innerText)&&/Onboarding request \(Acme Ltd\): differs/.test(document.body.innerText)&&/Account read in step 2 \(Acme Ltd\): differs/.test(document.body.innerText)&&!document.querySelector('#hopane-2')),'a different organisation is shown against the request and the account, and blocks the next pane');
 await p.check('#hoover'); await p.waitForTimeout(200);
 ok(await p.evaluate(()=>!!document.querySelector('#hopane-2')),'ticking "this is the right account" lets you continue');
 await p.evaluate((r)=>window.__put('handoff/whoami',{reqId:r,ok:true,orgName:'Acme Ltd'}),reqId); await p.evaluate(()=>{ S.ho.override=false; render(); }); await p.waitForTimeout(200);
 ok(await p.evaluate(()=>/Onboarding request \(Acme Ltd\): matches/.test(document.body.textContent)&&/Account read in step 2 \(Acme Ltd\): matches/.test(document.body.textContent)&&!document.querySelector('#hoover')&&!!document.querySelector('#hopane-2')&&!document.querySelector('#hopane-1').open),'the right organisation matches both, no tick needed, pane 1 folds');
 // pane 2
 ok(await p.evaluate(()=>/Roles to create/.test(document.querySelector('#hopane-2').innerText)&&/Site Admin/.test(document.querySelector('#hopane-2').innerText)&&!document.querySelector('#hpw')),'pane 2 lists the roles to create; no password box with nobody without email');
 ok(!await p.evaluate(()=>!!document.querySelector('#hopane-3')),'no dry run button before the confirmation');
 await p.click('[data-act=hoconfirm]'); await p.waitForTimeout(300);
 ok(await p.evaluate(()=>!!document.querySelector('#hopane-3')&&document.querySelector('#hopane-3').open&&!document.querySelector('#hopane-2').open),'one Confirm unlocks the dry run and folds pane 2');
 // pane 3: dry run with a timer
 await p.click('[data-act=checkplan]'); await p.waitForTimeout(600);
 cm=await p.evaluate(()=>window.__comments);
 ok(cm.length===2&&/DRY RUN/.test(cm[1]),'the dry run request is sent');
 ok(await p.evaluate(()=>/Claude is running the dry run/.test(document.querySelector('#hopane-3').innerText)&&!!document.querySelector('#hopane-3 #waitclock')),'a timer runs during the dry run');
 st=await store(); const pm=st['handoff/plan-meta'];
 await p.evaluate(([sha,r,stg])=>window.__put('handoff/plan-result',{reqId:r,resultId:'R1',planSha:sha,at:'2026-12-02T10:00:00Z',ok:true,problems:[],warnings:[],errors:[],counts:{sites:{plan:2,exists:0,create:2},groups:{plan:1,exists:0,create:1},users:{plan:1,exists:0,create:1}},fullSeatNew:0,extraSeats:0,host:'https://api.mitti.com',org:'o',stages:stg,fields:{create:2,exists:0,values:5,manual:[{name:'X'}]}}),[pm.sha256,st['handoff/request'].reqId,pm.stages]); await p.waitForTimeout(400);
 ok(await p.evaluate(()=>!!document.querySelector('#hopane-4')&&document.querySelector('#hopane-4').open&&!document.querySelector('#hopane-3').open&&!document.querySelector('#hopane-2').open),'the result opens in its own pane and the earlier panes fold');
 ok(await p.evaluate(()=>/User fields: 2 to create, 0 already exist, 5 values to set; 1 to create by hand/.test(document.querySelector('#hopane-4').innerText)),'the result says what happens to the custom fields');
 ok(await p.evaluate(()=>{ const a=document.querySelector('[data-act=approve]'); return !!a&&!a.disabled; }),'Apply is available once the dry run is clean');
 ok(errs.length===0,'no page errors'+(errs.length?': '+errs[0]:''));
 console.log(fails?('\n'+fails+' FAILED'):'\nALL PASSED'); await b.close(); process.exit(fails?1:0);
})();
