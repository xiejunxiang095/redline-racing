'use strict';
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const path=require('node:path');
const fs=require('node:fs');
const folder=__dirname,children=new Set();
function launch(program,args,env=process.env){
  const child=spawn(program,args,{cwd:folder,env,stdio:['ignore','pipe','pipe'],windowsHide:true});
  children.add(child);child.once('exit',()=>children.delete(child));return child;
}
function stop(){for(const c of children)c.kill();children.clear()}
process.on('exit',stop);process.on('SIGINT',()=>process.exit());process.on('SIGTERM',()=>process.exit());
function fail(detail){console.error(detail);process.exitCode=1;stop()}
let advertised='',local='';
const server=launch(process.execPath,['server.cjs'],{...process.env,PORT:'0',RACE_BIND:'127.0.0.1'});
server.stderr.pipe(process.stderr);server.on('error',err=>fail(err.message));
server.once('exit',()=>{if(children.size)stop()});
function show(addr){
  if(addr===advertised)return;advertised=addr;
  const host=local+'/?public='+encodeURIComponent(addr);
  console.log('\n房主打开：'+host+'\n公网游戏入口：'+addr+'\n在车库点击「好友联机」复制房间邀请。保持本窗口打开，按 Ctrl+C 停止服务。');
}
function sshTunnel(){
  const port=new URL(local).port;
  const ssh=launch('ssh.exe',['-T','-o','BatchMode=yes','-o','PubkeyAuthentication=no','-o','StrictHostKeyChecking=accept-new','-o','UserKnownHostsFile=./tunnel_hosts','-o','ExitOnForwardFailure=yes','-o','ConnectTimeout=15','-o','ServerAliveInterval=30','-o','ServerAliveCountMax=3','-R','80:127.0.0.1:'+port,'nokey@localhost.run','--','--output','json']);
  let opened=false,fallback=false;
  const close=()=>{if(fallback||!children.has(server))return;fallback=true;if(!opened)cloudflareTunnel();else fail('隧道已关闭。重新运行启动文件可取得新网址。')};
  ssh.on('error',close);ssh.on('exit',close);
  createInterface({input:ssh.stdout}).on('line',line=>{
    try{const e=JSON.parse(line);if(e.type==='run.localhost.tunnel.registered'&&/^[a-z0-9.-]+\.lhr\.life$/.test(e.data.address)){opened=true;show('https://'+e.data.address)}}catch{}
  });
}
function cloudflareTunnel(){
  console.log('正在尝试备用公网入口…');
  const exe=path.join(folder,'cloudflared.exe');
  if(!fs.existsSync(exe))return fail('没有可用的公网隧道。');
  const cf=launch(exe,['tunnel','--no-autoupdate','--protocol','http2','--url',local]);
  createInterface({input:cf.stderr}).on('line',line=>{const found=line.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);if(found)show(found[0])});
  cf.on('error',e=>fail(e.message));cf.on('exit',()=>{if(children.has(server))fail('备用隧道已关闭，请稍后重新启动。')});
}
createInterface({input:server.stdout}).on('line',line=>{
  const match=line.match(/^REDLINE (http:\/\/127\.0\.0\.1:\d+)$/);
  if(match&&!local){local=match[1];console.log('游戏服务已启动，正在获取公网地址…');sshTunnel()}
});
