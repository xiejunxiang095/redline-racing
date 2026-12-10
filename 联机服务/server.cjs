'use strict';
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
const {WebSocketServer,WebSocket}=require('ws');
const html=fs.readFileSync(path.join(__dirname,'..','赤线环湾.html'));
const gzip=require("node:zlib").gzipSync(html);
const server=http.createServer((req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  if(req.method!=='GET'||req.url.split('?')[0]!=='/'){res.writeHead(404);return res.end()}
  const zipped=/\bgzip\b/.test(req.headers['accept-encoding']||'');
  if(zipped)res.setHeader('Content-Encoding','gzip');
  res.writeHead(200,{'Content-Type':'text/html;charset=utf-8','Content-Length':zipped?gzip.length:html.length,'Vary':'Accept-Encoding'});res.end(zipped?gzip:html);
});
const rooms=new Map(),wss=new WebSocketServer({noServer:true,maxPayload:16384,perMessageDeflate:{threshold:0}});
server.on('upgrade',(req,socket,head)=>{
  if(req.url!=='/race'||wss.clients.size>=80)return socket.destroy();
  try{if(new URL(req.headers.origin).host!==req.headers.host)return socket.destroy()}catch{return socket.destroy()}
  wss.handleUpgrade(req,socket,head,ws=>wss.emit('connection',ws));
});
const send=(ws,p)=>{if(ws?.readyState===WebSocket.OPEN)ws.send(JSON.stringify(p))};
const slot=(n,limit)=>Number.isInteger(n)&&n>=0&&n<limit;
function closeRoom(r){
  if(!r||!rooms.delete(r.id))return;
  for(const peer of [r.host,r.guest])if(peer){peer.room=null;send(peer,{t:'closed'});peer.close(1000)}
}
wss.on('connection',ws=>{
  ws.alive=true;ws.on('pong',()=>ws.alive=true);ws.on('error',()=>ws.terminate());
  const joinTimeout=setTimeout(()=>{if(!ws.room)ws.close(1008)},20000);
  ws.on('close',()=>{clearTimeout(joinTimeout);closeRoom(ws.room)});
  let windowAt=0,count=0;
  ws.on('message',raw=>{
    if(Date.now()-windowAt>1000){windowAt=Date.now();count=0}
    if(++count>100)return ws.close(1008);
    let m;try{m=JSON.parse(raw)}catch{return ws.close(1008)}
    if(!m||typeof m!=='object')return ws.close(1008);
    let r=ws.room;
    if(!r){
      if(m.t==='create'&&slot(m.car,8)&&slot(m.track,5)&&rooms.size<32){
        r={id:randomBytes(16).toString('hex'),host:ws,guest:null,car:m.car,track:m.track,phase:'lobby'};
        ws.room=r;rooms.set(r.id,r);send(ws,{t:'created',id:r.id});
      }else if(m.t==='join'&&typeof m.id==='string'){
        r=rooms.get(m.id);
        if(!r||r.guest||r.phase!=='lobby')return send(ws,{t:'error',msg:'房间已关闭或已满'});
        r.guest=ws;ws.room=r;send(ws,{t:'joined',car:r.car,track:r.track});
      }else send(ws,{t:'error',msg:'暂时无法创建房间'});
      return;
    }
    if(m.t==='latency'&&Number.isFinite(m.at)){send(ws,{t:'latency',at:m.at});return}
    const host=ws===r.host;
    if(m.t==='ready'&&!host&&r.phase==='lobby'&&slot(m.car,8)&&m.car!==r.car){
      r.second=m.car;send(r.host,{t:'ready',car:m.car});
    }else if(m.t==='go'&&host&&['lobby','ended'].includes(r.phase)&&r.guest&&slot(r.second,8)){
      r.phase='race';r.round=(r.round||0)+1;r.sent=0;r.acked=0;for(const peer of [r.host,r.guest])send(peer,{t:'go',host:r.car,guest:r.second,track:r.track,round:r.round});
    }else if(m.t==='signal'&&r.guest){
      send(host?r.guest:r.host,{t:'signal',description:m.description,ice:m.ice});
    }else if(m.t==='state'&&host&&r.phase==='race'&&Array.isArray(m.cars)&&m.cars.length===8&&m.round===r.round&&Number.isInteger(m.serial)){
      // Keep at most two snapshots in flight on slow tunnels; new snapshots replace skipped ones.
      if((r.guest.bufferedAmount<12000&&r.sent-r.acked<2)||m.end){m.seq=++r.sent;send(r.guest,m)}
      if(m.end)r.phase='ended';
    }else if(m.t==='ack'&&!host&&Number.isInteger(m.seq)&&m.seq<=r.sent){
      r.acked=Math.max(r.acked,m.seq);
    }else if(m.t==='input'&&!host&&r.phase==='race'&&slot(m.mask,32)&&m.round===r.round&&Number.isInteger(m.serial)){
      send(r.host,{t:'input',mask:m.mask,round:m.round,serial:m.serial});
    }else if(m.t==='pause'&&r.phase==='race'||m.t==='resume'&&r.phase==='paused'){
      r.phase=m.t==='pause'?'paused':'race';
      for(const peer of [r.host,r.guest])send(peer,{t:m.t});
    }else if(m.t==='leave')closeRoom(r);
  });
});
setInterval(()=>{for(const ws of wss.clients){if(!ws.alive)ws.terminate();else{ws.alive=false;ws.ping()}}},15000).unref();
server.listen(Number(process.env.PORT||4176),process.env.RACE_BIND||'127.0.0.1',()=>console.log('REDLINE http://127.0.0.1:'+server.address().port));
