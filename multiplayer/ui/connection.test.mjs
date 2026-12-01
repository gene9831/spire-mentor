import {test} from 'node:test';
import assert from 'node:assert/strict';
import {RoomConnection} from './connection.mjs';

const room={code:'ABC234',seat:0,revision:1,sequence:0,epoch:'lobby',phase:'lobby',players:[],votes:[],step:null};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status});
test('same-browser reconnect restores a seat and an old poll cannot replace a newer action',async()=>{
  const values=new Map([['spire-run-seat:ABC234','seat-token']]);
  const storage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  let poll, request=0;const seen=[];
  const connection=new RoomConnection({storage,onChange:state=>seen.push(state.revision),fetch:async(path,opts)=>{
    assert.equal(opts.headers.Authorization,'Bearer seat-token');
    if(++request===1)return json(room);
    if(opts.method==='GET')return new Promise(resolve=>{poll=resolve});
    assert.deepEqual(JSON.parse(opts.body),{action:'ready',args:{ready:true},epoch:'lobby',sequence:0});
    return json({...room,revision:2,sequence:1});
  }});
  await connection.restore('ABC234');
  const old=connection.poll();await connection.act('ready',{ready:true});poll(json(room));await old;
  assert.deepEqual(seen,[1,2]);
});
