// Offline policy evaluation. An authorized caller must reserve a request atomically
// in a shared durable ledger and pass the separate collection gate before sending it.
import {isoTimeMs} from '../js/academic/core/iso-time.mjs';

const ID=/^[A-Za-z0-9_.:-]{1,120}$/;
const MIN_GAP_MS=15000;
const MAX_DAILY_REQUESTS=12;
const MAX_DAILY_DETAILS=10;
const MAX_RUN_REQUESTS=50;
const kstDay=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'});

function requireId(value,label){
  if(typeof value!=='string'||!ID.test(value))throw new RangeError('Invalid '+label);
}

function checkRequest(value){
  if(!value||!['list','detail'].includes(value.kind))throw new RangeError('Invalid notice request');
  requireId(value.sourceId,'sourceId');
  requireId(value.runId,'runId');
  if(value.kind==='detail')requireId(value.noticeId,'noticeId');
  else if(value.noticeId!==undefined)throw new RangeError('Invalid list noticeId');
}

// Dates and request counts come from the ledger, including failed and in-flight reservations.
export function evaluateNoticeBudget({at,request,ledger,policyVersion,sourceIds}){
  checkRequest(request);
  requireId(policyVersion,'policyVersion');
  if(!Array.isArray(sourceIds)||sourceIds.length<1||sourceIds.length>2||new Set(sourceIds).size!==sourceIds.length)
    throw new RangeError('Invalid approved sources');
  for(const id of sourceIds)requireId(id,'approved sourceId');
  const now=isoTimeMs(at,'at');
  if(!ledger||ledger.policyVersion!==policyVersion||!Array.isArray(ledger.requests))
    return 'LEDGER_UNAVAILABLE';

  const day=kstDay.format(now);
  const startedToday=[];
  let lastStart=-Infinity;
  let lastFinish=-Infinity;
  let active=false;
  let errorToday=false;
  for(const row of ledger.requests){
    checkRequest(row);
    const start=isoTimeMs(row.startedAt,'startedAt');
    if(start>now||start-lastStart<MIN_GAP_MS||start<lastFinish||active)
      throw new RangeError('Invalid notice ledger order');
    lastStart=start;
    if(row.finishedAt===null&&row.outcome===null)active=true;
    else{
      const finish=isoTimeMs(row.finishedAt,'finishedAt');
      if(finish<start||finish>now||!['ok','error'].includes(row.outcome))
        throw new RangeError('Invalid notice ledger result');
      if(row.kind==='list'&&row.outcome==='ok'){
        if(!Array.isArray(row.observedNoticeIds)||new Set(row.observedNoticeIds).size!==row.observedNoticeIds.length)
          throw new RangeError('Invalid observed notice IDs');
        for(const id of row.observedNoticeIds)requireId(id,'observed noticeId');
      }
      lastFinish=finish;
      if(row.outcome==='error'&&(kstDay.format(start)===day||kstDay.format(finish)===day))errorToday=true;
    }
    if(kstDay.format(start)===day)startedToday.push(row);
  }

  if(!sourceIds.includes(request.sourceId))return 'SOURCE_NOT_APPROVED';
  if(errorToday)return 'ERROR_TODAY';
  if(active)return 'REQUEST_IN_FLIGHT';
  if(now-lastStart<MIN_GAP_MS)return 'MINIMUM_INTERVAL';
  if(startedToday.some(row=>row.runId!==request.runId))return 'DAILY_RUN_LIMIT';
  if(ledger.requests.filter(row=>row.runId===request.runId).length>=MAX_RUN_REQUESTS)return 'RUN_REQUEST_LIMIT';
  if(startedToday.length>=MAX_DAILY_REQUESTS)return 'DAILY_REQUEST_LIMIT';

  const sourceToday=startedToday.filter(row=>row.sourceId===request.sourceId);
  if(request.kind==='list'){
    return sourceToday.some(row=>row.kind==='list')?'DAILY_LIST_LIMIT':'WITHIN_BUDGET';
  }
  const wasListedBefore=ledger.requests.some(row=>row.sourceId===request.sourceId&&
    row.kind==='list'&&row.outcome==='ok'&&kstDay.format(isoTimeMs(row.finishedAt,'finishedAt'))<day);
  if(!wasListedBefore)return 'BASELINE_ONLY';
  const list=sourceToday.find(row=>row.kind==='list'&&row.outcome==='ok');
  if(!list)return 'LIST_REQUIRED';
  if(!list.observedNoticeIds.includes(request.noticeId))return 'NOTICE_NOT_IN_LIST';
  if(ledger.requests.some(row=>row!==list&&row.sourceId===request.sourceId&&
    row.kind==='list'&&row.outcome==='ok'&&row.observedNoticeIds.includes(request.noticeId)))
    return 'NOTICE_ALREADY_OBSERVED';
  if(ledger.requests.some(row=>row.sourceId===request.sourceId&&row.noticeId===request.noticeId))
    return 'DETAIL_ALREADY_REQUESTED';
  if(startedToday.filter(row=>row.kind==='detail').length>=MAX_DAILY_DETAILS)return 'DAILY_DETAIL_LIMIT';
  return 'WITHIN_BUDGET';
}

/**
 * Reserve a slot before the caller sends a request. The store must atomically
 * replace the shared ledger only when its persisted revision matches the
 * supplied revision. It must persist the write before reporting success.
 */
export async function reserveNoticeRequest({store,at,request,policyVersion,sourceIds}){
  const ledger=await store.read();
  if(!Number.isSafeInteger(ledger?.revision)||ledger.revision<1||ledger.revision===Number.MAX_SAFE_INTEGER)
    return {status:'LEDGER_UNAVAILABLE'};
  const status=evaluateNoticeBudget({at,request,ledger,policyVersion,sourceIds});
  if(status!=='WITHIN_BUDGET')return {status};

  const revision=ledger.revision+1;
  const {kind,runId,sourceId,noticeId}=request;
  const entry={kind,runId,sourceId,...(kind==='detail'?{noticeId}:{}),
    startedAt:at,finishedAt:null,outcome:null};
  const written=await store.compareAndSwap(ledger.revision,{
    ...ledger,revision,requests:[...ledger.requests,entry],
  });
  if(written!==true)return {status:'LEDGER_CHANGED'};
  return {status:'RESERVED',revision,policyVersion};
}

/**
 * Complete only the currently reserved request. On write failure the reservation
 * remains in flight and further requests stay blocked until reconciliation.
 */
export async function finishNoticeRequest({store,reservation,at,outcome,observedNoticeIds}){
  const ledger=await store.read();
  if(reservation?.status!=='RESERVED'||ledger?.revision!==reservation.revision||
    ledger.policyVersion!==reservation.policyVersion||!Array.isArray(ledger.requests))
    return {status:'RESERVATION_NOT_CURRENT'};
  const entry=ledger.requests.at(-1);
  if(entry?.finishedAt!==null||entry?.outcome!==null)return {status:'RESERVATION_NOT_CURRENT'};
  if(ledger.revision===Number.MAX_SAFE_INTEGER||!['ok','error'].includes(outcome)||
    isoTimeMs(at,'finishedAt')<isoTimeMs(entry.startedAt,'startedAt'))
    throw new RangeError('Invalid notice reservation result');

  let result={...entry,outcome,finishedAt:at};
  if(entry.kind==='list'&&outcome==='ok'){
    if(!Array.isArray(observedNoticeIds)||new Set(observedNoticeIds).size!==observedNoticeIds.length)
      throw new RangeError('Invalid observed notice IDs');
    for(const id of observedNoticeIds)requireId(id,'observed noticeId');
    result={...result,observedNoticeIds:[...observedNoticeIds]};
  }else if(observedNoticeIds!==undefined){
    throw new RangeError('Unexpected observed notice IDs');
  }

  const written=await store.compareAndSwap(ledger.revision,{
    ...ledger,revision:ledger.revision+1,requests:[...ledger.requests.slice(0,-1),result],
  });
  return {status:written===true?'RECORDED':'LEDGER_CHANGED'};
}
