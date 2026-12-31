import {closeSync,openSync,readFileSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';
import {finishNoticeRequest,reserveNoticeRequest} from '../../scripts/notice-request-budget.mjs';

// Test-only storage to verify independent processes and persistence without a real database.
const [path,operation]=process.argv.slice(2);
const store={
  async read(){
    const snapshot=JSON.parse(readFileSync(path,'utf8'));
    if(operation==='race'){
      const proceed=new Promise(resolve=>process.once('message',resolve));
      process.send('READ');
      await proceed;
    }
    return snapshot;
  },
  async compareAndSwap(expected,next){
    const lock=path+'.lock';
    let owner;
    try{owner=openSync(lock,'wx');}
    catch(error){if(error.code==='EEXIST')return false;throw error;}
    try{
      if(JSON.parse(readFileSync(path,'utf8')).revision!==expected)return false;
      writeFileSync(path+'.next',JSON.stringify(next));
      renameSync(path+'.next',path);
      return true;
    }finally{
      closeSync(owner);
      unlinkSync(lock);
    }
  },
};
const request={sourceId:'SYN-A',runId:'SYN-RUN',kind:'list'};
const policyVersion='SYN-POLICY';
if(operation==='race'||operation==='restart'){
  const result=await reserveNoticeRequest({store,request,policyVersion,sourceIds:['SYN-A'],
    at:operation==='race'?'2026-12-29T09:00:00+09:00':'2026-12-29T09:01:00+09:00'});
  process.send(result);
}else if(operation==='finish'){
  const result=await finishNoticeRequest({store,reservation:{status:'RESERVED',revision:2,policyVersion},
    at:'2026-12-29T09:00:05+09:00',outcome:'error'});
  process.send(result);
}else throw new Error('Unknown test operation');
process.disconnect();
