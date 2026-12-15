import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
export const id = () => randomUUID();
export const now = () => new Date().toISOString();
export const STUDIO_SCHEMA=6;
export class AppError extends Error { constructor(status,message){super(message);this.status=status;} }
export const check=(condition,status,message)=>{if(!condition)throw new AppError(status,message);};
export function openStore(dir) {
 mkdirSync(dir,{recursive:true,mode:0o700});
 const db=new DatabaseSync(join(dir,'muse.sqlite'));
 db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
 const version=Number(db.prepare('PRAGMA user_version').get().user_version);
 if(version>STUDIO_SCHEMA){db.close();throw new Error('数据库版本未兼容当前服务，拒绝启动');}
 if(version===0){db.exec(`BEGIN IMMEDIATE;
 CREATE TABLE users(id TEXT PRIMARY KEY,username TEXT UNIQUE NOT NULL,password_hash TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('admin','operator','member')),disabled INTEGER NOT NULL DEFAULT 0,credits INTEGER NOT NULL DEFAULT 0,held INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,CHECK(credits>=0 AND held>=0 AND held<=credits));
 CREATE TABLE sessions(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),expires_at INTEGER NOT NULL);
 CREATE TABLE projects(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),name TEXT NOT NULL,archived INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL);
 CREATE TABLE jobs(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),project_id TEXT NOT NULL REFERENCES projects(id),kind TEXT NOT NULL,status TEXT NOT NULL,model TEXT NOT NULL,prompt TEXT NOT NULL,params TEXT NOT NULL,cost INTEGER NOT NULL CHECK(cost>=0),idempotency_key TEXT NOT NULL,request_hash TEXT NOT NULL,upstream_id TEXT,result TEXT,error TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(user_id,idempotency_key));
 CREATE TABLE assets(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),project_id TEXT NOT NULL REFERENCES projects(id),job_id TEXT REFERENCES jobs(id),name TEXT NOT NULL,mime TEXT NOT NULL,bytes INTEGER NOT NULL,sha256 TEXT NOT NULL,path TEXT NOT NULL,deleted INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL);
 CREATE TABLE ledger(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),actor_id TEXT REFERENCES users(id),job_id TEXT REFERENCES jobs(id),kind TEXT NOT NULL,amount INTEGER NOT NULL,balance INTEGER NOT NULL,held INTEGER NOT NULL,reference TEXT NOT NULL,note TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(user_id,kind,reference));
 CREATE TABLE canvases(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),project_id TEXT NOT NULL REFERENCES projects(id),name TEXT NOT NULL,document TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1,updated_at TEXT NOT NULL);
 CREATE INDEX jobs_owner ON jobs(user_id,created_at);
 CREATE INDEX assets_owner ON assets(user_id,project_id,deleted);
 CREATE INDEX ledger_owner ON ledger(user_id,created_at);
 CREATE TRIGGER ledger_no_update BEFORE UPDATE ON ledger BEGIN SELECT RAISE(ABORT,'ledger is append-only'); END;
 CREATE TRIGGER ledger_no_delete BEFORE DELETE ON ledger BEGIN SELECT RAISE(ABORT,'ledger is append-only'); END;
 PRAGMA user_version=1; COMMIT;`);}
 if(version<2)db.exec(`BEGIN IMMEDIATE; CREATE TABLE registration_events(id TEXT PRIMARY KEY, bucket TEXT NOT NULL, created_at INTEGER NOT NULL); CREATE INDEX registrations_time ON registration_events(created_at); PRAGMA user_version=2; COMMIT;`);
 if(version<4)db.exec(`BEGIN IMMEDIATE;
 CREATE TABLE IF NOT EXISTS canvas_revisions(
   canvas_id TEXT NOT NULL REFERENCES canvases(id),version INTEGER NOT NULL,
   document TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(canvas_id,version));
 INSERT OR IGNORE INTO canvas_revisions(canvas_id,version,document,created_at)
   SELECT id,version,document,updated_at FROM canvases;
 CREATE TRIGGER IF NOT EXISTS canvas_snapshot_create AFTER INSERT ON canvases BEGIN
   INSERT INTO canvas_revisions VALUES(NEW.id,NEW.version,NEW.document,NEW.updated_at);
 END;
 CREATE TRIGGER IF NOT EXISTS canvas_snapshot_update AFTER UPDATE OF version ON canvases BEGIN
   INSERT INTO canvas_revisions VALUES(NEW.id,NEW.version,NEW.document,NEW.updated_at);
   DELETE FROM canvas_revisions WHERE canvas_id=NEW.id AND version<=NEW.version-50;
 END;
 CREATE TABLE IF NOT EXISTS canvas_tool_audit(
   id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),canvas_id TEXT NOT NULL REFERENCES canvases(id),
   version INTEGER NOT NULL,tools TEXT NOT NULL,document_hash TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS canvas_audit_history ON canvas_tool_audit(canvas_id,created_at);
 CREATE INDEX IF NOT EXISTS canvas_jobs ON jobs(user_id,project_id,json_extract(params,'$.canvasId'));
 CREATE INDEX IF NOT EXISTS workflow_node ON jobs(user_id,project_id,json_extract(params,'$.runId'),json_extract(params,'$.nodeId'));
 PRAGMA user_version=4; COMMIT;`);
 if(version<5){
  const cols=new Set(db.prepare('PRAGMA table_info(jobs)').all().map(c=>c.name));
  db.exec('BEGIN IMMEDIATE');
  try{
   if(!cols.has('provider'))db.exec("ALTER TABLE jobs ADD COLUMN provider TEXT NOT NULL DEFAULT 'tuzi'");
   if(!cols.has('provider_endpoint'))db.exec("ALTER TABLE jobs ADD COLUMN provider_endpoint TEXT NOT NULL DEFAULT 'legacy'");
   db.exec(`UPDATE jobs SET provider=json_extract(params,'$.provider')
     WHERE provider_endpoint='legacy' AND json_extract(params,'$.provider') IN ('muse','local');
    PRAGMA user_version=5; COMMIT;`);
  }catch(e){db.exec('ROLLBACK');db.close();throw e;}
 }
 if(version<6){
  db.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE;');
  try{
   db.exec(`CREATE TABLE users_new(id TEXT PRIMARY KEY,username TEXT UNIQUE NOT NULL,password_hash TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('admin','operator','member')),disabled INTEGER NOT NULL DEFAULT 0,credits INTEGER NOT NULL DEFAULT 0,held INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,CHECK(credits>=0 AND held>=0 AND held<=credits));
    INSERT INTO users_new SELECT id,username,password_hash,role,disabled,credits,held,created_at FROM users;
    DROP TABLE users;
    ALTER TABLE users_new RENAME TO users;
    PRAGMA user_version=6; COMMIT;`);
  }catch(e){db.exec('ROLLBACK; PRAGMA foreign_keys=ON;');db.close();throw e;}
  db.exec('PRAGMA foreign_keys=ON;');
  const violations=db.prepare('PRAGMA foreign_key_check').all();
  if(violations.length){db.close();throw new Error('角色权限迁移后发现关联数据异常，拒绝启动');}
 }
 /** @typedef {Record<string,import('node:sqlite').SQLOutputValue> & {id?:string,user_id?:string,project_id?:string,version?:number,document?:string,mime?:string,path?:string,bytes?:number,n?:number,result?:string,params?:string,status?:string,credits?:number,held?:number}} Row */
 const get=(sql,...args)=>/** @type {Row | undefined} */ (db.prepare(sql).get(...args));
 const all=(sql,...args)=>/** @type {Row[]} */ (db.prepare(sql).all(...args));
 const run=(sql,...args)=>db.prepare(sql).run(...args);
 function tx(fn){db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}}
 function user(uid){return get('SELECT id,username,role,disabled,credits,held,created_at FROM users WHERE id=?',uid);}
 function owned(table,uid,rid){check(['projects','jobs','assets','canvases'].includes(table),500,'invalid table');const row=get(`SELECT * FROM ${table} WHERE id=? AND user_id=?`,rid,uid);check(row,404,'记录不存在');return row;}
 // Explicit column names keep financial records independent from future schema additions.
 function ledger(uid,kind,amount,reference,note,jobId=null,actor=null){const u=user(uid);run('INSERT INTO ledger(id,user_id,actor_id,job_id,kind,amount,balance,held,reference,note,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',id(),uid,actor,jobId,kind,amount,u.credits,u.held,reference,note,now());}
 function createUser(username,hash,role,credits=0,registration=null){return tx(()=>{check(!get('SELECT id FROM users WHERE username=?',username),409,'账号已存在');if(registration){const since=Date.now()-86400000;check(get('SELECT count(*) n FROM registration_events WHERE bucket=? AND created_at>?',registration.bucket,since).n<registration.limit,429,'当前网络注册过多，请明天重试');check(get('SELECT count(*) n FROM registration_events WHERE created_at>?',since).n<registration.globalLimit,429,'今日注册名额已满');run('INSERT INTO registration_events VALUES(?,?,?)',id(),registration.bucket,Date.now());}const uid=id();run('INSERT INTO users(id,username,password_hash,role,created_at) VALUES(?,?,?,?,?)',uid,username,hash,role,now());run('INSERT INTO projects VALUES(?,?,?,?,?)',id(),uid,'我的第一个项目',0,now());if(credits){run('UPDATE users SET credits=? WHERE id=?',credits,uid);ledger(uid,'grant',credits,'bootstrap','初始测试额度');}return user(uid);});}
 function grant(uid,amount,key,actor,note){return tx(()=>{const old=get('SELECT * FROM ledger WHERE user_id=? AND kind=? AND reference=?',uid,'grant',key);if(old){check(old.amount===amount,409,'幂等键已用于不同额度');return user(uid);}check(user(uid),404,'用户不存在');run('UPDATE users SET credits=credits+? WHERE id=?',amount,uid);ledger(uid,'grant',amount,key,note,null,actor);return user(uid);});}
 function enqueue(uid,items,key,requestHash){return tx(()=>{
  const previous=all('SELECT * FROM jobs WHERE user_id=? AND (idempotency_key=? OR idempotency_key LIKE ?) ORDER BY created_at,id',uid,key,key+':%');
  if(previous.length){check(previous.every(j=>j.request_hash===requestHash),409,'幂等键已用于不同请求');return previous;}
  const count=get("SELECT count(*) n FROM jobs WHERE user_id=? AND status IN ('queued','running','uncertain')",uid).n;
  const maximum=items.every(i=>i.params?.runId)?24:10;
  check(count+items.length<=maximum,429,`最多同时保留 ${maximum} 个未结束任务`);
  const cost=items.reduce((a,x)=>a+x.cost,0);const u=user(uid);check(u&&!u.disabled,403,'账号不可用');check(Number(u.credits)-Number(u.held)>=cost,402,'可用积分不足');
  const jobs=items.map((x,i)=>{const jid=id(),created=now();run('INSERT INTO jobs(id,user_id,project_id,kind,status,model,prompt,params,cost,idempotency_key,request_hash,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',jid,uid,x.projectId,x.kind,'queued',x.model,x.prompt,JSON.stringify(x.params),x.cost,items.length===1?key:`${key}:${i}`,requestHash,created,created);pin(jid,x.provider,x.providerEndpoint);run('UPDATE users SET held=held+? WHERE id=?',x.cost,uid);if(x.cost)ledger(uid,'hold',x.cost,jid,'任务额度冻结',jid);return get('SELECT * FROM jobs WHERE id=?',jid);});return jobs;
 });}
 function pin(jid,provider,fingerprint){
  if(provider&&fingerprint)run('UPDATE jobs SET provider=?,provider_endpoint=? WHERE id=?',provider,fingerprint,jid);
 }
 function settle(jid,status,error=null,result=null,assets=[]){return tx(()=>{const j=get('SELECT * FROM jobs WHERE id=?',jid);check(j,404,'任务不存在');if(typeof j.status==='string'&&['succeeded','failed','cancelled'].includes(j.status))return j;const success=status==='succeeded';check(['succeeded','failed','cancelled'].includes(status),500,'invalid terminal status');
  if(typeof result==='function')result=result();
  for(const a of assets)run('INSERT INTO assets(id,user_id,project_id,job_id,name,mime,bytes,sha256,path,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',a.id,j.user_id,j.project_id,j.id,a.name,a.mime,a.bytes,a.sha256,a.path,now());
  run('UPDATE users SET held=held-?,credits=credits-? WHERE id=?',j.cost,success?j.cost:0,j.user_id);
  if(j.cost)ledger(j.user_id,success?'capture':'release',j.cost,j.id,success?'任务成功扣减':'任务未完成，释放冻结',j.id);
  run('UPDATE jobs SET status=?,error=?,result=?,updated_at=? WHERE id=?',status,error,result?JSON.stringify(result):null,now(),jid);
  return get('SELECT * FROM jobs WHERE id=?',jid);
 });}
 return {db,get,all,run,tx,user,owned,createUser,grant,enqueue,settle,pin};
}
