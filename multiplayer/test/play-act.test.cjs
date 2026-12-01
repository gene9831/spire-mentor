const {test} = require('node:test');
const assert = require('node:assert/strict');
const {drive} = require('./play-act.cjs');

for (const [count, seed] of [[2,'SPIRE18'], [3,'LANPARTY'], [4,'SPIRE18']]) {
  test(count+' players clear the first boss and all reach the next act map', () => {
    const result = drive(count,seed);
    assert.equal(result.boss.type,'Boss');
    assert.deepEqual(result.final,{act:2,decision:'map_select'});
    assert.ok(result.history.every(([seat]) => seat >= 0 && seat < count));
  });
}
