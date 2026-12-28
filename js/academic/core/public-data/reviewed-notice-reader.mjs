// @ts-check
/**
 * #44의 합성 검수 매니페스트를 공개판·검색 계약으로 투영합니다.
 *
 * 김채윤 #42가 제공하는 매니페스트의 scopePolicyVersion과 withdrawals[].entryId만
 * #145 공개판 계약의 policyVersion·withdrawn[]으로 매핑합니다. 실제 원장·자료 연결은
 * 이 모듈에 없으며, 호출자는 최신 관문을 통과한 공개판과 원장을 먼저 주입해야 합니다.
 * 화면 계약은 공개 메타데이터의 category를 student-notices.js가 소비하는 type으로
 * 투영합니다. category 자체를 바꾸거나 원문을 복제하지 않습니다.
 */
import {assertPublicSnapshot,metadataRowSha256} from './public-snapshot.mjs';
import {searchMetadata} from '../search/metadata-search.mjs';

const ID=/^[A-Za-z0-9_.:-]{1,120}$/;
const SHA=/^[0-9a-f]{64}$/;
const REQUIRED=['id','title','publishedDate','category','campus','sourceUrl'];
const TYPES=new Set(['MAJOR','COURSE','GRAD','OTHER']);

function need(ok,rule){if(!ok)throw new RangeError('Notice reader rejected: '+rule);}
function id(value,at){need(typeof value==='string'&&ID.test(value),at+' INVALID_ID');}
function sha(value,at){need(typeof value==='string'&&SHA.test(value),at+' INVALID_SHA256');}
function object(value,at){need(!!value&&typeof value==='object'&&!Array.isArray(value),at+' NOT_OBJECT');return value;}

/**
 * #42 review-gate 출력의 합성 필드만 #145 공개판 입력으로 변환합니다.
 * @param {{schemaVersion:1,synthetic:true,snapshotId:string,scopePolicyVersion:string,observedFrom:string,observedTo:string,builtAt:string,expiresAt:string,entries:Array<{id:string,sha256:string,fields:string[],source:{url:string,checkedAt:string},rightsRecordId:string,reviewRecordId:string}>}} manifest
 * @param {Array<{entryId:string}>} withdrawals 최신 원장의 철회 항목
 */
export function mapReviewManifestToSnapshotManifest(manifest,withdrawals){
  object(manifest,'manifest');
  need(manifest.schemaVersion===1&&manifest.synthetic===true,'manifest NOT_SYNTHETIC');
  id(manifest.snapshotId,'manifest.snapshotId');
  id(manifest.scopePolicyVersion,'manifest.scopePolicyVersion');
  need(Array.isArray(manifest.entries),'manifest.entries NOT_LIST');
  need(Array.isArray(withdrawals),'withdrawals NOT_LIST');
  const entries=manifest.entries.map((entry,i)=>{
    object(entry,'manifest.entries['+i+']');
    id(entry.id,'manifest.entries['+i+'].id');
    sha(entry.sha256,'manifest.entries['+i+'].sha256');
    need(Array.isArray(entry.fields)&&REQUIRED.every(field=>entry.fields.includes(field)),
      'manifest.entries['+i+'].fields MISSING_REQUIRED');
    object(entry.source,'manifest.entries['+i+'].source');
    need(typeof entry.source.url==='string'&&typeof entry.source.checkedAt==='string',
      'manifest.entries['+i+'].source INVALID');
    return {id:entry.id,sha256:entry.sha256};
  });
  const withdrawn=withdrawals.map((entry,i)=>{
    object(entry,'withdrawals['+i+']');
    id(entry.entryId,'withdrawals['+i+'].entryId');
    return entry.entryId;
  });
  need(new Set(entries.map(entry=>entry.id)).size===entries.length,'manifest.entries DUPLICATE');
  need(new Set(withdrawn).size===withdrawn.length,'withdrawals DUPLICATE');
  return {
    snapshotId:manifest.snapshotId,
    policyVersion:manifest.scopePolicyVersion,
    builtAt:manifest.builtAt,
    observedFrom:manifest.observedFrom,
    observedTo:manifest.observedTo,
    entries,
    withdrawn,
  };
}

/** category는 저장 계약을 유지하고 화면에서만 네 가지 type으로 투영합니다. */
export function projectNoticeType(category){
  need(typeof category==='string'&&category.length<=100,'category INVALID');
  const normalized=category.toUpperCase();
  if(normalized.includes('MAJOR'))return 'MAJOR';
  if(normalized.includes('COURSE'))return 'COURSE';
  if(normalized.includes('GRAD')||normalized.includes('GRADE'))return 'GRAD';
  return 'OTHER';
}

/**
 * 검수·해시·철회 검사를 통과한 공지 공개판을 검색하고 화면 DTO로 투영합니다.
 * @param {{snapshot:unknown,reviewManifest:unknown,withdrawals:Array<{entryId:string}>,asOf:string,query?:string,category?:string,limit?:number}}
 */
export function searchReviewedNotices({snapshot,reviewManifest,withdrawals,asOf,query='',category='ALL',limit=20}){
  const manifestInput=/** @type {Parameters<typeof mapReviewManifestToSnapshotManifest>[0]} */(reviewManifest);
  object(manifestInput,'manifest');
  const asOfMs=Date.parse(asOf),expiresMs=Date.parse(manifestInput.expiresAt),builtMs=Date.parse(manifestInput.builtAt);
  need(Number.isFinite(asOfMs)&&Number.isFinite(expiresMs)&&Number.isFinite(builtMs),'manifest INVALID_TIME');
  need(builtMs<expiresMs,'manifest EXPIRY_ORDER');
  need(asOfMs<expiresMs,'manifest EXPIRED');
  const manifest=mapReviewManifestToSnapshotManifest(manifestInput,withdrawals);
  assertPublicSnapshot(snapshot,{asOf,manifest});
  const value=/** @type {{kind:string,rows:Record<string,string>[]}} */(snapshot);
  need(value.kind==='notice','snapshot KIND');
  const result=searchMetadata({kind:'notice',query,category,rows:value.rows,limit});
  if(result.status!=='OK')return {status:result.status,hits:[],meta:{snapshotId:manifest.snapshotId,policyVersion:manifest.policyVersion,builtAt:manifest.builtAt}};
  const hits=result.hits.map(row=>{
    id(row.id,'row.id');
    need(typeof row.title==='string'&&typeof row.publishedDate==='string'&&typeof row.sourceUrl==='string',
      'row NOTICE_FIELDS');
    need(metadataRowSha256(row)===manifest.entries.find(entry=>entry.id===row.id)?.sha256,
      'row HASH_MISMATCH');
    const type=projectNoticeType(row.category);
    need(TYPES.has(type),'row TYPE');
    return {id:row.id,title:row.title,publishedDate:row.publishedDate,sourceUrl:row.sourceUrl,type};
  });
  return {status:'OK',hits,meta:{snapshotId:manifest.snapshotId,policyVersion:manifest.policyVersion,builtAt:manifest.builtAt}};
}
