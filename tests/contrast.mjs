import {test} from 'node:test';
import assert from 'node:assert/strict';
import {accentPalette,contrast} from '../extension/contrast.js';

const rgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
test('custom colors keep text readable on solid fills and tinted surfaces',()=>{
  for(const sample of ['#000000','#ffffff','#ff0000','#00ff00','#0000ff','#ff00ff','#777777']){
    const palette=accentPalette(sample);
    const raw=rgb(sample);
    assert(contrast(raw,rgb(palette.onFill))>=4.5,sample);
    for(const [mode,base] of [['light','#eaece5'],['dark','#2b322d']]){
      const surface=rgb(base).map((value,index)=>Math.round(value*.77+raw[index]*.23));
      assert(contrast(surface,rgb(palette[mode]))>=4.5,`${sample} in ${mode}`);
    }
  }
});
