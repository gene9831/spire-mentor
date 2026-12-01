'use strict';
const {DatabaseSync} = require('node:sqlite');
const {createHash, randomBytes, randomInt} = require('node:crypto');

const CHARACTERS = ['Ironclad', 'Silent', 'Regent', 'Necrobinder', 'Defect'];
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SEED_ALPHABET = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ';
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const error = (status, message) => new HttpError(status, message);
const digest = value => createHash('sha256').update(value).digest('hex');
function randomText(alphabet, n) {
  return Array.from({length:n}, () => alphabet[randomInt(alphabet.length)]).join('');
}
function object(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function canonicalJson(value) {
  if (Array.isArray(value)) return '['+value.map(canonicalJson).join(',')+']';
  if (!object(value)) return JSON.stringify(value);
  return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonicalJson(value[k])).join(',')+'}';
}

class RoomStore {
  constructor(path, engineFactory, engineVersion) {
    this.engineFactory = engineFactory;
    this.engineVersion = engineVersion;
    this.engines = new Map();
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS rooms (
        code TEXT PRIMARY KEY, seed TEXT NOT NULL, phase TEXT NOT NULL DEFAULT 'lobby',
        revision INTEGER NOT NULL DEFAULT 0, engine_version TEXT
      );
      CREATE TABLE IF NOT EXISTS seats (
        room TEXT NOT NULL REFERENCES rooms(code), seat INTEGER NOT NULL CHECK(seat BETWEEN 0 AND 3),
        token_hash TEXT NOT NULL, character TEXT NOT NULL, ready INTEGER NOT NULL DEFAULT 0,
        sequence INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(room,seat), UNIQUE(room,token_hash)
      );
      CREATE TABLE IF NOT EXISTS admissions (
        scope TEXT NOT NULL, request_hash TEXT NOT NULL, room TEXT NOT NULL REFERENCES rooms(code),
        seat INTEGER NOT NULL, token TEXT NOT NULL, checksum TEXT NOT NULL,
        PRIMARY KEY(scope,request_hash)
      );
      CREATE TABLE IF NOT EXISTS actions (
        room TEXT NOT NULL REFERENCES rooms(code), seat INTEGER NOT NULL, sequence INTEGER NOT NULL,
        revision INTEGER NOT NULL, in_run INTEGER NOT NULL, command TEXT NOT NULL,
        PRIMARY KEY(room,seat,sequence), UNIQUE(room,revision)
      );
    `);
  }
  close() {
    for (const {engine} of this.engines.values()) engine.free();
    this.engines.clear();
    this.db.close();
  }
  forget(code) {
    const entry = this.engines.get(code);
    if (entry) { entry.engine.free(); this.engines.delete(code); }
  }
  transaction(write, f) {
    this.db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try {
      const result = f();
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  room(code) {
    const row = this.db.prepare('SELECT * FROM rooms WHERE code=?').get(code);
    if (!row) throw error(404, '房间不存在');
    return row;
  }
  seats(code) { return this.db.prepare('SELECT * FROM seats WHERE room=? ORDER BY seat').all(code); }
  authorize(code, token) {
    if (!token) throw error(403, '需要本房间的座位凭据');
    const row = this.db.prepare('SELECT * FROM seats WHERE room=? AND token_hash=?').get(code, digest(token));
    if (!row) throw error(403, '该设备没有这个房间的座位');
    return row;
  }
  engine(room, seats) {
    if (room.engine_version !== this.engineVersion) throw error(409, '此存档使用另一版本的引擎，请以对应版本打开');
    let entry = this.engines.get(room.code);
    if (entry && entry.revision === room.revision) return entry.engine;
    this.forget(room.code);
    const engine = this.engineFactory(room.seed, JSON.stringify(seats.map(s=>s.character)), 0);
    try {
      for (const row of this.db.prepare('SELECT seat,command FROM actions WHERE room=? AND in_run=1 ORDER BY revision').iterate(room.code)) {
        const cmd = JSON.parse(row.command);
        engine.act(row.seat, cmd.action, JSON.stringify(cmd.args));
      }
    } catch (e) { engine.free(); throw e; }
    this.engines.set(room.code, {revision:room.revision, engine});
    return engine;
  }
  view(room, seat) {
    const seats = this.seats(room.code);
    const game = room.phase === 'run' ? JSON.parse(this.engine(room,seats).view(seat)) : null;
    const players = seats.map((p,i)=>{
      const state = game?.players?.[i] ?? {};
      return {
        seat:i, character:p.character, ready:!!p.ready, ended:!!game?.ended?.[i],
        ...Object.fromEntries(['hp','max_hp','block'].filter(k=>typeof state[k]==='number').map(k=>[k,state[k]]))
      };
    });
    return {
      ...game, code:room.code, seed:room.seed, seat, sequence:seats[seat].sequence,
      revision:room.revision, phase:room.phase, players, epoch:game?.epoch ?? 'lobby',
      step:game?.step ?? null, map:game?.map ?? null, votes:game?.votes ?? players.map(()=>null), wait:game?.wait ?? null
    };
  }
  admit(code, data, key) {
    const scope = code ?? 'create';
    const checksum = canonicalJson(data);
    if (key !== undefined && (typeof key!=='string' || !/^[A-Za-z0-9_-]{16,128}$/.test(key)))
      throw error(400, '请求标识无效');
    const keyHash = key ? digest(key) : null;
    return this.transaction(true, ()=>{
      if (keyHash) {
        const prior=this.db.prepare('SELECT * FROM admissions WHERE scope=? AND request_hash=?').get(scope,keyHash);
        if (prior) {
          if (checksum!==prior.checksum) throw error(409,'同一请求标识对应了不同内容');
          return {...this.view(this.room(prior.room),prior.seat),token:prior.token};
        }
      }
      if (!code) {
        if (data.seed!==undefined && (typeof data.seed!=='string' || data.seed.length>64))
          throw error(400,'种子长度或格式无效');
        const seed = data.seed?.trim().toUpperCase().replaceAll('O','0').replaceAll('I','1') || randomText(SEED_ALPHABET,10);
        do { code=randomText(CODE_ALPHABET,6); } while(this.db.prepare('SELECT 1 FROM rooms WHERE code=?').get(code));
        this.db.prepare('INSERT INTO rooms(code,seed) VALUES(?,?)').run(code,seed);
      }
      const room=this.room(code);
      const seat=this.seats(code).length;
      if(room.phase!=='lobby') throw error(409,'对局已开始，请使用原座位重连');
      if(seat>=4) throw error(409,'房间已有四位玩家');
      const token=randomBytes(32).toString('base64url');
      this.db.prepare('INSERT INTO seats(room,seat,token_hash,character) VALUES(?,?,?,?)').run(code,seat,digest(token),CHARACTERS[seat]);
      this.db.prepare('UPDATE rooms SET revision=revision+1 WHERE code=?').run(code);
      if(keyHash) this.db.prepare('INSERT INTO admissions VALUES(?,?,?,?,?,?)').run(scope,keyHash,code,seat,token,checksum);
      return {...this.view(this.room(code),seat),token};
    });
  }
  read(code, token) {
    return this.transaction(false, ()=>this.view(this.room(code),this.authorize(code,token).seat));
  }
  action(code, token, cmd) {
    if (!Number.isSafeInteger(cmd.sequence) || cmd.sequence<0 || typeof cmd.epoch!=='string' ||
        typeof cmd.action!=='string' || !/^[a-z][a-z0-9_]{0,63}$/.test(cmd.action) || !object(cmd.args))
      throw error(400,'操作格式无效');
    const canonical=canonicalJson({epoch:cmd.epoch,action:cmd.action,args:cmd.args});
    let touchedEngine=false;
    try {
      return this.transaction(true, ()=>{
        const room=this.room(code);
        const player=this.authorize(code,token);
        const seat=player.seat;
        if (player.sequence!==cmd.sequence) {
          const prev=this.db.prepare('SELECT command FROM actions WHERE room=? AND seat=? AND sequence=?').get(code,seat,cmd.sequence);
          if(prev?.command===canonical) return this.view(room,seat);
          throw error(409,'操作序号已变化，请刷新座位状态');
        }
        const before=this.view(room,seat);
        if(before.epoch!==cmd.epoch) throw error(409,'场景或回合已变化，请重新选择');
        if (room.phase==='lobby') {
          if (cmd.action==='select_character' && CHARACTERS.includes(cmd.args.character)) {
            this.db.prepare('UPDATE seats SET character=?,ready=0 WHERE room=? AND seat=?').run(cmd.args.character,code,seat);
          } else if (cmd.action==='ready' && typeof cmd.args.ready==='boolean') {
            this.db.prepare('UPDATE seats SET ready=? WHERE room=? AND seat=?').run(Number(cmd.args.ready),code,seat);
          } else throw error(409,'大厅操作无效');
          const seats=this.seats(code);
          if(seats.length>=2 && seats.every(s=>s.ready)) {
            this.db.prepare("UPDATE rooms SET phase='run',engine_version=? WHERE code=?").run(this.engineVersion,code);
            touchedEngine=true;
          }
        } else {
          touchedEngine=true;
          const engine=this.engine(room,this.seats(code));
          try { engine.act(seat,cmd.action,JSON.stringify(cmd.args)); }
          catch(e) { throw error(409,e.message || '当前无法执行这项操作'); }
        }
        const rev=room.revision+1;
        this.db.prepare('UPDATE rooms SET revision=? WHERE code=?').run(rev,code);
        this.db.prepare('UPDATE seats SET sequence=sequence+1 WHERE room=? AND seat=?').run(code,seat);
        this.db.prepare('INSERT INTO actions VALUES(?,?,?,?,?,?)').run(code,seat,cmd.sequence,rev,Number(room.phase==='run'),canonical);
        const entry=this.engines.get(code);
        if (entry) entry.revision=rev;
        return this.view(this.room(code),seat);
      });
    } catch(e) {
      // A refused engine action can still have changed WASM memory. SQLite
      // retains only committed inputs, so the next read rebuilds from them.
      if(touchedEngine) this.forget(code);
      throw e;
    }
  }
}
module.exports={RoomStore,HttpError,error,object};
