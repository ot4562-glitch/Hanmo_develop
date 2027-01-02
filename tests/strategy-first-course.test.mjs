import assert from 'node:assert/strict';
import test from 'node:test';
import {bestOrdersByFirst,simulate} from '../js/strategy-engine.mjs';

function* permutations(indices){
  if(!indices.length){
    yield [];
    return;
  }
  for(const index of indices){
    for(const suffix of permutations(indices.filter(other=>other!==index)))yield [index,...suffix];
  }
}

test('each fixed-first order maximizes rank-weighted selection score',()=>{
  let state=260;
  for(let n=2;n<=6;n++){
    const indices=Array.from({length:n},(_,index)=>index);
    const weights=indices.map(index=>n-index);
    for(let example=0;example<3;example++){
      const probabilities=indices.map(()=>indices.map(()=>{
        state=(Math.imul(state,1664525)+1013904223)>>>0;
        return (state>>>24)/256;
      }));
      const score=order=>order.reduce((sum,index,slot)=>sum+weights[index]*probabilities[index][slot],0);
      const baseline=[...permutations(indices)];
      const orders=bestOrdersByFirst(weights,probabilities);
      assert.equal(orders.length,n);
      for(const [first,order] of orders.entries()){
        assert.equal(order[0],first);
        assert.deepEqual([...order].sort((a,b)=>a-b),indices);
        assert.equal(score(order),Math.max(...baseline.filter(item=>item[0]===first).map(score)));
      }
    }
  }
});

const input={
  courses:[
    {id:'A',name:'Core',rank:1,capacity:2,rivals:9},
    {id:'B',name:'Elective',rank:2,capacity:10,rivals:15},
    {id:'C',name:'Lab',rank:3,capacity:3,rivals:0},
  ],
  seed:434,trials:100,startDelayMs:0,actionMs:525,jitterMs:50,
};

test('comparison retains existing output and evaluates the recommended order identically',()=>{
  const {firstCourseComparisons,...baseline}=simulate(input,{compareFirstCourses:true});
  assert.deepEqual(baseline,simulate(input));
  assert.deepEqual(firstCourseComparisons.map(row=>row.order[0]),input.courses.map(course=>course.name));
  const recommended=firstCourseComparisons.filter(row=>row.recommended);
  assert.equal(recommended.length,1);
  assert.deepEqual(recommended[0].order,baseline.order);
  assert.equal(recommended[0].allWins,baseline.allWins);
  assert.ok(Math.abs(recommended[0].expectedCourses-baseline.expectedCourses)<1e-12);
  assert.ok(new Set(firstCourseComparisons.map(row=>row.allWins)).size>1);
  for(const row of firstCourseComparisons){
    assert.deepEqual([...row.order].sort(),['Core','Elective','Lab']);
    assert.ok(row.allWins>=0&&row.allWins<=input.trials);
    assert.ok(row.expectedCourses>=row.allWins/input.trials*input.courses.length);
    assert.ok(row.expectedCourses<=input.courses.length);
  }
});

test('tied guaranteed orders preserve the exact recommendation and all succeed',()=>{
  const courses=input.courses.map(course=>({...course,rivals:0})).reverse();
  const result=simulate({...input,courses},{compareFirstCourses:true});
  assert.equal(result.guaranteed,true);
  assert.deepEqual(result.firstCourseComparisons.find(row=>row.recommended).order,result.order);
  for(const row of result.firstCourseComparisons){
    assert.equal(row.allWins,input.trials);
    assert.equal(row.expectedCourses,courses.length);
  }
});
