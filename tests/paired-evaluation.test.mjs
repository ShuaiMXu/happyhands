import test from 'node:test';
import assert from 'node:assert/strict';
import {schedule,patch} from '../scripts/evaluation/experiment.mjs';
import {consumption} from '../scripts/evaluation/results.mjs';

test('the matched experiment includes three independent rounds per case and arm',()=>{
  const rows=schedule();
  assert.equal(rows.length,18);
  for(const id of ['date','scroll'])for(const arm of ['direct','light','full']){
    assert.deepEqual(rows.filter(r=>r.id===id&&r.arm===arm).map(r=>r.round),[1,2,3]);
  }
});
test('a proposed edit is literal, uniquely anchored and may leave the original untouched',()=>{
  assert.equal(patch('x',[]),'x');
  assert.equal(patch('xyz',[{from:'y',to:'$&'}]),'x$&z');
  for(const from of ['x','y',''])assert.throws(()=>patch('xx',[{from,to:'z'}]),/anchor/);
});
test('unobserved receipts remain unknown and cached inputs are split out',()=>{
  const usage=consumption([null,{input_tokens:2,cached_input_tokens:4,output_tokens:1},
    {input_tokens:20,cached_input_tokens:15,output_tokens:4}]);
  assert.deepEqual(usage,{calls:3,unknown:2,input:20,cached:15,uncached:5,output:4,billed:null});
});
