// @ts-check
/**
 * #44 공개 학사 메타데이터의 공개판(정적 스냅샷) 생성과 검사. 실제 학교 자료는 연결하지 않습니다(mode: disabled).
 *
 * buildPublicSnapshot: 검수 매니페스트와 메타데이터 행을 대조해 학생에게 내보낼 공개판을 만듭니다.
 *   행 형식·금지 필드·금지 제목·원문 링크 검사는 metadata-search.mjs의 기존 검증을 그대로 씁니다.
 *   매니페스트에 같은 내용 해시로 등재되고 철회 목록에 없는 행만 넣으며, 제외 사유를 행 ID별로 남깁니다.
 * assertPublicSnapshot: 배포 직전 공개판의 형식·건수·해시·시간 순서를 다시 검사합니다.
 *
 * 매니페스트의 해시 대조는 무결성 확인일 뿐 독립 검수·자료 이용 승인의 증거가 아닙니다.
 */
import {searchMetadata} from '../search/metadata-search.mjs';
import {canonicalJson,sha256Hex} from '../campus-assist/content-hash.js';

/** @typedef {'notice'|'course'} MetadataKind */
/** @typedef {{id:string,sha256:string}} ManifestEntry */
/** @typedef {{snapshotId:string,policyVersion:string,builtAt:string,observedFrom:string,observedTo:string,entries:ManifestEntry[],withdrawn:string[]}} SnapshotManifest */
/** @typedef {'INCLUDED'|'WITHDRAWN'|'NOT_IN_MANIFEST'|'HASH_MISMATCH'|'MISSING_ROW'} RowDisposition */
/** @typedef {{schemaVersion:1,kind:MetadataKind,snapshotId:string,policyVersion:string,builtAt:string,observedFrom:string,observedTo:string,count:number,rows:Record<string,string>[],rowsSha256:string}} PublicSnapshot */

const ID=/^[A-Za-z0-9_.:-]{1,120}$/;
const ISO=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-](\d{2}):(\d{2}))$/;
const SHA=/^[0-9a-f]{64}$/;
const SNAPSHOT_KEYS=['schemaVersion','kind','snapshotId','policyVersion','builtAt','observedFrom','observedTo','count','rows','rowsSha256'];

/** @param {number} y @param {number} m @returns {number} 그 달의 날 수 */
const daysInMonth=(y,m)=>m===2?((y%4===0&&y%100!==0)||y%400===0?29:28):[4,6,9,11].includes(m)?30:31;
/**
 * 시간대가 붙은 ISO 시각을 밀리초로 바꿉니다. Date.parse는 2026-02-30을 3월로 넘겨 버리므로,
 * 시간대를 적용하기 전에 입력 문자열의 달력일·시각·시간대 범위를 직접 확인합니다.
 * @param {unknown} value @param {string} name @returns {number} 밀리초 시각
 */
function time(value,name){
  const m=typeof value==='string'?ISO.exec(value):null;
  const [y,mo,d,h,mi,se,oh,om]=(m?m.slice(1):[]).map(x=>x===undefined?0:Number(x));
  const valid=m&&mo>=1&&mo<=12&&d>=1&&d<=daysInMonth(y,mo)&&h<=23&&mi<=59&&se<=59&&oh<=23&&om<=59;
  const ms=valid?Date.parse(/** @type {string} */(value)):NaN;
  if(!Number.isFinite(ms))throw new RangeError(name+' must be a valid ISO datetime with offset');
  return ms;
}
/** @param {unknown} value @param {string} name */
function id(value,name){
  if(typeof value!=='string'||!ID.test(value))throw new RangeError(name+' must be an ID');
}
/** @param {unknown} kind @returns {MetadataKind} */
function checkKind(kind){
  if(kind!=='notice'&&kind!=='course')throw new RangeError('kind must be notice or course');
  return kind;
}
/**
 * 행 형식을 기존 메타데이터 검색 계약으로 검사합니다. 잘못된 행이 하나라도 있으면 전체를 거부합니다.
 * @param {MetadataKind} kind @param {unknown} rows
 */
function validateRows(kind,rows){
  searchMetadata({kind,rows:/** @type {any} */(rows),query:'',limit:1});
}
/**
 * 매니페스트 빌더와 같은 값을 계산하도록 공개하는 행 해시(키 순서 무관 정규 JSON의 SHA-256).
 * @param {Record<string,string>} row 메타데이터 행
 * @returns {string}
 */
export function metadataRowSha256(row){
  return sha256Hex(canonicalJson(row));
}
/**
 * 매니페스트를 검사합니다. 관측 기간은 시작 ≤ 끝 ≤ 생성 시각 ≤ 기준 시각 순서여야 합니다.
 * @param {unknown} raw @param {number} asOfMs
 * @returns {SnapshotManifest}
 */
function checkManifest(raw,asOfMs){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new RangeError('manifest must be an object');
  const m=/** @type {SnapshotManifest} */(raw);
  id(m.snapshotId,'snapshotId');id(m.policyVersion,'policyVersion');
  const built=time(m.builtAt,'builtAt'),from=time(m.observedFrom,'observedFrom'),to=time(m.observedTo,'observedTo');
  if(from>to)throw new RangeError('observedFrom is after observedTo');
  // 관측 기간 끝이 생성 시각이나 기준 시각보다 미래이면 아직 관측하지 않은 범위를 공개판에 적게 된다.
  if(to>built)throw new RangeError('observedTo is after builtAt');
  if(built>asOfMs)throw new RangeError('builtAt is after asOf');
  if(!Array.isArray(m.entries)||m.entries.length>50000||!Array.isArray(m.withdrawn)||m.withdrawn.length>50000)
    throw new RangeError('manifest entries and withdrawn must be arrays');
  const seen=new Set();
  for(const e of m.entries){
    id(e?.id,'entry id');
    if(typeof e.sha256!=='string'||!SHA.test(e.sha256))throw new RangeError('entry sha256 must be hex');
    if(seen.has(e.id))throw new RangeError('duplicate manifest entry');
    seen.add(e.id);
  }
  for(const w of m.withdrawn)id(w,'withdrawn id');
  return m;
}

/**
 * 공개판을 만듭니다. 매니페스트에 같은 해시로 등재되고 철회되지 않은 행만 포함합니다.
 * @param {{kind:MetadataKind,rows:unknown,manifest:unknown,asOf:string}} input
 * PARTIAL이면 공개판(snapshot)을 null로 돌려줍니다. 누락·불일치가 있는 판본은 발행 후보로도 만들지 않습니다.
 * @returns {{status:'READY'|'PARTIAL',snapshot:PublicSnapshot|null,dispositions:{id:string,disposition:RowDisposition}[]}}
 */
export function buildPublicSnapshot(input){
  const kind=checkKind(input.kind);
  const asOfMs=time(input.asOf,'asOf');
  const m=checkManifest(input.manifest,asOfMs);
  validateRows(kind,input.rows);
  const rows=/** @type {Record<string,string>[]} */(input.rows);
  const listed=new Map(m.entries.map(e=>[e.id,e.sha256]));
  const withdrawn=new Set(m.withdrawn);
  /** @type {{id:string,disposition:RowDisposition}[]} */
  const dispositions=[];
  /** @type {Record<string,string>[]} */
  const included=[];
  for(const row of rows){
    // 철회 목록이 다른 모든 판단보다 앞선다. 해시가 맞아도 다시 공개하지 않는다.
    if(withdrawn.has(row.id)){dispositions.push({id:row.id,disposition:'WITHDRAWN'});continue;}
    const hash=listed.get(row.id);
    if(!hash){dispositions.push({id:row.id,disposition:'NOT_IN_MANIFEST'});continue;}
    if(hash!==metadataRowSha256(row)){dispositions.push({id:row.id,disposition:'HASH_MISMATCH'});continue;}
    dispositions.push({id:row.id,disposition:'INCLUDED'});
    included.push({...row});
  }
  const present=new Set(rows.map(r=>r.id));
  for(const e of m.entries)if(!present.has(e.id)&&!withdrawn.has(e.id))dispositions.push({id:e.id,disposition:'MISSING_ROW'});
  included.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  dispositions.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:a.disposition.localeCompare(b.disposition));
  /** @type {PublicSnapshot} */
  const snapshot={schemaVersion:1,kind,snapshotId:m.snapshotId,policyVersion:m.policyVersion,builtAt:m.builtAt,
    observedFrom:m.observedFrom,observedTo:m.observedTo,count:included.length,rows:included,
    rowsSha256:sha256Hex(canonicalJson(included))};
  const complete=dispositions.every(d=>d.disposition==='INCLUDED'||d.disposition==='WITHDRAWN');
  return complete?{status:'READY',snapshot,dispositions}:{status:'PARTIAL',snapshot:null,dispositions};
}

/**
 * 배포 직전 공개판을 검사합니다. 위반이 있으면 내보내지 않도록 오류를 던집니다. 오류에는 위치·규칙만 남기고 값은 넣지 않습니다.
 * 공개판 자체에는 완전성 정보가 없으므로, 발행 시점의 현재 매니페스트를 반드시 받아 직접 대조합니다.
 * 매니페스트의 철회되지 않은 항목이 모두 같은 해시로 들어 있어야 하고, 그 밖의 행이 있으면 안 됩니다.
 * @param {unknown} raw 공개판 후보
 * @param {{asOf:string,manifest:unknown}} options 기준 시각과 현재 매니페스트
 * @returns {true}
 */
export function assertPublicSnapshot(raw,options){
  /** @type {string[]} */
  const problems=[];
  /** @param {string} p @param {()=>void} check */
  const guard=(p,check)=>{try{check();}catch(error){problems.push(p+': '+(error instanceof Error?error.message:'invalid'));}};
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new RangeError('Public snapshot rejected: not an object');
  const s=/** @type {Record<string,any>} */(raw);
  const keys=Object.keys(s);
  for(const k of keys)if(!SNAPSHOT_KEYS.includes(k))problems.push('UNKNOWN_KEY '+k);
  for(const k of SNAPSHOT_KEYS)if(!keys.includes(k))problems.push('MISSING_KEY '+k);
  if(s.schemaVersion!==1)problems.push('SCHEMA_VERSION');
  guard('kind',()=>checkKind(s.kind));
  guard('snapshotId',()=>id(s.snapshotId,'snapshotId'));
  guard('policyVersion',()=>id(s.policyVersion,'policyVersion'));
  guard('time',()=>{
    const asOfMs=time(options?.asOf,'asOf');
    const built=time(s.builtAt,'builtAt'),from=time(s.observedFrom,'observedFrom'),to=time(s.observedTo,'observedTo');
    if(from>to||to>built||built>asOfMs)throw new RangeError('time order must be observedFrom <= observedTo <= builtAt <= asOf');
  });
  if(!Array.isArray(s.rows))problems.push('ROWS_NOT_ARRAY');
  else{
    // 같은 행이 두 번 들어간 공개판도 기존 검증의 중복 ID 검사에서 거부된다.
    guard('rows',()=>validateRows(s.kind,s.rows));
    if(s.count!==s.rows.length)problems.push('COUNT_MISMATCH');
    guard('order',()=>{for(let i=1;i<s.rows.length;i++)if(!(s.rows[i-1].id<s.rows[i].id))throw new RangeError('rows must be sorted by id');});
    if(s.rowsSha256!==sha256Hex(canonicalJson(s.rows)))problems.push('ROWS_SHA256_MISMATCH');
  }
  guard('manifest',()=>{
    const m=checkManifest(options?.manifest,time(options?.asOf,'asOf'));
    for(const k of /** @type {const} */(['snapshotId','policyVersion','builtAt','observedFrom','observedTo']))
      if(s[k]!==m[k])throw new RangeError(k+' differs from manifest');
    if(!Array.isArray(s.rows))return;
    const withdrawn=new Set(m.withdrawn);
    const expected=new Map(m.entries.filter(e=>!withdrawn.has(e.id)).map(e=>[e.id,e.sha256]));
    const actual=new Map(s.rows.map(/** @param {Record<string,string>} r */r=>[r?.id,r]));
    let missing=0,extra=0,mismatch=0;
    for(const [rid,hash] of expected){
      const row=actual.get(rid);
      if(!row)missing++;
      else if(metadataRowSha256(row)!==hash)mismatch++;
    }
    for(const rid of actual.keys())if(!expected.has(rid))extra++;
    if(missing||extra||mismatch)
      throw new RangeError('INCOMPLETE missing='+missing+' extra='+extra+' hashMismatch='+mismatch);
  });
  if(problems.length)throw new RangeError('Public snapshot rejected: '+problems.join('; '));
  return true;
}
// 검수 매니페스트(#42)도 같은 달력일·시간대 규칙으로 시각을 검사합니다.
export {time as isoTimeMs};
