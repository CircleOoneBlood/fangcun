import test from 'node:test';
import assert from 'node:assert/strict';
import {PLOTLY_MIME,plotlyPayload,plotlySpec} from '../src/plotly-output.js';

test('recognizes Plotly bundles even when a static fallback exists',()=>{
 const figure={data:[{type:'scatter3d',x:[1],y:[2],z:[3]}]};
 assert.equal(plotlyPayload({data:{[PLOTLY_MIME]:figure,'text/plain':'fallback'},resources:{'image/png':'image.png'}}),figure);
 assert.equal(plotlyPayload({data:{[PLOTLY_MIME]:'<script>bad</script>'}}),null);
 assert.equal(plotlyPayload({data:{[PLOTLY_MIME]:{data:'invalid'}}}),null);
 assert.equal(plotlyPayload({resources:{'image/png':'image.png'}}),null);
});
test('interaction never mutates the saved bundle',()=>{
 const value={data:[{x:[1,2]}],layout:{scene:{camera:{eye:{x:1,y:2,z:3}}},width:2000,height:600}};
 const copy=structuredClone(value),spec=plotlySpec(value);
 spec.data[0].x[0]=42;spec.layout.scene.camera.eye.x=99;
 assert.deepEqual(value,copy);
 assert.equal(spec.layout.width,undefined);
 assert.equal(spec.layout.height,600);
 assert.equal(spec.config.scrollZoom,true);
 assert.equal(spec.config.showLink,false);
 assert.ok(spec.config.modeBarButtonsToRemove.includes('sendChartToCloud'));
});
test('bad output dimensions cannot collapse or expand the page unboundedly',()=>{
 for(const [height,expected] of [[0,240],[-12,240],[100000,1200],['invalid',520]]){
  assert.equal(plotlySpec({data:[],layout:{height}}).layout.height,expected);
 }
});
