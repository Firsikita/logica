// Run: node docs/robots/cargo_mechanics.test.mjs
import assert from 'node:assert/strict';
import { updateCargoInteractions, getCargoProgress, boxesVictoryComplete, getNearestDeliveryZone } from './cargo_mechanics.js';

const robot = (name, x, y) => ({name, x, y, angle: 0, carrying_box: null, lastDesire: {left_engine: 0, right_engine: 0}});
const box = (name, x, y) => ({name, x, y, body_type:'beacon', is_box:true, box_state:'ground', carried_by:null});
const zone = (x, y, name='Warehouse') => ({name, x, y, radius: 45, is_active: true, box_drop_zone: true, body_type:'area'});

// Only marked cargo beacons participate. Existing beacon/area behavior is untouched.
{
  const r = robot('Courier', 20, 20);
  const normalBeacon = {name:'B', x:20, y:20, body_type:'beacon'};
  updateCargoInteractions([r],[normalBeacon]);
  assert.equal(r.carrying_box, null);
  assert.equal(boxesVictoryComplete([normalBeacon,zone(20,20)]), false);
}

// At most one item is picked up; no victory after one of three deliveries.
{
  const r=robot('Courier',40,50), boxes=[box('Box1',43,50), box('Box2',48,50), box('Box3',145,50)];
  const z=zone(250,250), bodies=[...boxes,z];
  updateCargoInteractions([r],bodies);
  assert.equal(r.carrying_box,'Box1');
  assert.equal(boxes[0].box_state,'carried');
  assert.equal(boxes[1].box_state,'ground');
  r.x=251;r.y=250;
  updateCargoInteractions([r],bodies);
  assert.equal(boxes[0].box_state,'delivered');
  assert.equal(r.carrying_box,null);
  assert.deepEqual(getCargoProgress(bodies),{total:3,delivered:1,hasDeliveryZone:true});
  assert.equal(boxesVictoryComplete(bodies), false);
  for (const p of [[48,50],[145,50]]) {
    r.x=p[0];r.y=p[1];updateCargoInteractions([r],bodies);
    assert.ok(r.carrying_box);
    r.x=250;r.y=250;updateCargoInteractions([r],bodies);
  }
  assert.equal(getCargoProgress(bodies).delivered,3);
  assert.ok(boxesVictoryComplete(bodies));
  assert.ok(boxes.every(b=>Math.hypot(b.x-z.x,b.y-z.y)<z.radius));
}

// Manual drop persists until robot leaves and returns. Another robot can pick up.
{
  const r=robot('Courier',50,50), other=robot('Assistant',200,200);
  const b=box('Box',51,50), z=zone(300,300);
  updateCargoInteractions([r,other],[b,z]);
  assert.equal(r.carrying_box,'Box');
  r.lastDesire={drop_box:true};
  updateCargoInteractions([r,other],[b,z]);
  assert.equal(b.box_state,'ground');
  assert.equal(r.carrying_box,null);
  updateCargoInteractions([r,other],[b,z]);
  assert.equal(r.carrying_box,null);
  r.x=200;r.y=200;
  updateCargoInteractions([r,other],[b,z]);
  r.lastDesire={};r.x=b.x;r.y=b.y;
  updateCargoInteractions([r,other],[b,z]);
  assert.equal(r.carrying_box,'Box');
}

// A box already located inside the drop zone is delivered on update.
{
  const z=zone(100,100),b=box('Box',100,100);
  updateCargoInteractions([], [b,z]);
  assert.equal(b.box_state,'delivered');
  assert.ok(boxesVictoryComplete([b,z]));
}

// Inactive delivery zones don't accept cargo. The nearest active zone wins.
{
  const r=robot('Courier',10,10),b=box('Box',10,10);
  const inactive={...zone(10,10,'Closed'),is_active:false};
  const open=zone(200,200,'Open');
  updateCargoInteractions([r],[b,inactive,open]);
  assert.equal(b.box_state,'carried');
  assert.equal(getNearestDeliveryZone(r,[inactive,open]).name,'Open');
  assert.equal(boxesVictoryComplete([b,inactive,open]),false);
}

console.log('Cargo mechanics: 5 test cases passed.');
