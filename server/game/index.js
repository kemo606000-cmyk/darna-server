'use strict';
const {randomInt,randomUUID}=require('node:crypto');
const {board,groups}=require('./map');
const cards=require('./cards');
const defaults={mode:"quick",seconds:60,cash:1200,rounds:12,disconnect:'auto',simple:false,court:true};
function check(ok,msg='الحركة دي مش متاحة دلوقتي'){ if(!ok) throw Error(msg); }
function num(x,max=1000000,min=0){return Number.isSafeInteger(x)&&x>=min&&x<=max;}
function settings(data={}){
 const s={...defaults};
 for(const k of Object.keys(s)) if(Object.hasOwn(data,k)) s[k]=data[k];
 check(['quick','open','rising'].includes(s.mode)&&num(s.seconds,180,15)&&num(s.cash,5000,400)&&num(s.rounds,30,4)&&
 ['auto','out'].includes(s.disconnect)&&typeof s.simple==='boolean'&&typeof s.court==='boolean','راجع إعدادات القعدة');
 return s;
}
function shuffle(list,rng){
 for(let i=list.length-1;i>0;i--){const j=rng(i+1);[list[i],list[j]]=[list[j],list[i]];}
 return list;
}
function create(players,opts={},rng=randomInt){
 const rules=settings(opts);
 check(players.length>=2&&players.length<=6);
 return {matchId:randomUUID(),rules,round:1,turn:0,phase:'roll',deadline:Date.now()+rules.seconds*1000,
 players:shuffle(players.map(({id,name,avatar,piece})=>({id,name,avatar,piece,cash:rules.cash,pos:0,
   passes:[],locked:0,out:false})),rng),assets:board.map(()=>({owner:null,level:0,pledged:false})),
 decks:Object.fromEntries(Object.entries(cards).map(([k,v])=>[k,shuffle(v.map((_,i)=>i),rng)])),
 revision:0,lastSerial:0,stock:{houses:32,hotels:12},queue:[],events:[],serial:0,dice:[],moves:[],rollId:0};
}
const current=g=>g.players[g.turn];
const live=g=>g.players.filter(p=>!p.out);
const owned=(g,p)=>board.filter(b=>g.assets[b.i].owner===p.id);
const family=(g,i)=>groups[board[i].group].map(j=>g.assets[j]);
const courtBoard=board.map(b=>b.type==='lock'?{...b,name:'المحكمة',type:'court'}:b);
const mapFor=g=>g.rules.court?courtBoard:board;
function log(g,text,kind='info',i=null){
 g.events.push({n:++g.serial,text,kind,i});
 if(g.events.length>60)g.events.shift();
}
// Keep the actual price of upgrades paid before v0.12. A former center maps
// to a hotel. Split its last payment across steps 4 and 5 to preserve equity.
function restore(g){
 if(!g)return;
 g.rules=settings({...g.rules,court:g.rules.court??false});
 if(g.stock.hotels===undefined){
  g.stock={houses:g.stock.houses,hotels:g.stock.centers};
  g.assets.forEach((a,i)=>{
   if(!a.level)return;
   a.history=Array(a.level).fill(Math.ceil(board[i].price/80)*20);
   if(a.level===4){a.level=5;const half=a.history.pop()/2;a.history.push(half,half);}
  });
 }
}
function sellValue(a,b,all=false){
 const payments=Array.from({length:a.level},(_,k)=>a.history?.[k]??b.costs[k]);
 return (all?payments.reduce((s,n)=>s+n,0):payments.at(-1)??0)/2;
}
function value(g,p){
 return p.cash+owned(g,p).reduce((v,b)=>{
   const a=g.assets[b.i];return v+b.price-(a.pledged?b.loan:0)+sellValue(a,b,true);
 },0);
}
const factor=g=>g.rules.mode==='rising'?1+Math.max(0,Math.ceil((g.round-20)/5)):1;
function rent(g,i){return factor(g)*baseRent(g,i);}
function baseRent(g,i){
 const b=board[i],a=g.assets[i];
 if(!a.owner||a.pledged)return 0;
 const count=family(g,i).filter(x=>x.owner===a.owner&&!x.pledged).length;
 if(b.type==='rail')return b.rates[count-1];
 if(b.type==='utility')return b.rates[count-1]*g.dice.reduce((x,y)=>x+y,0);
 return a.level?b.rates[a.level]:(count===groups[b.group].length?b.setRent:b.rates[0]);
}
function changeLevel(g,a,n){
 const houses=k=>k===5?0:k;
 g.stock.houses+=houses(a.level)-houses(n);
 g.stock.hotels+=Number(a.level===5)-Number(n===5);
 check(g.stock.houses>=0&&g.stock.hotels>=0,'المخزن فاضي');
 if(a.history&&n<a.level)a.history.length=Math.min(a.history.length,n);
 a.level=n;
}
function manage(g,p,i,op){
 check(num(i,39)&&g.assets[i].owner===p.id,'دي مش ملكك');
 const a=g.assets[i],b=board[i],set=family(g,i);
 if(op==='pledge'){
  check(!a.pledged&&set.every(x=>!x.level),'بيع التطوير الأول');
  a.pledged=true;p.cash+=b.loan;
 }else if(op==='release'){
  check(a.pledged&&p.cash>=b.release,'راجع الرهن والرصيد');
  a.pledged=false;p.cash-=b.release;
 }else{
  check(b.type==='land'&&set.every(x=>x.owner===p.id&&!x.pledged),'كمّل المجموعة وفك الرهن الأول');
  if(op==='build'){
   check(a.level<5,'ده أعلى تطوير');
   const cost=b.costs[a.level];
   check(p.cash>=cost&&set.every(x=>x.level>=a.level),'راجع الرصيد وابني بالتساوي');
   changeLevel(g,a,a.level+1);p.cash-=cost;
  }else{
   check(op==='sell'&&a.level>0&&set.every(x=>x.level<=a.level),'بيع من الأعلى الأول');
   const refund=sellValue(a,b);changeLevel(g,a,a.level-1);p.cash+=refund;
  }
 }
 log(g,p.name+' '+({build:'طوّر',sell:'باع تطوير',pledge:'رهن',release:'فك رهن'})[op]+' '+b.name+(['build','sell'].includes(op)?' • دلوقتي '+b.stages[a.level]:''),op,i);
}
function finish(g){
 const ranking=live(g).sort((a,b)=>value(g,b)-value(g,a)||b.cash-a.cash);
 g.phase='over';g.winner=ranking[0].id;g.deadline=null;g.offer=g.auction=null;
 log(g,'الكسبان '+ranking[0].name+'! قيمة أملاكه ورصيده '+value(g,ranking[0])+' ألف','win');
}
function giveBack(g,p){
 const [k,i]=p.passes.shift();g.decks[k].push(i);
}
function eliminate(g,p,to){
 for(const b of owned(g,p)){
  const a=g.assets[b.i];
  p.cash+=sellValue(a,b,true);changeLevel(g,a,0);
  a.owner=to?.id||null;
  if(!to){a.pledged=false;g.queue.push(b.i);}
 }
 if(to){to.cash+=p.cash;to.passes.push(...p.passes);p.passes=[];}
 else while(p.passes.length)giveBack(g,p);
 p.out=true;p.cash=0;log(g,p.name+' خرج من السباق');
 if(live(g).length===1)finish(g);
}
function pay(g,p,amount,to){
 // Sell entire developments together in forced liquidation, then borrow only as needed.
 if(p.cash<amount){
  for(const b of owned(g,p)){
   const a=g.assets[b.i];
   if(a.level){p.cash+=sellValue(a,b,true);changeLevel(g,a,0);log(g,'تصفية تطوير '+b.name);}
  }
  for(const b of owned(g,p)){
   if(p.cash>=amount)break;
   if(!g.assets[b.i].pledged)manage(g,p,b.i,'pledge');
  }
 }
 if(p.cash<amount){eliminate(g,p,to);return;}
 p.cash-=amount;if(to)to.cash+=amount;
 log(g,p.name+' دفع '+amount+' ألف لـ'+(to?.name||'لبنك'),'pay');
}
function lock(g,p){
 p.pos=10;p.locked=1;g.moves.push({id:p.id,pos:10,jump:true});log(g,p.name+' راح القسم');
}
function draw(g,p,k){
 const idx=g.decks[k].shift(),[op,n,text]=cards[k][idx];
 log(g,p.name+' • '+text,k);
 const event=g.events.at(-1);
 event.player=p.id;event.card=idx;
 if(op==='pass'){p.passes.push([k,idx]);return;}
 g.decks[k].push(idx);
 if(op==='go')return move(g,p,(n-p.pos+40)%40);
 if(op==='back')return move(g,p,-n);
 if(op==='near')return move(g,p,Math.min(...groups[n].map(i=>(i-p.pos+40)%40||40)));
 if(op==='lock')return lock(g,p);
 if(op==='all'){
  event.due=n*(live(g).length-1);
  for(const other of live(g))if(other!==p&&!p.out)pay(g,p,n,other);
 }else if(op==='fix'){
  const lots=owned(g,p).map(b=>g.assets[b.i].level);
  const levels=lots.reduce((sum,n)=>sum+(n<5?n:0),0),hotels=lots.filter(n=>n===5).length;
  event.due=n*(levels+5*hotels);
  event.text+=' عندك '+levels+' مستوى و'+hotels+' فندق، الإجمالي '+event.due+' ألف.';
  if(event.due)pay(g,p,event.due);
 }else if(n<0)pay(g,p,-n);
 else p.cash+=n;
}
function move(g,p,steps){
 if(p.pos+steps>=40){p.cash+=180;log(g,p.name+' قبض ١٨٠ ألف من البداية');}
 for(let i=0;i<Math.abs(steps);i++){
  p.pos=(p.pos+Math.sign(steps)+40)%40;g.moves.push({id:p.id,pos:p.pos});
 }
 const b=mapFor(g)[p.pos],a=g.assets[p.pos];
 log(g,p.name+' وصل '+b.name);
 if(b.type==='lock')lock(g,p);
 else if(cards[b.type])draw(g,p,b.type);
 else if(b.type==='tax')pay(g,p,b.price);
 else if(b.group>=0){
  if(!a.owner)g.phase='buy';
  else if(a.owner!==p.id&&!a.pledged)pay(g,p,rent(g,p.pos),g.players.find(x=>x.id===a.owner));
 }
}
function auction(g,i){
 g.phase='auction';g.auction={i,id:g.revision,bids:{}};
 log(g,'مزاد سرّي على '+board[i].name);
}
function resolve(g){
 const {i,bids}=g.auction;
 if(!live(g).every(p=>Object.hasOwn(bids,p.id)))return;
 const top=live(g).sort((a,b)=>bids[b.id]-bids[a.id])[0];
 const tied=live(g).filter(x=>bids[x.id]===bids[top.id]).length>1;
 if(bids[top.id]>0){
  top.cash-=bids[top.id];g.assets[i].owner=top.id;
  log(g,top.name+' كسب المزاد بـ'+bids[top.id]+' ألف على '+board[i].name+(tied?' • التعادل اتحسم بترتيب اللعب':''),'buy',i);
 }else log(g,'مزاد '+board[i].name+' خلص من غير بيع');
 g.auction=null;g.phase='end';
}
function next(g){
 const previous=factor(g);
 do{
  g.turn=(g.turn+1)%g.players.length;
  if(!g.turn&&++g.round>g.rules.rounds&&g.rules.mode==='quick'){g.round--;return finish(g);}
 }while(current(g).out);
 if(previous!==factor(g))log(g,'من الجولة دي كل الإيجارات ×'+factor(g)+' من قيمتها الأصلية');
 g.offered=false;g.phase='roll';log(g,'دور '+current(g).name);
}
function side(g,p,s){
 check(s&&num(s.cash,p.cash)&&num(s.passes,p.passes.length)&&Array.isArray(s.ids)&&s.ids.length<=28);
 const ids=[...new Set(s.ids)];
 check(ids.length===s.ids.length&&ids.every(i=>num(i,39)&&g.assets[i].owner===p.id&&
  family(g,i).every(x=>!x.level)),'راجع الأملاك، لازم تبيع التطوير الأول');
 return {ids,cash:s.cash,passes:s.passes};
}
function trade(g,p,q,o){
 const a=side(g,p,o.give),b=side(g,q,o.want);
 const pa=p.passes.splice(0,a.passes),pb=q.passes.splice(0,b.passes);
 p.passes.push(...pb);q.passes.push(...pa);
 p.cash+=b.cash-a.cash;q.cash+=a.cash-b.cash;
 for(const i of a.ids)g.assets[i].owner=q.id;
 for(const i of b.ids)g.assets[i].owner=p.id;
 log(g,p.name+' و'+q.name+' اتفقوا، والرهن بيفضل على الملك');
}
function act(state,id,d,rng=randomInt){
 const g=structuredClone(state),p=current(g),actor=live(g).find(x=>x.id===id);
 check(actor&&g.phase!=='over'&&d&&typeof d.op==='string');
 const op=d.op,old=g.phase;
 g.moves=[];
 g.revision++;g.lastSerial=state.serial;
 if(op==='quit'){
  eliminate(g,actor);
  if(g.phase==='trade'&&(p===actor||g.offer.to===id)){g.offer=null;g.phase='end';log(g,'التبادل اتلغى عشان طرف خرج');}
  if(g.phase==='auction'){delete g.auction.bids[id];resolve(g);}
  if(g.phase==='buy'&&p===actor&&!g.rules.simple)g.queue.unshift(p.pos);
 }else if(g.phase==='auction'){
  const a=g.auction;
  check(op==='bid'&&!Object.hasOwn(a.bids,id)&&num(d.amount,actor.cash),'اكتب عرض في حدود رصيدك مرة واحدة');
  a.bids[id]=d.amount;resolve(g);
 }else if(g.phase==='trade'){
  check(g.offer.to===id&&['accept','reject'].includes(op));
  if(op==='accept')trade(g,p,actor,g.offer);
  else log(g,actor.name+' رفض العرض');
  g.offer=null;g.phase='end';
 }else{
  check(p===actor,'استنى دورك');
  if(['build','sell','pledge','release'].includes(op)){
   check(['roll','end','buy'].includes(old));manage(g,p,d.i,op);
  }else if(op==='offer'){
   check(old==='end'&&!g.offered,'عرض واحد في الدور');g.offered=true;
   const q=live(g).find(x=>x.id===d.to&&x!==p);check(q);
   g.offer={to:q.id,give:side(g,p,d.give),want:side(g,q,d.want)};
   check([g.offer.give,g.offer.want].some(s=>s.cash||s.ids.length||s.passes));
   g.phase='trade';
  }else if(old==='roll'){
   if(op==='pass'||op==='fine'){
    check(p.locked);
    if(op==='pass'){check(p.passes.length);giveBack(g,p);}
    else{check(p.cash>=40);p.cash-=40;}
    p.locked=0;log(g,p.name+(op==='pass'?' استخدم تصريح خروج':' دفع غرامة الخروج ٤٠ ألف'));
   }else{
    check(op==='roll');g.dice=[rng(6)+1,rng(6)+1];g.rollId++;
    const [x,y]=g.dice;log(g,p.name+' رمى '+x+' و'+y,'roll');
    if(p.locked&&x!==y&&p.locked<3){log(g,'مفيش دبل • محاولة '+p.locked+' من ٣ في القسم');p.locked++;g.phase='end';}
    else{
     if(p.locked&&x!==y)pay(g,p,40);
     p.locked=0;
     if(!p.out){
      if(x===y){p.cash+=35;log(g,'دبل! مكافأة سوق ٣٥ ألف');}
      g.routes=[...new Set([x,y,x+y])].map(n=>({n,i:(p.pos+n)%40}));
      g.phase='route';
     }
    }
   }
  }else if(old==='route'){
   check(op==='move'&&g.routes.some(r=>r.n===d.n));g.phase='end';move(g,p,d.n);
  }else if(old==='buy'){
   const b=board[p.pos];check(op==='buy'||op==='skip');g.phase='end';
   if(op==='buy'){
    check(b.group>=0&&!g.assets[b.i].owner);
    check(p.cash>=b.price,'الرصيد مش مكفي');p.cash-=b.price;g.assets[p.pos].owner=p.id;
    log(g,p.name+' اشترى '+b.name,'buy',p.pos);
   }else if(!g.rules.simple)auction(g,p.pos);
  }else{check(old==='end'&&op==='end');next(g);}
 }
 if(g.phase!=='over'&&!g.auction){
  if(current(g).out&&g.queue.length===0){g.returnPhase=null;next(g);}
  if(g.queue.length&&['end','buy','roll','route'].includes(g.phase)){
   g.returnPhase=g.returnPhase||g.phase;auction(g,g.queue.shift());
  }else if(g.returnPhase&&old==='auction'){
   if(!p.out)g.phase=g.returnPhase;
   g.returnPhase=null;
  }
 }
 if(g.phase!=='over'&&(g.turn!==state.turn||g.phase==='auction'&&g.auction.i!==state.auction?.i||
   g.phase==='trade'&&old!=='trade'||['trade','auction'].includes(old)&&old!==g.phase))
  g.deadline=Date.now()+g.rules.seconds*1000;
 g.players.forEach((x,i)=>{x.previousCash=state.players[i].cash;x.change=x.cash-x.previousCash;});
 return g;
}
function automatic(g,absent=()=>true){
 const p=current(g);
 if(g.phase==='auction'){
  // Freeze the outstanding IDs. The last missing bid can close or replace this auction.
  const pending=live(g).filter(x=>absent(x.id)&&!Object.hasOwn(g.auction.bids,x.id));
  for(const x of pending)g=act(g,x.id,{op:'bid',amount:0});
  return g;
 }
 if(g.phase==='trade')return absent(g.offer.to)?act(g,g.offer.to,{op:'reject'}):g;
 if(!absent(p.id)||g.phase==='over')return g;
 return act(g,p.id,{op:({roll:'roll',buy:'skip',route:'move',end:'end'})[g.phase],n:g.routes?.at(-1).n});
}
function view(g,id){
 const {decks,queue,...s}=g;
 const rentFactor=factor(g);
 const visible=rentFactor===1?mapFor(g):mapFor(g).map(b=>({...b,rates:b.rates.map(n=>n*rentFactor),setRent:b.setRent*rentFactor}));
 return {...s,rentFactor,board:visible,players:g.players.map(p=>({...p,passes:p.passes.length,value:value(g,p)})),
 assets:g.assets.map((a,i)=>{
  const {history,...publicAsset}=a,b=board[i];
  const data={...publicAsset,rent:rent(g,i)};
  if(b.type==='land'){
   data.refund=sellValue(a,b);
   data.nextCost=b.costs[a.level]??null;
   if(a.owner){
    const set=family(g,i),full=set.every(x=>x.owner===a.owner&&!x.pledged);
    data.complete=full;
    data.buildBlock=!full?'كمّل اللون وفك أي رهن':a.level===5?'وصلت لأعلى تطوير':
     set.some(x=>x.level<a.level)?'طوّر الأقل في المجموعة الأول':
     (a.level===4?!g.stock.hotels:!g.stock.houses)?'مخزون البنك خلص':
     g.players.find(p=>p.id===a.owner).cash<data.nextCost?'رصيدك مش مكفّي':'';
    data.sellBlock=!a.level?'مفيش تطوير':set.some(x=>x.level>a.level)?'بيع من الأعلى الأول':
     a.level===5&&g.stock.houses<4?'لازم ٤ تراخيص في البنك عشان ترجع لبرج':'';
    data.canPledge=set.every(x=>!x.level);
   }
  }
  return data;
 }),
 auction:g.auction?{i:g.auction.i,id:g.auction.id,eligible:live(g).length,mine:g.auction.bids[id]??null,sent:Object.hasOwn(g.auction.bids,id),count:Object.keys(g.auction.bids).length}:null};
}
module.exports={restore,create,act,automatic,view,settings,rent,board};
