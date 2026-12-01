import {useCallback,useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {setLang} from '@upstream/i18n';
import {InspectProvider} from '@upstream/inspect/InspectContext';
import {EffectsProvider} from '@upstream/effects/EffectsContext';
import {SoundProvider} from '@upstream/sound/SoundContext';
import {installArtPlaceholder} from '@upstream/artPlaceholder';
import {currentAssetsBase} from '@upstream/api';
import '@upstream/theme.css';
import '@upstream/game-skin.css';
import '@upstream/responsive.css';
import '@upstream/phone.css';
import {RoomConnection} from './connection.mjs';
import RoomLobby from './RoomLobby';
import {PartyScene} from './PartyScene';
import type {Room} from './types';
import './party.css';

setLang('zh',false);
installArtPlaceholder(document,currentAssetsBase);
const initialCode=(new URL(location.href).searchParams.get('room')||'').trim().toUpperCase();

function RoomApp(){
  const [room,setRoom]=useState<Room|null>(null);
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  const [offline,setOffline]=useState(false);
  const lock=useRef(false);
  const pendingEntry=useRef({key:'',id:''});
  const [conn]=useState(()=>new RoomConnection({fetch:window.fetch.bind(window),storage:localStorage,onChange:setRoom}));
  useEffect(()=>{
    let closed=false;
    let timer:ReturnType<typeof setTimeout>;
    async function poll(){
      if(!closed&&!lock.current){
        try{await conn.poll();if(!closed)setOffline(false);}
        catch(e){if(!closed)setOffline(Boolean(conn.token));}
      }
      if(!closed)timer=setTimeout(poll,450);
    }
    (async()=>{
      try{if(initialCode)await conn.restore(initialCode);}
      catch(e){if(!closed){setError((e as Error).message);setOffline(Boolean(conn.token));}}
      finally{if(!closed){setBusy(false);void poll();}}
    })();
    return ()=>{closed=true;clearTimeout(timer);};
  },[conn]);
  const enter=useCallback(async(code:string,seed:string)=>{
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');
    try {
      const key=JSON.stringify([code,seed]);
      if(key!==pendingEntry.current.key)pendingEntry.current={key,id:crypto.randomUUID()};
      const res=await conn.enter(code,seed,pendingEntry.current.id);
      history.replaceState(null,'',`?room=${res.code}`);
      pendingEntry.current={key:'',id:''};
      setOffline(false);
    }catch(e){setError((e as Error).message);}
    finally{lock.current=false;setBusy(false);}
  },[conn]);
  const act=useCallback(async(action:string,args:Record<string,unknown>)=>{
    if(lock.current||!conn.room)return;
    lock.current=true;setBusy(true);setError('');
    try {return await conn.act(action,args);}
    catch(e){setError((e as Error).message);}
    finally{lock.current=false;setBusy(false);}
  },[conn]);
  return <><EffectsProvider autoplaying={false}><SoundProvider gameVersion="v0.111.0"><InspectProvider>
    {room?.phase==='run'?<PartyScene room={room} busy={busy||offline} act={act}/>:<RoomLobby room={room} busy={busy||offline} enter={enter} act={act} initialCode={initialCode}/>}
    </InspectProvider></SoundProvider></EffectsProvider>
    {(offline||error)&&<div className="lan-error" role="alert">{offline?'连接中断，正在重连…':error}</div>}
  </>;
}
createRoot(document.querySelector('#root')!).render(<RoomApp/>);
