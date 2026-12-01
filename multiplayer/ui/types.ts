import type {Card,FullMap,Step} from '@upstream/api';
export interface Member {
  character:string;
  ready:boolean;
  ended:boolean;
  hp?:number;
  max_hp?:number;
  block?:number;
}
export type Vote=null|number|{col:number;row:number};
export interface Room {
  code:string;
  seat:number;
  sequence:number;
  epoch:string;
  revision:number;
  phase:'lobby'|'run';
  players:Member[];
  step:Step|null;
  map:FullMap|null;
  votes:Vote[];
  wait?:string|null;
  seed:string;
}
export type PartyCard = Card & {uid?:number;target_seats?:number[]};
