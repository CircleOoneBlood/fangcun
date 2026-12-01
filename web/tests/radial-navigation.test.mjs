import test from 'node:test';
import assert from 'node:assert/strict';
import {dragPage,snapPage,numberArcPose} from '../src/radial-model.js';
test('a gesture can reverse fully before release without committing neighbors',()=>{
 assert.equal(snapPage(dragPage(3,-80,12,40),12),5);
 assert.equal(dragPage(3,0,12,40),3);
 assert.equal(snapPage(dragPage(3,40,12,40),12),2);
});
test('first and last slide have bounded resistance, never wrap',()=>{
 assert.ok(dragPage(0,10000,12)>-.19);
 assert.equal(snapPage(dragPage(0,10000,12),12),0);
 assert.ok(dragPage(11,-10000,12)<11.19);
 assert.equal(snapPage(dragPage(11,-10000,12),12),11);
 assert.equal(snapPage(100,1),0);
});
test('numbers form a symmetric arc and remain upright at the center',()=>{
 const a=numberArcPose(2,3),b=numberArcPose(4,3),c=numberArcPose(3,3);
 assert.equal(a.x,-b.x);assert.equal(a.y,b.y);assert.equal(a.rotate,-b.rotate);
 assert.equal(c.x,0);assert.equal(c.y,0);assert.equal(c.rotate,0);assert.equal(c.opacity,1);
});
