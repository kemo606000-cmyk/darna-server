'use strict';
// A disconnect can freeze a decision for at most one grace budget, including repeated reconnects.
function required(g){
 if(g.phase==='trade')return [g.offer.to];
 if(g.phase==='auction')return g.players.filter(p=>!p.out&&!Object.hasOwn(g.auction.bids,p.id)).map(p=>p.id);
 return [g.players[g.turn].id];
}
function sync(room,now,graceMs){
 const g=room.game;
 if(!g||g.phase==='over'){room.clock=null;return;}
 const mode=g.phase==='auction'?'auction'+g.auction.id:g.phase==='trade'?'trade':'play';
 const key=[g.matchId,g.round,g.turn,mode].join('/');
 if(room.clock?.key!==key)room.clock={key,left:graceMs};
 const c=room.clock;
 if(c.since!=null){
  const duration=Math.max(0,Math.min(c.left,now-c.since));
  g.deadline+=duration;c.left-=duration;c.since=null;
 }
 const missing=required(g).filter(id=>room.players.some(p=>p.id===id&&!p.socket&&!p.auto));
 if(missing.length&&now<g.deadline&&c.left>0){
  c.since=now;c.waiting=missing;
 }else c.waiting=[];
}
function pause(room){
 const c=room.clock;
 if(c?.since==null)return null;
 return {ids:c.waiting,until:c.since+c.left,remaining:room.game.deadline-c.since};
}
function validIntent(g,input,now){
 if(now>=g.deadline)return 'الوقت خلص، استنى تحديث الدور';
 if(input.matchId!==g.matchId)return 'الماتش اتغيّر، راجع الدور';
 // Bids may arrive in parallel. Bind them to the lot's auction, not to other bids.
 if(input.intent?.op==='bid'){
  if(!g.auction||input.auctionId!==g.auction.id)return 'المزاد ده اتقفل';
 }else if(input.revision!==g.revision)return 'الدور اتغيّر، راجع الحركة وجرب تاني';
 return '';
}
module.exports={required,sync,pause,validIntent};
