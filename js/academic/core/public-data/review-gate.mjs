// @ts-check
/**
 * #42 검수 매니페스트·검수 원장 검사와 발행 관문. 합성 공지 전용이며 실제 학교 자료는 연결하지 않습니다(mode: disabled).
 *
 * 매니페스트는 공개판 한 판본의 행 목록이고, 원장은 현행 정책판본·권리 판단·독립 검수·철회를 담는 최신 기록입니다.
 * 과거 공개판과 과거 매니페스트를 함께 되돌려도 발행되지 않도록, 원장은 복원 대상과 별도로 읽어 전달해야 합니다.
 * 원장을 읽는 함수는 호출자가 전달합니다. 실제 원격 위치·보호 설정은 이 모듈의 범위 밖이며, 읽지 못하면 항상 거부합니다.
 *
 * 해시와 검수 문자열의 일치는 무결성 확인일 뿐 자료 이용 승인이나 실제 인적 검수의 증거가 아닙니다.
 * 오류에는 위치와 규칙만 남기고 입력값은 넣지 않습니다.
 */
import {assertPublicSnapshot,buildPublicSnapshot,isoTimeMs,metadataRowSha256} from './public-snapshot.mjs';
import {canonicalJson,sha256Hex} from '../campus-assist/content-hash.js';

/** @typedef {{id:string,sha256:string,fields:string[],source:{url:string,checkedAt:string},rightsRecordId:string,reviewRecordId:string}} ReviewEntry */
/** @typedef {{schemaVersion:1,synthetic:true,snapshotId:string,scopePolicyVersion:string,observedFrom:string,observedTo:string,builtAt:string,expiresAt:string,entries:ReviewEntry[]}} ReviewManifest */
/** @typedef {{id:string,scopePolicyVersion:string,sourceKind:string,officialConfirmed:boolean,scope:string,status:string}} RightsRecord */
/** @typedef {{id:string,entryId:string,sha256:string,preparedBy:string,reviewedBy:string,reviewedAt:string,decision:string}} ReviewRecord */
/** @typedef {{entryId:string,sourceUrl:string,reason:string,withdrawnAt:string}} Withdrawal */
/** @typedef {{schemaVersion:1,synthetic:true,revision:number,policy:{current:string,allowedNoticeFields:string[]},currentSnapshotId:string|null,currentManifestSha256:string|null,retiredSnapshotIds?:string[],rights:RightsRecord[],reviews:ReviewRecord[],withdrawals:Withdrawal[]}} ReviewLedger */

/** 공지 최소 메타데이터의 전체 필드. 정책이 바뀌어도 원장만으로 이 목록을 넓힐 수 없습니다. */
export const NOTICE_FIELDS=Object.freeze(['id','title','publishedDate','category','campus','sourceUrl']);
const REQUIRED_FIELDS=['id','title','sourceUrl'];
const ID=/^[A-Za-z0-9_.:-]{1,120}$/;
const SHA=/^[0-9a-f]{64}$/;
const SOURCE_KINDS=['staff_email','staff_oral_reported','institutional_policy_confirmed'];
const RIGHTS_STATUS=['allowed_candidate','blocked','needs_review'];
const DECISIONS=['approved','rejected'];
const MAX=50000;

/** @param {boolean} ok @param {string} rule @returns {asserts ok} */
function need(ok,rule){
  if(!ok)throw new RangeError('Review gate rejected: '+rule);
}
/** 필수 키가 모두 있고 알 수 없는 키가 없는 객체인지 확인합니다.
 * @param {unknown} raw @param {string[]} keys @param {string} at @param {string[]} [optional] @returns {Record<string,any>} */
function record(raw,keys,at,optional=[]){
  need(!!raw&&typeof raw==='object'&&!Array.isArray(raw),at+' NOT_OBJECT');
  const value=/** @type {Record<string,any>} */(raw);
  need(Object.keys(value).every(k=>keys.includes(k)||optional.includes(k)),at+' UNKNOWN_KEY');
  need(keys.every(k=>Object.hasOwn(value,k)),at+' MISSING_KEY');
  return value;
}
/** @param {unknown} raw @param {string} at @returns {any[]} */
function list(raw,at){
  need(Array.isArray(raw)&&raw.length<=MAX,at+' NOT_LIST');
  return /** @type {any[]} */(raw);
}
/** @param {unknown} value @param {string} at */
const id=(value,at)=>need(typeof value==='string'&&ID.test(value),at+' INVALID_ID');
/** @param {unknown} value @param {string} at */
const sha=(value,at)=>need(typeof value==='string'&&SHA.test(value),at+' INVALID_SHA256');
/** @param {any[]} values @param {string} at */
const unique=(values,at)=>need(new Set(values).size===values.length,at+' DUPLICATE');
/** @param {unknown} value @param {string} at @returns {number} */
function time(value,at){
  try{return isoTimeMs(value,at);}catch{throw new RangeError('Review gate rejected: '+at+' INVALID_TIME');}
}
/** @param {unknown} raw @param {string} at */
function fields(raw,at){
  const values=list(raw,at);
  unique(values,at);
  need(values.every(f=>NOTICE_FIELDS.includes(f)),at+' FORBIDDEN_FIELD');
}
/**
 * 같은 원문을 가리키는 주소를 비교하기 위한 표기입니다. 조각(#)과 끝 빗금을 무시하고 질의 순서를 맞춥니다.
 * 공지 번호가 질의에 들어가므로 질의 값은 버리지 않습니다.
 * @param {unknown} raw @param {string} at @returns {string}
 */
function sourceKey(raw,at){
  need(typeof raw==='string'&&raw.length<=500&&URL.canParse(raw),at+' INVALID_URL');
  const url=new URL(/** @type {string} */(raw));
  need(url.protocol==='https:'&&!url.username&&!url.password,at+' INVALID_URL');
  url.searchParams.sort();
  return url.host+url.pathname.replace(/\/+$/,'')+'?'+url.searchParams;
}

/**
 * 검수 매니페스트의 형식과 시간 순서를 검사합니다. 권리·검수 판단은 원장과 대조하는 assertPublishable에서 합니다.
 * @param {unknown} raw @returns {ReviewManifest}
 */
export function checkReviewManifest(raw){
  const m=record(raw,['schemaVersion','synthetic','snapshotId','scopePolicyVersion','observedFrom','observedTo','builtAt','expiresAt','entries'],'manifest');
  need(m.schemaVersion===1,'manifest SCHEMA_VERSION');
  need(m.synthetic===true,'manifest REAL_DATA_DISABLED');
  id(m.snapshotId,'manifest.snapshotId');id(m.scopePolicyVersion,'manifest.scopePolicyVersion');
  const from=time(m.observedFrom,'manifest.observedFrom'),to=time(m.observedTo,'manifest.observedTo'),built=time(m.builtAt,'manifest.builtAt');
  need(from<=to&&to<=built&&built<time(m.expiresAt,'manifest.expiresAt'),'manifest TIME_ORDER');
  const entries=list(m.entries,'manifest.entries');
  const urls=entries.map((raw,i)=>{
    const at='manifest.entries['+i+']';
    const e=record(raw,['id','sha256','fields','source','rightsRecordId','reviewRecordId'],at);
    id(e.id,at+'.id');sha(e.sha256,at+'.sha256');id(e.rightsRecordId,at+'.rightsRecordId');id(e.reviewRecordId,at+'.reviewRecordId');
    fields(e.fields,at+'.fields');
    need(REQUIRED_FIELDS.every(f=>e.fields.includes(f)),at+'.fields MISSING_REQUIRED');
    const source=record(e.source,['url','checkedAt'],at+'.source');
    const checked=time(source.checkedAt,at+'.source.checkedAt');
    need(checked>=from&&checked<=to,at+'.source CHECKED_OUTSIDE_OBSERVATION');
    return sourceKey(source.url,at+'.source.url');
  });
  unique(entries.map(e=>e.id),'manifest.entries.id');
  unique(urls,'manifest.entries.source.url');
  return /** @type {ReviewManifest} */(m);
}

/**
 * 원장에 승인 판본으로 적는 매니페스트 전체의 해시입니다. 키 순서와 무관하지만 항목·필드 배열의 순서는 구분합니다.
 * @param {unknown} raw @returns {string}
 */
export function reviewManifestSha256(raw){
  return sha256Hex(canonicalJson(checkReviewManifest(raw)));
}

/** 검수 원장의 형식을 검사합니다. 원장이 없으면 거부합니다. @param {unknown} raw @returns {ReviewLedger} */
export function checkReviewLedger(raw){
  need(raw!==undefined&&raw!==null,'ledger UNAVAILABLE');
  const l=record(raw,['schemaVersion','synthetic','revision','policy','currentSnapshotId','currentManifestSha256','rights','reviews','withdrawals'],'ledger',['retiredSnapshotIds']);
  need(l.schemaVersion===1,'ledger SCHEMA_VERSION');
  need(l.synthetic===true,'ledger REAL_DATA_DISABLED');
  need(Number.isSafeInteger(l.revision)&&l.revision>=1,'ledger REVISION');
  const policy=record(l.policy,['current','allowedNoticeFields'],'ledger.policy');
  id(policy.current,'ledger.policy.current');fields(policy.allowedNoticeFields,'ledger.policy.allowedNoticeFields');
  // null은 발행할 판본이 없다는 뜻이며 긴급 중단 때도 씁니다.
  need((l.currentSnapshotId===null)===(l.currentManifestSha256===null),'ledger CURRENT_INCOMPLETE');
  if(l.currentSnapshotId!==null){
    id(l.currentSnapshotId,'ledger.currentSnapshotId');sha(l.currentManifestSha256,'ledger.currentManifestSha256');
  }
  if(Object.hasOwn(l,'retiredSnapshotIds')){
    const retired=list(l.retiredSnapshotIds,'ledger.retiredSnapshotIds');
    retired.forEach(value=>id(value,'ledger.retiredSnapshotIds'));
    unique(retired,'ledger.retiredSnapshotIds');
    need(!retired.includes(l.currentSnapshotId),'ledger SNAPSHOT_RETIRED');
  }
  for(const [i,raw] of list(l.rights,'ledger.rights').entries()){
    const at='ledger.rights['+i+']';
    const r=record(raw,['id','scopePolicyVersion','sourceKind','officialConfirmed','scope','status'],at);
    id(r.id,at+'.id');id(r.scopePolicyVersion,at+'.scopePolicyVersion');
    need(SOURCE_KINDS.includes(r.sourceKind),at+' SOURCE_KIND');
    // 직원 안내를 학교의 확정된 정책으로 적지 않습니다.
    need(r.officialConfirmed===(r.sourceKind==='institutional_policy_confirmed'),at+' OFFICIAL_MISMATCH');
    need(typeof r.scope==='string'&&!!r.scope.trim()&&r.scope.length<=500,at+' SCOPE');
    need(RIGHTS_STATUS.includes(r.status),at+' STATUS');
  }
  for(const [i,raw] of list(l.reviews,'ledger.reviews').entries()){
    const at='ledger.reviews['+i+']';
    const r=record(raw,['id','entryId','sha256','preparedBy','reviewedBy','reviewedAt','decision'],at);
    for(const key of ['id','entryId','preparedBy','reviewedBy'])id(r[key],at+'.'+key);
    sha(r.sha256,at+'.sha256');time(r.reviewedAt,at+'.reviewedAt');
    need(r.preparedBy.toLowerCase()!==r.reviewedBy.toLowerCase(),at+' NOT_INDEPENDENT');
    need(DECISIONS.includes(r.decision),at+' DECISION');
  }
  for(const [i,raw] of list(l.withdrawals,'ledger.withdrawals').entries()){
    const at='ledger.withdrawals['+i+']';
    const w=record(raw,['entryId','sourceUrl','reason','withdrawnAt'],at);
    id(w.entryId,at+'.entryId');id(w.reason,at+'.reason');
    sourceKey(w.sourceUrl,at+'.sourceUrl');time(w.withdrawnAt,at+'.withdrawnAt');
  }
  unique(l.rights.map(/** @param {RightsRecord} r */r=>r.id),'ledger.rights.id');
  unique(l.reviews.map(/** @param {ReviewRecord} r */r=>r.id),'ledger.reviews.id');
  return /** @type {ReviewLedger} */(l);
}

/**
 * 원장을 갱신할 때 이전 검수·철회 기록이 지워지거나 바뀌지 않았는지 확인합니다. 새 기록은 뒤에 추가만 할 수 있습니다.
 * @param {unknown} previousRaw 현재 원장 @param {unknown} nextRaw 갱신 후보 @returns {true}
 */
export function assertLedgerUpdate(previousRaw,nextRaw){
  const previous=checkReviewLedger(previousRaw),next=checkReviewLedger(nextRaw);
  need(next.revision===previous.revision+1,'ledger REVISION_NOT_NEXT');
  // 내용이 바뀐 매니페스트는 새 판본 ID로 승인합니다.
  need(next.currentSnapshotId!==previous.currentSnapshotId||next.currentManifestSha256===previous.currentManifestSha256,'ledger SNAPSHOT_ID_REUSED');
  // OFF나 신판으로 전환하면 이전 공개판을 폐기 이력에 남깁니다.
  const retired=[...(previous.retiredSnapshotIds??[])];
  if(previous.currentSnapshotId!==null&&previous.currentSnapshotId!==next.currentSnapshotId)
    retired.push(previous.currentSnapshotId);
  need(canonicalJson(next.retiredSnapshotIds??[])===canonicalJson(retired),'ledger RETIRED_HISTORY');
  for(const key of /** @type {const} */(['reviews','withdrawals']))
    need(canonicalJson(next[key].slice(0,previous[key].length))===canonicalJson(previous[key]),'ledger.'+key+' HISTORY_CHANGED');
  for(const old of previous.rights){
    const now=next.rights.find(r=>r.id===old.id);
    need(!!now&&canonicalJson({...now,status:''})===canonicalJson({...old,status:''}),'ledger.rights HISTORY_CHANGED');
    // 막거나 보류한 권리 판단은 같은 기록에서 되살리지 않고 새 기록으로 다시 검수합니다.
    need(now.status===old.status||old.status==='allowed_candidate','ledger.rights REOPENED');
  }
  return true;
}

/** 매니페스트의 각 항목을 원장의 현행 정책·권리·검수·철회 기록과 대조합니다.
 * @param {ReviewManifest} m @param {ReviewLedger} l @param {number} asOf */
function checkAgainstLedger(m,l,asOf){
  need(m.scopePolicyVersion===l.policy.current,'manifest POLICY_NOT_CURRENT');
  const built=time(m.builtAt,'manifest.builtAt');
  need(built<=asOf,'manifest BUILT_AFTER_AS_OF');
  const withdrawnIds=new Set(l.withdrawals.map(w=>w.entryId));
  const withdrawnUrls=new Set(l.withdrawals.map(w=>sourceKey(w.sourceUrl,'ledger.withdrawals.sourceUrl')));
  const rights=new Map(l.rights.map(r=>[r.id,r]));
  const reviews=new Map(l.reviews.map(r=>[r.id,r]));
  const latest=latestReviews(l);
  m.entries.forEach((e,i)=>{
    const at='manifest.entries['+i+']';
    // 철회한 공지는 같은 원문을 새 ID로 다시 등록해도 막습니다.
    need(!withdrawnIds.has(e.id)&&!withdrawnUrls.has(sourceKey(e.source.url,at+'.source.url')),at+' WITHDRAWN');
    need(e.fields.every(f=>l.policy.allowedNoticeFields.includes(f)),at+' FIELD_NOT_ALLOWED');
    const right=rights.get(e.rightsRecordId);
    need(!!right&&right.status==='allowed_candidate'&&right.scopePolicyVersion===l.policy.current,at+' RIGHTS_NOT_ALLOWED');
    const review=reviews.get(e.reviewRecordId);
    need(!!review&&review.entryId===e.id&&review.sha256===e.sha256,at+' REVIEW_MISMATCH');
    need(review.decision==='approved'&&latest.get(e.id+' '+e.sha256)===review,at+' REVIEW_NOT_APPROVED');
    const reviewed=time(review.reviewedAt,at+'.reviewedAt');
    need(reviewed>=time(e.source.checkedAt,at+'.source.checkedAt')&&reviewed<=built,at+' REVIEW_TIME');
  });
}
/** 같은 행 내용에 대한 마지막 검수 기록. 원장은 추가만 하므로 뒤에 있는 기록이 최신입니다.
 * @param {ReviewLedger} l @returns {Map<string,ReviewRecord>} */
function latestReviews(l){
  return new Map(l.reviews.map(r=>[r.entryId+' '+r.sha256,r]));
}
/** 공개판 코어(#145)의 매니페스트 입력으로 바꿉니다. @param {ReviewManifest} m @param {ReviewLedger} l */
function snapshotManifest(m,l){
  return {snapshotId:m.snapshotId,policyVersion:m.scopePolicyVersion,builtAt:m.builtAt,observedFrom:m.observedFrom,observedTo:m.observedTo,
    entries:m.entries.map(({id,sha256})=>({id,sha256})),withdrawn:[...new Set(l.withdrawals.map(w=>w.entryId))]};
}

/**
 * 발행 직전 관문입니다. 공개판·매니페스트를 최신 원장과 대조하고 하나라도 어긋나면 오류를 던집니다.
 * @param {{snapshot:unknown,manifest:unknown,ledger:unknown,asOf:string}} input ledger는 복원 대상과 별도로 읽은 최신 원장
 * @returns {true}
 */
export function assertPublishable({snapshot,manifest,ledger,asOf}){
  const l=checkReviewLedger(ledger),m=checkReviewManifest(manifest);
  need(m.snapshotId===l.currentSnapshotId,'manifest SNAPSHOT_NOT_CURRENT');
  // 판본 ID가 같아도 승인한 매니페스트에서 행을 빼거나 출처·시각을 바꾸면 거부합니다.
  need(reviewManifestSha256(m)===l.currentManifestSha256,'manifest NOT_APPROVED_CONTENT');
  need(time(asOf,'asOf')<time(m.expiresAt,'manifest.expiresAt'),'manifest EXPIRED');
  checkAgainstLedger(m,l,time(asOf,'asOf'));
  assertPublicSnapshot(snapshot,{asOf,manifest:snapshotManifest(m,l)});
  const s=/** @type {{kind:string,rows:Record<string,string>[]}} */(snapshot);
  need(s.kind==='notice','snapshot KIND');
  const entries=new Map(m.entries.map(e=>[e.id,e]));
  s.rows.forEach((row,i)=>{
    const e=/** @type {ReviewEntry} */(entries.get(row.id));
    need(canonicalJson(Object.keys(row).sort())===canonicalJson([...e.fields].sort()),'snapshot.rows['+i+'] FIELDS_MISMATCH');
    need(row.sourceUrl===e.source.url,'snapshot.rows['+i+'] SOURCE_MISMATCH');
  });
  return true;
}

/**
 * 검수된 공지 행으로 공개판을 만들고 발행 관문까지 통과한 결과만 돌려줍니다. 누락·불일치 행이 있으면 거부합니다.
 * @param {{rows:unknown,manifest:unknown,ledger:unknown,asOf:string}} input
 */
export function buildReviewedSnapshot({rows,manifest,ledger,asOf}){
  const l=checkReviewLedger(ledger),m=checkReviewManifest(manifest);
  const built=buildPublicSnapshot({kind:'notice',rows,manifest:snapshotManifest(m,l),asOf});
  need(built.status==='READY','snapshot INCOMPLETE');
  assertPublishable({snapshot:built.snapshot,manifest:m,ledger:l,asOf});
  return /** @type {NonNullable<typeof built.snapshot>} */(built.snapshot);
}

/**
 * 공지 행과 검수 원장으로 매니페스트를 만듭니다. 정책판본은 원장의 현행 값, 검수 기록은 같은 내용의 마지막 승인만 씁니다.
 * 만든 뒤 원장의 currentSnapshotId와 currentManifestSha256을 새 판본으로 갱신해야 발행 관문을 통과합니다.
 * @param {{snapshotId:string,observedFrom:string,observedTo:string,builtAt:string,expiresAt:string,items:{row:Record<string,string>,checkedAt:string,rightsRecordId:string}[],ledger:unknown}} input
 * @returns {ReviewManifest}
 */
export function buildReviewManifest({snapshotId,observedFrom,observedTo,builtAt,expiresAt,items,ledger}){
  const l=checkReviewLedger(ledger),latest=latestReviews(l);
  const entries=list(items,'items').map((raw,i)=>{
    const at='items['+i+']';
    const {row,checkedAt,rightsRecordId}=record(raw,['row','checkedAt','rightsRecordId'],at);
    need(!!row&&typeof row==='object'&&!Array.isArray(row),at+'.row NOT_OBJECT');
    const sha256=metadataRowSha256(row),review=latest.get(row.id+' '+sha256);
    need(review?.decision==='approved',at+' REVIEW_NOT_APPROVED');
    return {id:row.id,sha256,fields:Object.keys(row).sort(),source:{url:row.sourceUrl,checkedAt},rightsRecordId,reviewRecordId:review.id};
  }).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  const m=checkReviewManifest({schemaVersion:1,synthetic:true,snapshotId,scopePolicyVersion:l.policy.current,observedFrom,observedTo,builtAt,expiresAt,entries});
  checkAgainstLedger(m,l,time(m.builtAt,'manifest.builtAt'));
  // 금지 제목·출처 도메인 등 행 규칙은 공개판 코어의 기존 검사를 그대로 씁니다.
  buildPublicSnapshot({kind:'notice',rows:items.map(item=>item.row),manifest:snapshotManifest(m,l),asOf:m.builtAt});
  return m;
}

/**
 * 발행할 때마다 원장을 새로 읽어 관문을 통과시킵니다. 읽기 실패·빈 응답·잘못된 JSON이면 발행을 막습니다.
 * 읽기 함수의 오류 내용은 주소나 인증 정보를 담을 수 있으므로 밖으로 전달하지 않습니다.
 * @param {{snapshot:unknown,manifest:unknown,asOf:string,readLedger:()=>Promise<string>}} input readLedger는 최신 원장의 JSON 본문을 돌려주는 함수
 * @returns {Promise<true>}
 */
export async function assertPublishableFromSource({snapshot,manifest,asOf,readLedger}){
  let ledger;
  try{ledger=JSON.parse(await readLedger());}
  catch{throw new RangeError('Review gate rejected: ledger UNAVAILABLE');}
  return assertPublishable({snapshot,manifest,ledger,asOf});
}
