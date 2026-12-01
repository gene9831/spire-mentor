'use strict';
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {RoomStore,HttpError,error,object}=require('./rooms.cjs');

async function body(req) {
  const chunks=[];
  let size=0;
  for await (const chunk of req) {
    size+=chunk.length;
    if(size>16384) throw error(413,'请求内容过大');
    chunks.push(chunk);
  }
  let data;
  try { data=JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
  catch { throw error(400,'请求需要 JSON 对象'); }
  if(!object(data)) throw error(400,'请求需要 JSON 对象');
  return data;
}

function createRoomServer({dbPath,engineFactory,engineVersion}) {
  if (!engineFactory) {
    const dir=path.join(__dirname,'../engine/pkg');
    const hash=crypto.createHash('sha256');
    for(const file of ['party.js','party_bg.wasm']) hash.update(fs.readFileSync(path.join(dir,file)));
    engineVersion=hash.digest('hex');
    const {PartyRun}=require(path.join(dir,'party.js'));
    if(typeof PartyRun!=='function') throw new Error('引擎包缺少 PartyRun 导出');
    engineFactory=(seed,roster,ascension)=>new PartyRun(seed,roster,ascension);
  }
  fs.mkdirSync(path.dirname(dbPath),{recursive:true,mode:0o700});
  const store=new RoomStore(dbPath,engineFactory,engineVersion || 'injected-engine');
  const server=http.createServer(async (req,res)=>{
    let status=200, result;
    try {
      const url=new URL(req.url,'http://localhost');
      const origin=req.headers.origin;
      if(req.method==='POST' && origin) {
        let source;
        try { source=new URL(origin); } catch { throw error(403,'请在房间页面操作'); }
        if(!['https:','http:'].includes(source.protocol) || source.host!==req.headers.host)
          throw error(403,'请在房间页面操作');
      }
      const match=/^\/api\/rooms\/([A-Z2-9]{6})(?:\/(join|actions))?$/.exec(url.pathname);
      const token=/^Bearer ([A-Za-z0-9_-]{40,64})$/.exec(req.headers.authorization || '')?.[1];
      if(req.method==='POST' && url.pathname==='/api/rooms')
        result=store.admit(null,await body(req),req.headers['idempotency-key']);
      else if(match && req.method==='POST' && match[2]==='join')
        result=store.admit(match[1],await body(req),req.headers['idempotency-key']);
      else if(match && req.method==='GET' && !match[2])
        result=store.read(match[1],token);
      else if(match && req.method==='POST' && match[2]==='actions')
        result=store.action(match[1],token,await body(req));
      else throw error(404,'没有这个接口');
    } catch(e) {
      status=e instanceof HttpError ? e.status : 500;
      if(status===500) console.error('房间服务出错',e);
      result={error:status===500?'房间服务出错':e.message};
    }
    res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    res.end(JSON.stringify(result));
  });
  server.requestTimeout=15000;
  server.headersTimeout=10000;
  return {server,close:async()=>{
    await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));
    store.close();
  }};
}

if(require.main===module) {
  process.umask(0o077);
  const app=createRoomServer({dbPath:process.env.ROOM_DB || path.join(__dirname,'../data/rooms.sqlite')});
  app.server.listen(Number(process.env.PORT || 3000),process.env.BIND || '127.0.0.1');
  let stopping=false;
  const stop=()=>{
    if(stopping) return;
    stopping=true;
    app.close().catch(e=>{console.error(e);process.exitCode=1;});
  };
  process.on('SIGINT',stop);
  process.on('SIGTERM',stop);
}
module.exports={createRoomServer};
