import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
const pathSource=html.slice(html.indexOf('        function isPath('),html.indexOf('        function updateOffScreenCanvas('));
const physicsSource=html.slice(html.indexOf('        function updateRobotPhysics('),html.indexOf('        // --- Area Logic Functions ---'));
function sandbox(rows){
  const ctx={grid:rows,LABYRINTH_WIDTH:rows[0].length,LABYRINTH_HEIGHT:rows.length,
    ROBOT_TRACK_DISTANCE:20,MAX_SPEED:1,SPEED_UP:1,portalSystem:null};
  vm.createContext(ctx);
  vm.runInContext(`${pathSource}\n${physicsSource}`,ctx);
  return ctx;
}
function robot(x,y,angle=0){return {x,y,angle,left_track_offset:0,right_track_offset:0,has_battery:false};}
const full=Array.from({length:8},(_,y)=>Array.from({length:8},(_,x)=>(x===4&&y===4)?1:0));
test('isPath converts continuous positions to integer grid indices',()=>{
  const ctx=sandbox(full);
  assert.equal(ctx.isPath(4.25,4.75),false);
  assert.equal(ctx.isPath(3.25,4.75),true);
  assert.equal(ctx.isPath(8,3),false);
  assert.equal(ctx.isPath(-0.01,1),false);
  assert.equal(ctx.isPath(NaN,1),false);
});
test('movement slides beside a solid grid cell rather than entering it',()=>{
  const ctx=sandbox(full),r=robot(3.4,4.5);
  ctx.updateRobotPhysics(r,{left_engine:1,right_engine:1});
  assert.ok(r.x<4 && r.x>=3);
  assert.equal(r.y,4.5);
});
test('robot cannot move outside the world bounds',()=>{
  const ctx=sandbox(full),r=robot(7.7,2.5);
  ctx.updateRobotPhysics(r,{left_engine:1,right_engine:1});
  assert.ok(r.x<8 && r.x>=0);
  assert.ok(r.y<8 && r.y>=0);
});
