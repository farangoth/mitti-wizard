// Browser test of the wizard's token bridge with a stubbed window.claude. Needs Playwright: node test/page-bridge.e2e.cjs
const {chromium}=require('playwright'); const fs=require('fs'); const cp=require('child_process'); const crypto=require('crypto'); const path=require('path');
const DIR=fs.mkdtempSync(path.join(require('os').tmpdir(),'page-'));
fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve(process.env.PAGE_SRC||'docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
const TOKEN='scapi_'+'T'.repeat(48)+'-sandbox-test'; let fails=0;
const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const STUB=`(()=>{ const store=new Map(window.__seed||[]); const subs=new Map(); const comments=[]; window.__store=store; window.__comments=comments;
 const notify=(p)=>{ (subs.get(p)||[]).forEach(f=>f()); };
 const snapOf=(p)=>({id:p.split('/').pop(),exists:store.has(p),data:()=>store.has(p)?JSON.parse(JSON.stringify(store.get(p))):undefined,metadata:{fromCache:false,hasPendingWrites:false}});
 const doc=(p)=>({id:p.split('/').pop(),path:p,get:async()=>snapOf(p),set:async(d)=>{store.set(p,JSON.parse(JSON.stringify(d)));notify(p);},delete:async()=>{store.delete(p);notify(p);},onSnapshot:(next)=>{const f=()=>next(snapOf(p)); if(!subs.has(p)) subs.set(p,[]); subs.get(p).push(f); setTimeout(f,0); return ()=>{};}});
 const collection=(c)=>({get:async()=>({docs:[...store.keys()].filter(k=>k.startsWith(c+'/')).map(snapOf)})});
 window.__put=(p,d)=>{store.set(p,d);notify(p);};
 window.claude={use:async(n)=>n==='db'?{doc,collection}:n==='comments'?{canSendToClaude:async()=>window.__can||'available',anchorFor:async(el)=>{ if(!(el instanceof Element)||!el.isConnected) throw {code:'invalid',message:'anchorFor takes an Element in the document'}; return {path:'x',x:0,y:0}; },sendToClaude:async(t)=>{comments.push(t.text);return {threadId:'t',commentId:'c'};}}:null};})();`;
(async()=>{
 const b=await chromium.launch(); const ctx=await b.newContext({viewport:{width:1200,height:1000}});
 const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.addInitScript('window.__seed=[["handoff/secret",{token:"leftover-token-from-earlier",hint:"rlier"}]];'+STUB);
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(700);
 await p.evaluate(()=>{ const r0=window.render; window.render=function(){ r0(); document.querySelectorAll('details[id^=hopane]').forEach(d=>d.open=true); }; });
 const bypass=async()=>{ await p.evaluate(()=>{ HAND.whoReq='rx'; window.__put('handoff/whoami',{reqId:'rx',ok:true,orgName:'x'}); render(); }); await p.waitForTimeout(300); await p.evaluate(()=>{ S.ho.ack=curPlanSha(); render(); }); await p.waitForTimeout(100); };
 const store=()=>p.evaluate(()=>Object.fromEntries([...window.__store].map(([k,v])=>[k,v])));
 ok(!('handoff/secret' in await store()),'a token left from an earlier visit is deleted when the page opens');
 await p.evaluate(()=>{S.step=1;render();}); let t=await p.evaluate(()=>document.body.innerText);
 ok(/Sync with a Mitti API token/.test(t)&&!/Alternative: sync with the token runner/.test(t)&&!/Fallback: import web-app exports/.test(t),'Account step: only the Claude route is visible; other methods are hidden by default');
 ok(await p.evaluate(()=>{const d=document.querySelector('details.sec');return !!d&&!d.open&&/Other ways to sync/.test(d.textContent);}),'... inside one collapsed "Other ways to sync"');
 ok(/default/.test(t),'marked default');
 ok(/Mitti API token/.test(t)&&/help\.mitti\.com\/005096/.test(t)&&/help\.mitti\.com\/000007/.test(t),'the token field says where to create the token');
 ok(await p.evaluate(()=>{ const c=document.querySelector('.card.ask'); return !!c&&getComputedStyle(c).backgroundColor!==getComputedStyle(document.body).backgroundColor&&/Needs your input/.test(c.textContent); }),'the pane waiting for the token has its own background and says it needs input');
 // --- read the account
 await p.fill('#htok',TOKEN); await p.click('[data-act=savetok]'); await p.waitForTimeout(500);
 let st=await store(); let cm=await p.evaluate(()=>window.__comments);
 ok(!/anchorFor takes an Element/.test(await p.evaluate(()=>document.body.innerText)),'no "anchorFor takes an Element" error (anchor taken before the page re-renders)');
 ok(st['handoff/secret']&&st['handoff/secret'].token===TOKEN&&st['handoff/secret'].hint===TOKEN.slice(-4),'token saved in handoff/secret with a 4-character hint');
 ok(cm.length===1&&/READ the existing account/.test(cm[0])&&cm[0].includes(TOKEN.slice(-4)),'a read request was sent to Claude');
 ok(!cm.join('\n').includes(TOKEN),'the comment to Claude does not contain the token');
 // elapsed timer while Claude has not answered
 { const c1=await p.evaluate(()=>{ const e=document.getElementById('waitclock'); return e&&e.textContent; }); await p.waitForTimeout(1300); const c2=await p.evaluate(()=>{ const e=document.getElementById('waitclock'); return e&&e.textContent; });
   ok(/^0:0\d$/.test(c1||'')&&c1!==c2,'the page shows an elapsed timer while waiting for Claude: '+c1+' -> '+c2);
   ok(await p.evaluate(()=>{ const h=document.getElementById('waithint'); return !!h&&h.hidden; }),'no hint in the first minute'); }
 ok(await p.evaluate(()=>document.querySelector('#htok')===null||document.querySelector('#htok').value===''),'the token field is cleared / replaced after saving');
 // --- Claude answers: chunks first, snap-meta last
 const reqId=st['handoff/request'].reqId;
 await p.evaluate(([r])=>{ window.__put('handoff/snap-sites-0',{i:0,sites:[{id:'s1',name:'USA',description:'',parentId:'',ancestors:[],members:0,path:['USA'],label:'state'},{id:'s2',name:'Texas',description:'',parentId:'s1',ancestors:['USA'],members:0,path:['USA','Texas'],label:'area'}]});
   window.__put('handoff/snap-users-0',{i:0,users:[{id:'u1',email:'a@example.com',username:'a@example.com',first:'A',last:'B',seat:'SUBSCRIPTION_SEAT_TYPE_LITE',status:'USER_ACTIVE_STATUS_ACTIVE'}]});
   window.__put('handoff/snap-meta',{reqId:r,at:'2026-11-30T21:00:00Z',orgId:'org-1',host:'https://api.mitti.com',typeIds:{site:'t1',group:'t2'},rootLabels:['country'],groups:[{id:'g1',name:'Quality',description:''}],permissionSets:[{id:'p1',name:'Guest',seats:['SUBSCRIPTION_SEAT_TYPE_LITE'],defaultFor:[],emailless:true}],counts:{sites:2,groups:1,users:1,permissionSets:1},siteChunks:1,userChunks:1}); },[reqId]);
 await p.waitForTimeout(600);
 const acct=await p.evaluate(()=>({n:S.account&&S.account.sites.length,u:S.account&&S.account.users.length,src:S.account&&S.account.source,tid:S.account&&S.account.typeIds,mode:S.mode}));
 ok(acct.n===2&&acct.u===1&&acct.src==='bridge'&&acct.tid.site==='t1','snapshot assembled from chunks into S.account (typeIds kept)');
 ok(!('handoff/secret' in await store()),'token forgotten automatically once the account is read');
 // --- the small sample (works without SheetJS) builds the intended plan
 await p.evaluate(()=>{S.step=2;render();}); await p.click('[data-act=sample]'); await p.waitForTimeout(300);
 const sm=await p.evaluate(()=>({u:S.plan.users.length,seat:S.plan.users[0].seat,root:S.rootLabel,ps:S.psBySeat['SUBSCRIPTION_SEAT_TYPE_LITE'],top:S.plan.sites.map(x=>x.name),g:S.plan.groups.map(x=>x.name)}));
 ok(sm.u===2&&/LITE$/.test(sm.seat)&&sm.top.join()==='Spain'&&sm.g.join()==='Field Technicians','small sample loads: 2 people, Spain > Madrid, one group, Lite seats');
 const lv=await p.evaluate(()=>JSON.parse(planJson('')).sites.map(x=>x.metaLabel+':'+x.level).join(','));
 ok(sm.ps==='p1'&&lv==='area:4,location:5','sample preselects the Guest permission set for Lite, and its 2 levels are filled from the bottom up (Area, then Site): '+lv);
 // --- hand-off
 await p.evaluate(()=>{ S.structureOnly=false; S.plan={sites:[{name:'Germany',description:'',status:'new',children:[{name:'Hamburg',description:'',status:'new',children:[]}]}],groups:[{id:'g',name:'Maintenance',description:'x',status:'new'}],roles:[],users:[{email:'x@example.com',first:'X',last:'Y',seat:'SUBSCRIPTION_SEAT_TYPE_LITE',timezone:'Europe/Berlin',groups:['Maintenance'],sites:['Germany > Hamburg'],roles:[],existing:false,emailless:false}]}; S.step=6; render(); });
 await p.waitForTimeout(300); t=await p.evaluate(()=>document.body.innerText);
 ok(/Apply with Claude/.test(t)&&!/Alternative: apply with the runner/.test(t)&&!/1\. Sites/.test(t),'Hand-off step: only the Claude route is visible; terminal runner and CSV files are hidden by default');
 ok(await p.evaluate(()=>{const d=document.querySelector('details.sec');return !!d&&!d.open&&/Other ways to hand off/.test(d.textContent);}),'... inside one collapsed "Other ways to hand off"');
 ok(await p.evaluate(()=>!!document.querySelector('#htok')),'token field is back (it was forgotten)');
 ok(await p.evaluate(()=>document.querySelector('[data-act=approve]')===null),'Apply is not even shown before a dry run exists');
 await bypass(); await p.fill('#htok',TOKEN); await p.click('[data-act=checkplan]'); await p.waitForTimeout(700);
 st=await store(); cm=await p.evaluate(()=>window.__comments);
 const planText=Object.keys(st).filter(k=>/^handoff\/plan-\d+$/.test(k)).sort().map(k=>st[k].text).join('');
 const meta=st['handoff/plan-meta'];
 ok(meta&&crypto.createHash('sha256').update(planText,'utf8').digest('hex')===meta.sha256,'saved plan chunks hash to plan-meta.sha256 (byte-exact)');
 ok(JSON.parse(planText).schema==='mitti-onboarding-plan/1'&&JSON.parse(planText).users[0].username==='x@example.com','saved plan is a valid mitti-plan.json');
 ok(cm.length===2&&/DRY RUN/.test(cm[1])&&!cm.join('\n').includes(TOKEN),'dry-run request sent, still no token in any comment');
 ok(st['handoff/secret']&&st['handoff/secret'].token===TOKEN,'token saved again for the check');
 // --- Claude writes the dry-run result
 await p.evaluate(([sha,r])=>window.__put('handoff/plan-result',{reqId:r,resultId:'R1abc',planSha:sha,at:new Date().toISOString(),ok:true,problems:[],warnings:['note one'],errors:[],counts:{sites:{plan:2,exists:0,create:2},groups:{plan:1,exists:0,create:1},users:{plan:1,exists:0,create:1}},fullSeatNew:0,extraSeats:2,seatFlags:2,host:'https://api.mitti.com',org:'org-1',stages:['sites','groups','users','roles'],emailSends:false}),[meta.sha256,meta.reqId]);
 await p.waitForTimeout(500); t=await p.evaluate(()=>document.body.innerText);
 ok(/2\s*sites to create/.test(t)&&/2\s*extra paid seats/.test(t),'dry-run result shown with counts and extra paid seats');
 const btn=await p.evaluate(()=>{const e=document.querySelector('[data-act=approve]');return e?{dis:e.disabled,txt:e.textContent}:null;});
 ok(btn&&!btn.dis&&/accept 2 extra paid seats/.test(btn.txt),'Apply enabled, and its label states the seats accepted');
 // --- press Apply
 await p.click('[data-act=approve]'); await p.waitForTimeout(600);
 st=await store(); cm=await p.evaluate(()=>window.__comments);
 ok(st['handoff/approve']&&st['handoff/approve'].resultId==='R1abc'&&st['handoff/approve'].pageSha===meta.sha256&&st['handoff/approve'].ackSeats===2,'approve doc records resultId, plan sha and accepted seats');
 ok(/APPROVED/.test(cm[2])&&/check-approval/.test(cm[2])&&!cm.join('\n').includes(TOKEN),'apply request sent; no token in comments');
 // --- the real bridge gate accepts exactly this
 const tmp=fs.mkdtempSync(path.join(require('os').tmpdir(),'e2e-')); const w=(n,o)=>{fs.writeFileSync(path.join(tmp,n),JSON.stringify(o));return path.join(tmp,n);};
 const wp=(n,s)=>{ const f=path.join(tmp,n); fs.writeFileSync(f,Object.keys(s).filter(k=>/^handoff\/plan-\d+$/.test(k)).sort().map(k=>s[k].text).join('')); return f; }; // the exact plan text the page saved
 const gate=(ap)=>cp.spawnSync('node',[path.resolve('bridge.mjs'),'check-approval','--approve',w('a.json',ap),'--result',w('r.json',st['handoff/plan-result']),'--plan-meta',w('m.json',st['handoff/plan-meta']),'--plan',wp('p.json',st)],{encoding:'utf8'});
 const g=gate(st['handoff/approve']); ok(g.status===0&&/ACK_SEATS=2/.test(g.stdout),'bridge.mjs check-approval accepts the page\'s approval: '+(g.stdout||g.stderr).trim());
 ok(gate({...st['handoff/approve'],ackSeats:0}).status===3,'... and rejects an approval with different seats');
 // --- apply result
 await p.evaluate(()=>window.__put('handoff/apply-result',{resultId:'R1abc',at:'x',ok:true,created:{sites:2,groups:1,users:1},updated:{users:0},roleAssignments:0,errors:[],skipped:[]}));
 await p.waitForTimeout(400); t=await p.evaluate(()=>document.body.innerText);
 ok(/Done\./.test(t)&&/Created 2 sites, 1 groups, 1 users/.test(t),'apply result shown');
 // --- plan edited after the check => stale, Apply disabled
 await p.evaluate(()=>{ S.plan.groups[0].name='Maintenance 2'; render(); }); await p.waitForTimeout(500);
 t=await p.evaluate(()=>document.body.innerText);
 ok(/plan or the scope changed after this check/i.test(t),'editing the plan marks the dry run stale');
 await p.evaluate(()=>window.__put('handoff/apply-result',{resultId:'other'}));
 ok(await p.evaluate(()=>{const e=document.querySelector('[data-act=approve]');return !e||e.disabled;}),'Apply is disabled for a stale result');
 // --- forget buttons
 await p.evaluate(()=>{S.step=1;render();}); await p.waitForTimeout(200);
 await p.evaluate(()=>window.__put('handoff/secret',{token:'abc',hint:'abc'})); await p.waitForTimeout(200);
 await p.click('[data-act=forgettok]'); await p.waitForTimeout(400);
 ok(!('handoff/secret' in await store()),'Forget the token deletes handoff/secret');
 // --- R1/R2: no Claude session listening. The token field still works: the request is saved and waits, then goes out when a session appears
 await p.evaluate(()=>{ window.__can='no_session'; HAND.can='available'; S.step=1; render(); }); await p.fill('#htok',TOKEN);
 await p.evaluate(()=>{ window.__comments.length=0; });
 await p.click('[data-act=savetok]'); await p.waitForTimeout(500); st=await store(); cm=await p.evaluate(()=>window.__comments.slice());
 ok('handoff/secret' in st&&st['handoff/secret'].token===TOKEN,'R2: with no session listening, the token is still saved (the button is not blocked)');
 { const ex=Date.parse(st['handoff/secret'].expiresAt)-Date.now(); ok(ex>29*60000&&ex<=30*60000,'R5: the saved token carries a 30-minute expiry: '+Math.round(ex/60000)+' min'); }
 ok(st['handoff/request']&&st['handoff/request'].kind==='read'&&st['handoff/request'].queued===true,'R2/R3: the request document says queued: true');
 ok(cm.length===0,'R2: no comment is sent while no session listens');
 t=await p.evaluate(()=>document.body.innerText); ok(/Claude session: not listening/.test(t)&&/Waiting for a Claude session to open/.test(t)&&/waiting/i.test(t),'R1/R2: the page shows the session status and that the request is waiting');
 const queuedReq=st['handoff/request'].reqId;
 await p.evaluate(()=>{ window.__can='available'; });
 await p.click('[data-act=cancheck]'); await p.waitForTimeout(600); cm=await p.evaluate(()=>window.__comments.slice()); st=await store();
 ok(cm.length===1&&cm[0].includes(queuedReq)&&/READ the existing account/.test(cm[0])&&!cm[0].includes(TOKEN),'R1: when a session appears, the waiting request is sent by itself (without the token)');
 ok(await p.evaluate(()=>HAND.queued===null)&&/Claude session: connected/.test(await p.evaluate(()=>document.body.innerText)),'R1: the status turns to connected and the queue is empty');
 // R1: the answer is not stale: a session that closes is noticed without reloading the page
 await p.evaluate(()=>{ window.__can='no_session'; }); await p.evaluate(()=>refreshCan()); await p.waitForTimeout(200);
 ok(await p.evaluate(()=>HAND.can==='no_session'),'R1: the page asks again and sees the session go away');
 // R4: the other routes open by themselves after 30 seconds without a session
 await p.evaluate(()=>{ HAND.queued=null; HAND.noSince=Date.now()-5000; HAND.fb=false; render(); });
 ok(await p.evaluate(()=>{ const d=document.querySelector('details.sec'); return !!d&&!d.open; }),'R4: the other routes stay closed in the first seconds');
 await p.evaluate(()=>{ HAND.noSince=Date.now()-31000; return refreshCan(); }); await p.waitForTimeout(200);
 ok(await p.evaluate(()=>{ const d=document.querySelector('details.sec'); return !!d&&d.open; }),'R4: after 30 s without a session the other routes open by themselves');
 // R5: an expired token is removed
 await p.evaluate(()=>{ window.__put('handoff/secret',{token:'x'.repeat(40),hint:'xxxx',savedAt:'2026-01-01T00:00:00Z',expiresAt:new Date(Date.now()-1000).toISOString()}); }); await p.waitForTimeout(300);
 await p.evaluate(()=>expireToken()); await p.waitForTimeout(300);
 ok(!('handoff/secret' in await store()),'R5: an expired token is deleted from the page database');
 t=await p.evaluate(()=>document.body.innerText); ok(/expired after 30 minutes/.test(t),'R5: the page says it expired');
 ok(errs.length===0,'no page errors'+(errs.length?': '+errs.join(' | '):''));
 // --- scope switch: sites and groups only (the small sample test)
 await p.evaluate(()=>{ window.__can='available'; HAND.can='available'; S.step=2; render(); }); await p.click('[data-act=sample]'); await p.waitForTimeout(300);
 await p.evaluate(()=>{ S.step=6; render(); }); await p.waitForTimeout(300);
 await bypass();
 ok(await p.evaluate(()=>document.querySelector('#structonly')&&document.querySelector('#structonly').checked),'the sample starts with the sites-and-groups-only switch on');
 await bypass(); await p.fill('#htok',TOKEN); await p.click('[data-act=checkplan]'); await p.waitForTimeout(700);
 st=await store(); cm=await p.evaluate(()=>window.__comments); const meta2=st['handoff/plan-meta'];
 ok(meta2.stages==='sites,groups'&&/sites and groups only/.test(cm[cm.length-1])&&/--stages sites,groups/.test(cm[cm.length-1]),'plan-meta and the comment carry the scope (sites,groups)');
 await p.evaluate(([sha,r])=>window.__put('handoff/plan-result',{reqId:r,resultId:'R2xyz',planSha:sha,at:new Date().toISOString(),ok:true,problems:[],warnings:[],errors:[],counts:{sites:{plan:2,exists:0,create:2},groups:{plan:1,exists:0,create:1},users:{plan:2,exists:0,create:2}},fullSeatNew:0,extraSeats:0,seatFlags:0,host:'https://api.mitti.com',org:'org-1',stages:['sites','groups']}),[meta2.sha256,meta2.reqId]);
 await p.waitForTimeout(400); t=await p.evaluate(()=>document.body.innerText);
 ok(/users: not in this run/.test(t)&&/2\s*sites to create/.test(t),'the result shows that users are not in this run');
 ok(await p.evaluate(()=>{const e=document.querySelector('[data-act=approve]');return e&&!e.disabled&&/^Apply to Mitti$/.test(e.textContent.trim());}),'Apply is enabled with no seat wording (zero seats)');
 await p.click('[data-act=approve]'); await p.waitForTimeout(500); st=await store();
 ok(st['handoff/approve'].stages==='sites,groups'&&st['handoff/approve'].ackSeats===0,'approval records the scope and zero seats');
 const w2=(n,o)=>{fs.writeFileSync(path.join(tmp,n),JSON.stringify(o));return path.join(tmp,n);};
 const gate2=(ap)=>cp.spawnSync('node',[path.resolve('bridge.mjs'),'check-approval','--approve',w2('a2.json',ap),'--result',w2('r2.json',st['handoff/plan-result']),'--plan-meta',w2('m2.json',st['handoff/plan-meta']),'--plan',wp('p2.json',st)],{encoding:'utf8'});
 ok(gate2(st['handoff/approve']).status===0,'bridge check-approval accepts the sites-and-groups-only approval');
 ok(gate2({...st['handoff/approve'],stages:'sites,groups,users,roles'}).status===3,'... and rejects an approval that widens the scope to users');
 await p.evaluate(()=>{ HAND.approve=null; render(); }); await p.click('#structonly'); await p.waitForTimeout(300);
 ok(await p.evaluate(()=>{const e=document.querySelector('[data-act=approve]');return !e||e.disabled;}),'turning the switch off makes the old dry run stale: Apply is disabled');
 // --- a view without the database
 const q=await ctx.newPage(); const e2=[]; q.on('pageerror',e=>e2.push(e.message)); await q.goto('file://'+DIR+'/page.html'); await q.waitForTimeout(600);
 await q.evaluate(()=>{S.step=1;render();}); const t2=await q.evaluate(()=>document.body.innerText);
 ok(/needs the artifact.s database/.test(t2)&&/Alternative: sync with the token runner/.test(t2)&&e2.length===0,'without the database: clear message, the other methods are open instead, no errors');
 console.log(fails?('\n'+fails+' FAILED'):'\nALL PASSED'); await b.close(); process.exit(fails?1:0);
})();
