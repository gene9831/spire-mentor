import {useEffect,useState} from 'react';
import {assetUrl} from '@upstream/api';
import {characterArt,characterKey} from '@upstream/characters';
import {t} from '@upstream/i18n';
import {CHARACTERS} from '@upstream/components/RunLauncher';
import '@upstream/skins/launcher.css';
import '@upstream/skins/runend.css';
import type {Room} from './types';
import {characterInBuild} from '@upstream/characters';

export function portrait(character:string) {
  const key=characterKey(character) || 'ironclad';
  return assetUrl(characterArt(key,`ui/top_panel/character_icon_${key}.png`));
}
export function sprite(character:string) {
  const key=characterKey(character) || 'ironclad';
  return assetUrl(characterArt(key,`character_sprites/${key}.png`));
}

export default function RoomLobby({room,initialCode,busy,enter,act}:{
  room:Room|null; initialCode:string; busy:boolean;
  enter:(code:string,seed:string)=>Promise<void>;
  act:(action:string,args:Record<string,unknown>)=>Promise<unknown>;
}) {
  const [code,setCode]=useState(initialCode);
  const [seed,setSeed]=useState('');
  const [copied,setCopied]=useState(false);
  const [fallback,setFallback]=useState('');
  useEffect(()=>{if(!copied)return;const id=setTimeout(()=>setCopied(false),1800);return ()=>clearTimeout(id);},[copied]);
  const me=room?.players[room.seat];
  async function copy(){
    try{await navigator.clipboard.writeText(location.href);setCopied(true);}
    catch{setFallback(location.href);}
  }
  return <main className="gs-scene gs-launch lan-lobby"><div className="gs-launch-frame">
    <header className="lan-heading"><h1>{room?'组建队伍':'局域网联机'}</h1>
      {room&&<div className="lan-room"><strong aria-label="房间码">{room.code}</strong><button onClick={copy}>{copied?'已复制':'复制邀请链接'}</button></div>}
    </header>
    {fallback&&<input aria-label="邀请链接" readOnly value={fallback} onFocus={e=>e.target.select()}/>}
    <div className="lan-lobby-grid"><div className="lan-setup">
      {room&&me?<><section><h2 className="gs-launch-label">选择角色</h2>
        <div className="gs-launch-chars" role="radiogroup" aria-label="选择角色">
          {CHARACTERS.filter(ch=>characterInBuild(characterKey(ch),'v0.111.0')).map(ch=><button key={ch} type="button" data-character={ch} role="radio" aria-checked={me.character===ch} disabled={busy||me.ready} className={'gs-launch-char'+(me.character===ch?' is-on':'')} onClick={()=>void act('select_character',{character:ch})}><span className="gs-launch-charface"><img src={portrait(ch)} alt=""/></span><span className="gs-launch-charname">{t(ch)}</span></button>)}
        </div></section><section><h2 className="gs-launch-label">队伍 · {room.players.length} / 4</h2>
        <ul className="lan-seats">{room.players.map((p,i)=><li key={i} data-seat={i}><img alt="" src={portrait(p.character)}/><span>{i+1}P · {t(p.character)}{i===room.seat?'（你）':''}</span><span className="lan-ready">{p.ready?'已准备':'未准备'}</span></li>)}</ul></section>
        <button className="lan-primary" data-action="ready" disabled={busy} onClick={()=>void act('ready',{ready:!me.ready})}>{me.ready?'取消准备':'准备'}</button></>:
      <><form onSubmit={e=>{e.preventDefault();void enter('',seed.trim());}}>
        <label>对局种子<input value={seed} maxLength={48} placeholder="留空随机" onChange={e=>setSeed(e.target.value)}/></label>
        <button className="lan-primary" data-action="create" disabled={busy}>创建房间</button></form>
        <form onSubmit={e=>{e.preventDefault();void enter(code.trim().toUpperCase(),'');}}><label>房间码<input autoComplete="off" autoCapitalize="characters" spellCheck={false} minLength={6} maxLength={6} required value={code} onChange={e=>setCode(e.target.value.toUpperCase())}/></label><button data-action="join" disabled={busy}>加入房间</button></form></>}
    </div><div className="gs-launch-hero lan-hero" aria-hidden="true"><img src={sprite(me?.character||'Ironclad')} alt=""/><div className="gs-launch-heroname">{t(me?.character||'Ironclad')}</div></div></div>
  </div></main>;
}
