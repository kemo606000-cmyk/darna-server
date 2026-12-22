'use strict';
const {saves,digest}=require('./store');
const Game=require('./game');
const Clock=require('./turn-clock');
const http = require('node:http');
const {randomInt, randomBytes, randomUUID} = require('node:crypto');
const {Server} = require('socket.io');

function clean(value, max) {
  if (typeof value !== 'string' || /[\p{Cc}\p{Cf}]/u.test(value)) return '';
  const result = value.normalize('NFC').trim().replace(/\s+/gu,' ');
  return result.length <= max ? result : '';
}

function limit(name,fallback,min,max){
 const n=Number(process.env[name]);return Number.isInteger(n)&&n>=min&&n<=max?n:fallback;
}
function createServer({dataDir,graceMs = 120000,maxRooms=limit('MAX_ROOMS',250,1,2000),
  idleMs=limit('IDLE_MINUTES',45,5,180)*60000,maxConnections=limit('MAX_CONNECTIONS',1500,2,12000)} = {}) {
  const rooms = new Map();
  const disk=saves(dataDir);
  const forget=room=>{
    for(const p of room.players)clearTimeout(p.timer);
    rooms.delete(room.code);disk.drop(room.code);
  };
  const server = http.createServer((req,res) => {
    const ok = req.url === '/health' && disk.healthy();
    res.writeHead(ok ? 200 : req.url==='/health'?503:404, {'Content-Type':'application/json'});
    res.end(JSON.stringify({ok}));
  });
  const io = new Server(server, {
    allowRequest:(req,done)=>{
      const origin=req.headers.origin;
      done(null,(!origin||origin==='null'||origin==='file://')&&io.engine.clientsCount<maxConnections);
    },
    serveClient:false, transports:['websocket'], maxHttpBufferSize:8192
  });

  function newCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code;
    do {
      code = Array.from({length:6}, () => chars[randomInt(chars.length)]).join('');
    } while (rooms.has(code));
    return code;
  }

  function snapshot(room) {
    const players = room.players.map(({id,name,avatar,socket,ready,piece,auto}) =>
      ({id,name,avatar,piece,online:!!socket,auto:!!auto,ready}));
    return {
      rules:room.rules, pause:Clock.pause(room), now:Date.now(), code:room.code, host:((room.game?.phase==='over'&&room.players.find(p=>p.socket))||room.players.find(p=>!p.auto)||players[0]).id, players, messages:room.messages,
      canStart:!room.game && players.length >= 2 && players.every(p => p.online && p.ready)
    };
  }
  function publish(room,chatOnly=false) {
    room.updated=Date.now();
    Clock.sync(room,room.updated,graceMs);
    disk.save(room);
    const state = snapshot(room);
    for (const p of room.players){
      if(!p.socket)continue;
      if(chatOnly&&p.socket.handshake.auth?.chatDelta===1){
        p.socket.emit('chat:line',{code:room.code,line:room.messages.at(-1)});
      }else p.socket.emit('state',{...state,game:room.game?Game.view(room.game,p.id):null});
    }
  }
  function remove(room,p) {
    clearTimeout(p.timer);
    if(room.game && room.game.phase!=='over' && !room.game.players.find(x=>x.id===p.id)?.out)
      room.game=Game.act(room.game,p.id,{op:'quit'});
    room.players = room.players.filter(x => x !== p);
    if (room.players.some(x=>!x.auto)) publish(room);
    else forget(room);
  }

  function reserve(room,p){
    p.socket=null;p.ready=false;
    p.timer=setTimeout(()=>{
      if(rooms.get(room.code)!==room||p.socket)return;
      if(room.game&&room.game.phase!=='over'&&room.rules.disconnect==='auto'){
        p.auto=true;p.secret=null;
        if(room.players.some(x=>!x.auto))publish(room);else forget(room);
      }else remove(room,p);
    },graceMs);
    p.timer.unref();
  }
  server.once('listening',()=>{
    for(const room of disk.read(86400000,maxRooms)){
      room.updated=Date.now();
      rooms.set(room.code,room);
      // 0.10 saves keep the direct-to-station rule for a running match.
      room.rules=Game.settings({...room.rules,court:room.rules?.court??false});
      Game.restore(room.game);
      if(room.game?.auction)room.game.auction.id??=room.game.revision;
      if(room.game&&room.game.phase!=='over')room.game.deadline=room.updated+room.rules.seconds*1000;
      for(const p of room.players)if(!p.auto)reserve(room,p);
      Clock.sync(room,room.updated,graceMs);
    }
  });
  const clock=setInterval(()=>{
    for(const room of rooms.values()){
      if(Date.now()-room.updated>idleMs){
        forget(room);
        for(const x of room.players){
          clearTimeout(x.timer);x.socket?.emit('expired');
          x.socket?.data.detach?.();
        }
        continue;
      }
      const g=room.game;
      if(!g||g.phase==='over')continue;
      const now=Date.now(),paused=!!Clock.pause(room);
      Clock.sync(room,now,graceMs);
      if(Clock.pause(room))continue;
      if(paused)publish(room);
      const expired=now>=g.deadline;
      const auto=id=>room.players.find(x=>x.id===id)?.auto;
      const needed=Clock.required(g);
      if(expired||needed.some(auto)){
        const changed=Game.automatic(g,expired?undefined:auto);
        if(changed!==g){room.game=changed;publish(room);}
      }
    }
  },350);
  clock.unref();
  server.on('close',()=>{
    clearInterval(clock);
    for(const r of rooms.values())for(const p of r.players)clearTimeout(p.timer);
    rooms.clear();
  });

  io.on('connection',socket => {
    let room, me;
    socket.data.detach=()=>{room=me=null;};
    const waiting=setTimeout(()=>{if(!me)socket.disconnect(true);},10*60000);
    waiting.unref();
    let budget = 20, last = Date.now();
    socket.on('action',(input,reply) => {
      if (typeof reply !== 'function') return;
      const fail = error => reply({ok:false,error});
      const now = Date.now();
      budget = Math.min(20,budget+(now-last)/300);
      last = now;
      if (budget < 1) return fail('بالراحة شوية وجرب تاني');
      budget--;
      const {type,code,name,avatar,token,text} = input || {};
      if (['create','join','resume'].includes(type)) {
        if (me) return fail('إنت جوه أوضة بالفعل');
        const key = clean(code,6).toUpperCase();
        const target = rooms.get(key);
        let secret;
        if (type !== 'create' && !target) return fail('الأوضة مش موجودة، راجع الكود');
        if (type === 'resume') {
          const found = target.players.find(p => !p.auto && typeof token==="string" && p.secret === digest(token));
          if (!found) return fail('مدة الرجوع خلصت، ادخل بالكود من جديد');
          if (found.socket) return reply({ok:false,retry:true,error:'بنستنى الاتصال القديم يقفل'});
          clearTimeout(found.timer);
          secret=token;

          room = target;
          me = found;
        } else {
          const label = clean(name,20);
          if (!/[\p{L}\p{N}]/u.test(label) || !Number.isInteger(avatar) || avatar<0 || avatar>7)
            return fail('اختار صورة واكتب اسم لحد ٢٠ حرف');
          if (type === 'create') {
            if (rooms.size >= maxRooms) return fail('السيرفر زحمة، جرّب بعد شوية');
            room = {code:newCode(), players:[], messages:[],rules:Game.settings()};
            rooms.set(room.code,room);
          } else {
            if(target.game)return fail('السباق بدأ خلاص');
            if (target.players.length >= 6) return fail('الأوضة كاملة العدد');
            if (target.players.some(p => p.name.toLowerCase() === label.toLowerCase()))
              return fail('الاسم ده محجوز، اختار غيره');
            room = target;
          }
          secret=randomBytes(32).toString('hex');
          me = {id:randomUUID(),secret:digest(secret),
            name:label, avatar, piece:[0,1,2,3,4,5,6,7].find(i=>!room.players.some(x=>x.piece===i)), ready:false};
          room.players.push(me);
        }
        me.socket = socket;
        reply({ok:true,id:me.id,code:room.code,token:secret});
        publish(room);
        return;
      }
      if (!me) return fail('ادخل أوضة الأول');
      switch (type) {
        case 'again':
          if(room.game?.phase!=='over'||snapshot(room).host!==me.id)return fail('صاحب الأوضة بس بعد نهاية السباق');
          room.players=room.players.filter(x=>!x.auto);
          room.players=[me,...room.players.filter(x=>x!==me)];
          room.players.forEach(x=>x.ready=false);
          room.game=null;
          break;
        case 'piece':
          if(room.game||!Number.isInteger(input.piece)||input.piece<0||input.piece>7||
            room.players.some(x=>x!==me&&x.piece===input.piece))return fail('القطعة مش متاحة');
          me.piece=input.piece;me.ready=false;break;
        case 'settings':
        case 'start':
          if(room.game||room.players[0]!==me)return fail('صاحب الأوضة بس يقدر يعمل كده قبل البداية');
          if(type==='settings'){
            try{room.rules=Game.settings(input.rules);}catch{return fail('راجع الإعدادات');}
            room.players.forEach(x=>x.ready=false);
          }else{
            if(!snapshot(room).canStart)return fail('لازم الكل يجهز');
            room.game=Game.create(room.players,room.rules);
          }
          break;
        case 'play':
          if(!room.game)return fail('السباق لسه مبدأش');
          if(input.intent?.op==='quit')return fail('استخدم زر الخروج');
          Clock.sync(room,now,graceMs);
          const invalid=Clock.validIntent(room.game,input,now);
          if(invalid)return fail(invalid);
          try{room.game=Game.act(room.game,me.id,input.intent);}
          catch(e){return fail(e instanceof TypeError?'راجع الطلب':e.message);}
          break;
        case 'ready':
          if(room.game)return fail('بدأنا خلاص');
          if (typeof input.value !== 'boolean') return fail('اختيار مش مفهوم');
          me.ready = input.value;
          break;
        case 'chat': {
          const body = clean(text,240);
          if (!body) return fail('اكتب رسالة من حرف لـ ٢٤٠ حرف');
          room.messages.push({id:me.id,name:me.name,text:body,time:now});
          if (room.messages.length > 50) room.messages.shift();
          break;
        }
        case 'leave':
          remove(room,me);
          room = me = null;
          return reply({ok:true});
        default: return fail('الطلب ده مش متاح');
      }
      reply({ok:true});
      publish(room,type==='chat');
    });
    socket.on('disconnect',() => {
      clearTimeout(waiting);
      if (!me) return;
      reserve(room,me);
      publish(room);
    });
  });
  return {server,io};
}

module.exports = {createServer};
if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  createServer({dataDir:process.env.DATA_DIR||require('node:path').resolve('.darna-data')}).server.listen(port,process.env.HOST || '127.0.0.1',
    () => console.log('دارنا | السيرفر شغّال على بورت',port));
}
