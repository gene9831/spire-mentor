import {useMemo,useState} from 'react';
import CombatRewards from './CombatRewards';
import Board from '@upstream/components/Board';
import Combatant from '@upstream/components/Combatant';
import CardSelect from '@upstream/components/CardSelect';
import DecisionScreen from '@upstream/components/DecisionScreen';
import MapView from '@upstream/components/MapView';
import MapChoices from '@upstream/components/MapChoices';
import MapOverlay from '@upstream/components/MapOverlay';
import TreasureReveal from '@upstream/components/TreasureReveal';
import GameHud from '@upstream/components/GameHud';
import PileViewer from '@upstream/components/PileViewer';
import InspectSheet from '@upstream/inspect/InspectSheet';
import type {ChooseHandler} from '@upstream/api';
import {t} from '@upstream/i18n';
import {portrait,sprite} from './RoomLobby';
import type {PartyCard,Room,Vote} from './types';

type PotionAction = {potion_index:number;target_index?:number;target_seat?:number};

function voteText(vote:Vote|undefined) {
  if(vote===-1)return '跳过';
  if(typeof vote==='number') return `选项 ${vote+1}`;
  if(vote&&typeof vote==='object')return `第 ${vote.row} 层 · 第 ${vote.col+1} 列`;
  return '';
}

export function PartyScene({room,busy,act}:{room:Room;busy:boolean;act:ChooseHandler}) {
  const [overlay,setOverlay]=useState<'map'|'deck'|null>(null);
  const [dismissed,setDismissed]=useState('');
  const [armed,setArmed]=useState<{uid?:number;index:number;epoch:string}|null>(null);
  const [potion,setPotion]=useState<{slot:number;epoch:string}|null>(null);
  const [mend,setMend]=useState<{index:number;epoch:string}|null>(null);
  const step=useMemo(()=>room.step&&({...room.step,idx:room.revision,game_version:room.step.game_version??'v0.111.0'}),[room.step,room.revision]);
  if(!step)return <p className="lan-wait" role="status">{room.wait||'正在进入房间…'}</p>;
  const state=step.state, me=room.players[room.seat], battle=step.decision==='combat_play';
  const cardList=(state.hand||[]) as PartyCard[];
  const targetCard=armed&&armed.epoch===room.epoch&&battle?cardList.find(c=>c.index===armed.index&&c.uid===armed.uid):undefined;
  const legalSeats=targetCard?.target_seats??[];
  const reveal=state.room_reveal;
  const revealKey=reveal?`${room.code}/${state.act}/${state.floor}/${JSON.stringify(reveal)}`:'';
  const ownVote=room.votes?.[room.seat];
  const waiting=Boolean(room.wait)&&ownVote==null;
  const canAct=!busy&&!waiting;
  const turn=state as typeof state & {can_end_turn?:boolean;can_undo_end_turn?:boolean;potion_actions?:PotionAction[]};
  const potions=turn.potion_actions??[];
  const potionTargets=potion?.epoch===room.epoch?potions.filter(p=>p.potion_index===potion.slot):[];
  const usePotion=(slot:number)=>{
    const options=potions.filter(option=>option.potion_index===slot);
    if(options.length===1){void act('use_potion',options[0]);setPotion(null);return;}
    if(options.length>1){setArmed(null);setPotion({slot,epoch:room.epoch});}
  };
  const canEnd=me.ended?turn.can_undo_end_turn!==false:canAct&&turn.can_end_turn!==false;
  const choose:ChooseHandler=(verb,args)=>{
    if(step.decision==='rest_site'&&verb==='choose_option'){
      const option=state.rest_options?.find(o=>o.index===args.option_index);
      if(option?.option_id?.toUpperCase()==='MEND'){
        setMend({index:option.index,epoch:room.epoch});
        return;
      }
    }
    setMend(null);
    return act(verb,args);
  };
  const play=(index:number,enemy?:number)=>{
    setPotion(null);
    const card=cardList.find(c=>c.index===index);
    if(!card||card.can_play===false)return;
    if(card.target_seats?.length || card.target_type==='AnyAlly'){
      setArmed({index,uid:card.uid,epoch:room.epoch});return;
    }
    setArmed(null);
    void act('play_card',{card_index:index,card_uid:card.uid,...(enemy===undefined?{}:{target_index:enemy})});
  };
  const pickAlly=(seat:number)=>{
    if(!targetCard||!legalSeats.includes(seat)||!canAct)return;
    setArmed(null);
    void act('play_card',{card_index:targetCard.index,card_uid:targetCard.uid,target_seat:seat});
  };
  const map=room.map??(state as unknown as {full_map?:Room['map']}).full_map;
  const graphs=map?[{idx:0,act:step.meta.act??null,act_name:step.meta.act_name??null,floor:step.meta.floor??null,full_map:map}]:[];
  const choices=(state as unknown as {choices?:{col:number;row:number}[]}).choices??[];
  const voteLabels=new Map<string,string>();
  room.votes?.forEach((vote,seat)=>{
    if(!vote||typeof vote!=='object')return;
    const key=`${vote.col},${vote.row}`;
    voteLabels.set(key,[voteLabels.get(key),`${seat+1}P`].filter(Boolean).join(' · '));
  });
  const coords=new Set(choices.map(c=>`${c.col},${c.row}`));
  const version=step.game_version||step.meta.game_version||'v0.111.0';
  const deck=state.player?.deck??[];
  const allies=room.players.map((player,seat)=>({player,seat})).filter(({seat})=>seat!==room.seat);
  const alliesLayer=(width:number,height:number,portraitMode:boolean,nearGround:number)=><div className={'lan-allies'+(portraitMode?' lan-allies-portrait':'')} role="group" aria-label="队友">
    {allies.map(({player,seat},i)=>{
      const selectable=legalSeats.includes(seat);
      const member={name:player.character,display_name:t(player.character),hp:player.hp??0,max_hp:player.max_hp??1,block:player.block??0,image:sprite(player.character)};
      const actorWidth=Math.min(160,width*(portraitMode?.70:.32)/Math.max(2,allies.length));
      const actorHeight=Math.min(actorWidth*1.38,height*(portraitMode?.16:.23));
      return <div className={'lan-ally'+(selectable?' can-target':'')} key={seat} data-party-actor={seat}
        style={{left:`${2+(i+.5)*(portraitMode?70:30)/allies.length}%`,top:portraitMode?'51%':nearGround-height*(i%2?.07:.09)-actorHeight,
          width:actorWidth,'--ally-height':`${actorHeight}px`} as React.CSSProperties}>
        <Combatant c={member} isEnemy={false} hpWidth={Math.min(100,actorWidth*.85)}/>
        <span className="lan-actor-name">{seat+1}P · {t(player.character)}{player.ended?' ✓':''}</span>
        {selectable&&<button className="lan-target" aria-label={`选择 ${seat+1}P ${t(player.character)}`} data-target-seat={seat} onClick={()=>pickAlly(seat)}/>}
      </div>;
    })}
  </div>;
  return <main className="lan-play" data-revision={room.revision}>
    <header className="lan-runbar"><span>房间 <strong>{room.code}</strong></span><div className="lan-party" aria-label="队伍">
      {room.players.map((p,i)=><span key={i} className={i===room.seat?'is-me':''} title={`${i+1}P · ${t(p.character)} ${voteText(room.votes?.[i])}`}><img src={portrait(p.character)} alt=""/>{i+1}P{i===room.seat?' · 你':''}{p.ended&&battle?' ✓':''}{room.votes?.[i]!=null?' ☑':''}</span>)}
    </div></header>
    {state.player&&<GameHud state={state} onOpenMap={map?()=>setOverlay('map'):undefined} onOpenDeck={deck.length?()=>setOverlay('deck'):undefined}
      onUsePotion={canAct&&battle&&!me.ended?usePotion:undefined}
      usablePotionSlots={new Set(potions.map(p=>p.potion_index))}
      onDiscardPotion={canAct&&!battle?slot=>void act('discard_potion',{potion_index:slot}):undefined}/>}
    <section className={'lan-surface surface'+(battle?' lan-combat':'')} data-scene={step.decision} data-act={step.meta.act??''} data-floor={step.meta.floor??''}>
      {battle?<Board step={step} renderAllies={alliesLayer} onPlayCard={canAct&&!me.ended?play:undefined}
       onEndTurn={!busy&&canEnd?()=>void act(me.ended?'undo_end_turn':'end_turn',{}):undefined} endTurnLabel={me.ended?'撤回结束':undefined}/>:
       step.decision==='map_select'&&map?<MapView rows={[]} graphs={graphs} currentIdx={0} selectable={coords} voteLabels={voteLabels} live gameVersion={version}
       onSelect={canAct?(col,row)=>void act('select_map_node',{col,row}):undefined}/>:
       step.decision==='map_select'?<MapChoices step={step} onChoose={canAct?act:undefined}/>:
       step.decision==='rewards'&&(state as {party_combat_rewards?:boolean}).party_combat_rewards?<CombatRewards step={step} onChoose={canAct?act:undefined}/>:
       step.decision==='card_select'?<CardSelect key={room.epoch+'/'+room.sequence} step={step} onChoose={canAct?act:undefined} finalizeSingle={!state.round}/>:
       <DecisionScreen key={room.epoch} step={step} onChoose={canAct?choose:undefined} onNewRun={()=>location.assign('/')}/>}
      {!battle&&<InspectSheet screen/>}
      {reveal&&dismissed!==revealKey&&<TreasureReveal reveal={reveal} onDismiss={()=>setDismissed(revealKey)}/>}
      {overlay==='map'&&map&&<MapOverlay rows={[]} graphs={graphs} currentIdx={0} onClose={()=>setOverlay(null)} live gameVersion={version}/>}
      {overlay==='deck'&&<PileViewer title="你的牌组" cards={deck} onClose={()=>setOverlay(null)}/>}
    </section>
    {potionTargets.length>1&&canAct&&battle&&<div className="lan-prompt" role="group" aria-label="选择药水目标">
      <span>选择「{state.player.potions?.[potionTargets[0].potion_index]?.name}」的目标</span>
      {potionTargets.map(option=>{
        const seat=option.target_seat;
        const enemy=state.enemies?.find(e=>e.index===option.target_index);
        const label=seat!=null?`${seat+1}P · ${t(room.players[seat].character)}`:(enemy?.display_name||enemy?.name);
        return <button key={seat!=null?`p${seat}`:`e${option.target_index}`} data-potion-seat={seat} data-potion-enemy={option.target_index}
          onClick={()=>{setPotion(null);void act('use_potion',option);}}>{label}</button>;
      })}
      <button onClick={()=>setPotion(null)}>取消</button></div>}
    {mend?.epoch===room.epoch&&step.decision==='rest_site'&&canAct&&
      <div className="lan-prompt" role="group" aria-label="选择愈合目标"><span>选择要愈合的队友</span>
        {allies.map(({player,seat})=><button key={seat} data-target-seat={seat} onClick={()=>{
          setMend(null);void act('choose_option',{option_index:mend.index,target_seat:seat});
        }}><img src={portrait(player.character)} alt=""/>{seat+1}P · {player.hp} / {player.max_hp}</button>)}
        <button onClick={()=>setMend(null)}>取消</button></div>}
    {targetCard&&canAct&&<div className="lan-prompt" role="status"><span>为「{targetCard.name}」选择队友</span>
      <button onClick={()=>setArmed(null)}>取消</button></div>}
    {(room.wait||ownVote!=null)&&<p className="lan-wait" role="status">{ownVote!=null?`你的选择 · ${voteText(ownVote)}`:''}{room.wait&&ownVote!=null?'　':''}{room.wait}</p>}
  </main>;
}
